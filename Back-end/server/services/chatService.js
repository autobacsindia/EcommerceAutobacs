/**
 * Team chat — internal messaging for admins and staff (never customers).
 *
 * Access rules live HERE, server-side, and every read and write goes through
 * canAccess(): the client only ever learns about channels it may see. See
 * models/ChatChannel.js for what each `audience` means.
 *
 * Ordering & idempotency:
 *   - each message takes `seq` from an atomic $inc on its channel, so order is
 *     total and gap-free per channel and cursors are plain numbers;
 *   - a send carries a client-generated `clientId`; the same id from the same
 *     sender in the same channel returns the original message instead of
 *     creating a second one (double-click, retry after a network blip).
 */
import mongoose from 'mongoose';
import { cleanMessageMarkup, plainMessageText } from '../utils/chatMarkup.js';
import AppError from '../utils/AppError.js';
import chatRepository from '../repositories/chatRepository.js';
import userRepository from '../repositories/userRepository.js';
import { STAFF_TEAM_LABELS, STAFF_TEAM_VALUES } from '../config/staff.js';
import { publishChatEvent } from './chatEvents.js';
import { claimTyping } from './chatTyping.js';
import { pushConfigured, sendToUsers } from './pushService.js';
import { ANDROID_MENTIONS_CHANNEL, sendToPhones } from './chatPhonePush.js';
import chatPushRepository from '../repositories/chatPushRepository.js';
import { lastSeenAmong, onlineAmong } from './chatPresence.js';
import {
  uploadChatAttachments, copyChatAttachments, attachmentType, assertRealFiles, bytesMatch, ANY_FILE, MAX_ATTACHMENTS_PER_MESSAGE, CHAT_FILE_NAME, chatFolder, chatFileType, chatFileUrl, maxBytesFor,
} from './chatAttachmentService.js';
import { directUploadTargets, claimDirectUploads } from './directFileUpload.js';
import { readPrivateAsset, deletePrivateAsset } from './storage/privateUploads.js';
import { r2PrivateUrl } from './storage/privateAssetUrl.js';

/** A chat video's private link lives this long: the player keeps asking for ranges while someone watches. */
export const CHAT_VIDEO_URL_TTL_SECONDS = 2 * 60 * 60;
import { firstUrl, previewFor, linkPreviewsEnabled } from './linkPreviewService.js';
import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { orderNumber } from './invoiceService.js';
import { normalizeEmoji } from '../utils/reactions.js';
import { MESSAGE_MAX_LENGTH, SPACE_DESCRIPTION_MAX, messageTooLong } from '../config/chatLimits.js';

export const fail = (message, status) => new AppError(message, status, { expose: true });

// Typed text limits live in config/chatLimits.js (shared with the route validators).
export { MESSAGE_MAX_LENGTH, SPACE_DESCRIPTION_MAX };
const tooLongMessage = messageTooLong;

/**
 * How long after sending its author may still edit or delete a message.
 *
 * Long enough to catch a typo, the wrong channel or a half-sent thought; short
 * enough that a conversation people have already acted on cannot be rewritten
 * under them. Enforced by the database write itself (chatRepository
 * editOwnMessage / deleteOwnMessage), not by a check that could race the clock.
 */
export const CHAT_EDIT_WINDOW_MS = 30 * 60 * 1000;
export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 100;

/**
 * Every pair of teams, sorted, once each: the private team-to-team conversations.
 * A key is 'pair:<a>:<b>' with a < b, so both sides converge on one channel.
 */
export const TEAM_PAIRS = Object.freeze(
  STAFF_TEAM_VALUES.flatMap((a, i) => STAFF_TEAM_VALUES.slice(i + 1).map((b) => [a, b].sort())),
);
const pairKey = ([a, b]) => `pair:${a}:${b}`;

/** The spaces every install has. Team spaces and team pairs follow config/staff.js. */
export const DEFAULT_SPACES = Object.freeze([
  { key: 'company', name: 'company', audience: 'all', team: null, description: 'Announcements and general talk for the whole company' },
  ...STAFF_TEAM_VALUES.map((team) => ({
    key: `team:${team}`,
    name: team,
    audience: 'team',
    team,
    description: `${STAFF_TEAM_LABELS[team]} team`, // stored once; listChannels shows the current label
  })),
  ...TEAM_PAIRS.map((pair) => ({
    key: pairKey(pair),
    name: pair.join('-'),
    audience: 'teams',
    team: null,
    teams: pair,
    description: pair.map((t) => STAFF_TEAM_LABELS[t]).join(' ↔ '),
  })),
]);

/**
 * System spaces shown under a different name than the one stored. The
 * whole-company space is stored as 'company' (key and name) but reads "Team
 * Report" — as written, no '#'. Renaming here, not in the database, keeps the
 * key, links and history untouched.
 */
export const SPACE_DISPLAY_NAMES = Object.freeze({ company: 'Team Report' });

/**
 * What a space is called on screen. A team space is named after its team's
 * label, so the 'sales' team's space reads #gtm — without renaming the stored
 * channel, which existing links and history point at.
 */
export const spaceDisplayName = (c) => c.customName || automaticName(c);
const automaticName = (c) => {
  if (!c.system || typeof c.key !== 'string') return c.name;
  if (SPACE_DISPLAY_NAMES[c.key]) return SPACE_DISPLAY_NAMES[c.key];
  return c.key.startsWith('team:') ? (STAFF_TEAM_LABELS[c.team] || c.name).toLowerCase() : c.name;
};

/** A space as named in emails and alerts: "Team Report" as written, a one-word name as #name. */
const spaceLabel = (c) => {
  const n = spaceDisplayName(c) || 'chat';
  return /\s/.test(n) ? n : `#${n}`;
};

export const SPACE_NAME_MAX = 60;
/** A group's name, kept as typed ("Senior Teams"): only a leading '#' and extra spaces go. */
const spaceName = (name) => cleanText(name).replace(/^#+/, '').replace(/\s+/g, ' ').trim();
/** What makes two names the same: "Senior Teams", "senior-teams" and "SENIOR TEAMS" are one name. */
const spaceNameKey = (name) => spaceName(name).toLowerCase().replace(/[\s_-]+/g, '');

/** "Procurement & Accounts": both teams of a team-to-team conversation, `first` leading. */
export function pairName(teams = [], first = null) {
  const ordered = first && teams.includes(first) ? [first, ...teams.filter((t) => t !== first)] : teams;
  return ordered.map((t) => STAFF_TEAM_LABELS[t] || t).join(' & ');
}

/**
 * A team-to-team conversation always names BOTH teams, the reader's own first:
 * Procurement sees "Procurement & Accounts", Accounts sees "Accounts &
 * Procurement". Naming only the other side ("Accounts") read as the Accounts
 * team's own space. Team labels as written ("GTM"), not #lowercase.
 */
export function channelNameFor(c, user) {
  if (c.audience !== 'teams' || c.customName) return spaceDisplayName(c);
  return pairName(c.teams || [], teamOf(user)) || c.name;
}

/** The line under a space's name: the admin's own, or for a team's space the automatic one. */
export function descriptionFor(c, user) {
  if (c.customDescription !== undefined) return c.customDescription;
  if (c.audience === 'teams') return `Private chat between the ${pairName(c.teams || [], teamOf(user))} teams`;
  return c.system && c.team ? `${STAFF_TEAM_LABELS[c.team] || c.team} team` : c.description || '';
}

// ── who is who ───────────────────────────────────────────────────────────────

const idOf = (v) => String(v?._id ?? v);
export const isChatUser = (user) =>
  !!user && (user.role === 'admin' || (user.role === 'staff' && user.staff?.active === true));
const isAdmin = (user) => user?.role === 'admin';
const teamOf = (user) => (user?.role === 'staff' ? user.staff?.team : null);
export const canCreateSpace = (user) => isAdmin(user) || (isChatUser(user) && user.staff?.isHead === true);

const has = (ids, uid) => (ids || []).some((m) => idOf(m) === uid);

/** Does `user`'s team (or, for the whole-company space, simply working here) put them in this space? */
function inByTeam(user, channel) {
  if (channel.audience === 'all') return true;
  if (channel.audience === 'team') return !!channel.team && teamOf(user) === channel.team;
  // Team-to-team: both whole teams.
  if (channel.audience === 'teams') return Array.isArray(channel.teams) && channel.teams.includes(teamOf(user));
  return false;
}

/**
 * Is `user` one of the people of this space — the member list? Admins read every
 * space without being in it, so this is narrower than canAccess for them.
 */
export const isListed = (user, channel) => {
  const uid = idOf(user);
  return has(channel.members, uid) || (!has(channel.removed, uid) && inByTeam(user, channel));
};

/** May `user` read `channel`? (Writing in it: mayPost.) */
export function canAccess(user, channel) {
  if (!isChatUser(user) || !channel || channel.archived) return false;
  // A direct message is only ever its participants: admins are not implicitly in one.
  if (channel.kind === 'dm') return has(channel.members, idOf(user));
  return isAdmin(user) || isListed(user, channel);
}

/**
 * Is an admin looking into a private chat they are not one of the people of? Every
 * admin may (canAccess); the look is written to the change log (chatAdminAccess).
 */
export async function isOutsideLook(user, channelId) {
  if (!isAdmin(user) || !mongoose.isValidObjectId(channelId)) return false;
  const channel = await chatRepository.findChannelById(channelId);
  return channel?.kind === 'space' && channel.audience !== 'all' && !isListed(user, channel);
}

/** Mongo filter for every channel `user` may see. Mirrors canAccess(). */
function accessFilter(user) {
  const uid = new mongoose.Types.ObjectId(idOf(user));
  if (isAdmin(user)) {
    return { archived: false, $or: [{ kind: 'space' }, { kind: 'dm', members: uid }] };
  }
  const notRemoved = { removed: { $ne: uid } };
  return {
    archived: false,
    $or: [
      { audience: 'all', ...notRemoved },
      { audience: 'team', team: teamOf(user), ...notRemoved },
      { audience: 'teams', teams: teamOf(user), ...notRemoved },
      { members: uid }, // direct messages, groups, and automatic spaces the admin added them to
    ],
  };
}

// ── setup ────────────────────────────────────────────────────────────────────

/** Create the default spaces if any are missing. Idempotent; cheap when done. */
export async function ensureDefaultSpaces() {
  const keys = DEFAULT_SPACES.map((s) => s.key);
  const existing = await chatRepository.countByKeys(keys);
  if (existing === keys.length) return;
  await Promise.all(
    DEFAULT_SPACES.map((s) =>
      chatRepository.upsertByKey(s.key, { ...s, kind: 'space', system: true, members: [], archived: false }).catch((err) => {
        if (err?.code !== 11000) throw err; // a concurrent request created it first
      })
    )
  );
}

// ── shaping ──────────────────────────────────────────────────────────────────

const personOf = (u) =>
  u
    ? {
        id: idOf(u),
        name: u.name || 'Unknown',
        role: u.role,
        team: u.role === 'staff' ? u.staff?.team ?? null : null,
        teamLabel: u.role === 'staff' ? STAFF_TEAM_LABELS[u.staff?.team] ?? null : 'Admin',
        isHead: u.role === 'staff' ? !!u.staff?.isHead : false,
        avatarUrl: u.avatar?.url || '',
      }
    : null;

/** Deleted by someone other than its sender. */
const wasRemovedByAdmin = (m) => !!m.deletedAt && !!m.deletedBy && idOf(m.deletedBy) !== idOf(m.sender);

/**
 * A message as `viewer` may see it.
 *
 * Admins see EVERY message: a deleted one keeps its text and files (flagged
 * `deleted`), and an edited one carries its earlier versions. Everyone else
 * gets a deleted message emptied and an edited one with only its current text.
 *
 * ⚠ Anything BROADCAST over the live stream must be shaped with no viewer:
 * one payload goes to everyone in the channel, so it must be the version the
 * least-privileged reader may see. Only a response to one person's own request
 * (a page, a thread, a search) is shaped for that person.
 */
function shapeMessage(m, sender, viewer = null) {
  const deleted = !!m.deletedAt;
  const admin = isAdmin(viewer);
  const hide = deleted && !admin;
  return {
    id: idOf(m),
    channelId: idOf(m.channel),
    seq: m.seq,
    kind: m.kind,
    text: hide ? '' : m.text,
    deleted,
    // Removed by whoever runs the group, not taken back by its sender. Never says who to non-admins.
    ...(deleted && wasRemovedByAdmin(m) ? { deletedByAdmin: true } : {}),
    sender: m.kind === 'system' ? null : personOf(sender ?? m.sender),
    clientId: m.clientId ?? null,
    // A deleted message takes its attachments and references with it — for
    // everyone but an admin.
    attachments: hide ? [] : (m.attachments || []).map((a) => ({
      url: a.url, kind: a.kind, name: a.name, mime: a.mime, size: a.size,
    })),
    mentions: (m.mentions || []).map(idOf),
    mentionTeams: m.mentionTeams || [],
    mentionAll: !!m.mentionAll,
    refs: hide ? [] : (m.refs || []).map((r) => ({ type: r.type, code: r.code, id: idOf(r.target) })),
    quote: shapeQuote(m.quote, hide, admin),
    // Who wrote the original and when — never where it was (see models/ChatMessage.js).
    forwarded: !hide && m.forwardedFrom ? { by: m.forwardedFrom.by, at: m.forwardedFrom.at } : null,
    reactions: hide ? [] : shapeReactions(m.reactions),
    pinned: !hide && m.pinnedAt ? { by: m.pinnedByName || '', at: m.pinnedAt } : null,
    preview: !hide && m.preview ? { url: m.preview.url, title: m.preview.title, description: m.preview.description || '', site: m.preview.site || '' } : null,
    call: m.call ? { callId: idOf(m.call.callId), media: m.call.media, outcome: m.call.outcome, durationSec: m.call.durationSec || 0 } : null,
    poll: hide ? null : shapePoll(m.poll),
    createdAt: m.createdAt,
    edited: !!m.editedAt,
    editedAt: m.editedAt ?? null,
    // The client shows Edit / Delete until then; the server enforces it. A
    // system post has no author, so it is never anyone's to change.
    editableUntil: m.kind === 'user' && !deleted
      ? new Date(new Date(m.createdAt).getTime() + CHAT_EDIT_WINDOW_MS)
      : null,
    ...(admin && deleted ? { deletedAt: m.deletedAt, deletedBy: m.deletedBy ? idOf(m.deletedBy) : null } : {}),
    ...(admin && m.editHistory?.length
      ? { editHistory: m.editHistory.map((h) => ({ text: h.text, editedAt: h.editedAt })) }
      : {}),
    ...threadFieldsOf(m),
  };
}

/**
 * The quote a message carries. A quote of a since-deleted message keeps its
 * snapshot in the database, but only an admin is shown the words.
 */
function shapeQuote(q, hidden, admin) {
  if (hidden || !q) return null;
  const withheld = q.deleted && !admin;
  return {
    id: idOf(q.message),
    seq: q.seq,
    by: q.by,
    preview: withheld ? '' : q.preview,
    deleted: !!q.deleted,
  };
}

/**
 * Mark which of these (already shaped, for `user`) messages `user` has starred.
 * One indexed query per page. Only ever on a response to that person — a
 * broadcast carries no `starred`, and the client keeps what it had.
 */
async function withStars(user, messages) {
  const starred = new Set((await chatRepository.findStarredAmong(user._id, messages.map((m) => m.id)))
    .map((s) => idOf(s.message)));
  return messages.map((m) => ({ ...m, starred: starred.has(m.id) }));
}

/**
 * A poll as the client draws it: each option's count and voters (by id — the
 * client already holds the people list, as for reactions), and how many
 * people voted at all. The tally is computed here, never by a client.
 */
export function shapePoll(poll) {
  if (!poll?.options?.length) return null;
  const voters = new Set();
  const options = poll.options.map((o) => {
    const userIds = (o.votes || []).map(idOf);
    userIds.forEach((u) => voters.add(u));
    return { id: o.id, text: o.text, count: userIds.length, userIds };
  });
  return { question: poll.question, multiple: !!poll.multiple, options, voterCount: voters.size };
}

/** Reactions as the client draws them: the emoji, how many, and who. */
function shapeReactions(list) {
  return (list || [])
    .filter((r) => r.users?.length)
    .map((r) => ({ emoji: r.emoji, count: r.users.length, userIds: r.users.map(idOf) }));
}

/** Where a message sits in a thread, and — for a root — what its thread holds. */
function threadFieldsOf(m) {
  return {
    threadRoot: m.threadRoot ? idOf(m.threadRoot) : null,
    // Older messages predate activitySeq; their own seq is the same thing.
    activitySeq: m.threadRoot ? null : (m.activitySeq ?? m.seq),
    replyCount: m.replyCount || 0,
    lastReply: m.replyCount
      ? {
          at: m.lastReplyAt,
          by: m.lastReplyBy || '',
          preview: m.lastReplyPreview || '',
          mentions: (m.lastReplyMentions || []).map(idOf),
        }
      : null,
  };
}

/** Routing info the SSE layer needs to decide who receives an event. */
export const audienceOf = (c) => ({
  kind: c.kind,
  audience: c.audience,
  team: c.team ?? null,
  teams: c.teams ?? [],
  members: (c.members || []).map(idOf),
  removed: (c.removed || []).map(idOf),
  archived: !!c.archived,
});

// ── text ─────────────────────────────────────────────────────────────────────

/** Trim, drop control characters (keep newlines/tabs), collapse runs of blank lines. */
export function cleanText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

// ── reads ────────────────────────────────────────────────────────────────────

/** Everyone who can chat — for starting DMs and @mentions — with their status, if any. */
export async function listPeople() {
  const [users, statuses] = await Promise.all([userRepository.findChatUsers(), chatRepository.findLiveStatuses()]);
  const statusOf = new Map(statuses.map((st) => [idOf(st.user), { text: st.text, until: st.until ?? null }]));
  return users.map((u) => ({ ...personOf(u), status: statusOf.get(idOf(u)) ?? null }));
}

/** Channels visible to `user`, with unread counts and DM partner names. */
export async function listChannels(user) {
  await ensureDefaultSpaces();
  const [channels, everyone] = await Promise.all([
    chatRepository.findChannels(
      accessFilter(user),
      'kind key name description audience team teams members removed customName customDescription system lastMessageSeq lastMessageAt lastPreview createdBy meetUrl photo groupAdmins moderators whoPosts whoEdits whoJoins joinRequests'
    ),
    userRepository.findChatUsers(), // who is in each automatic space, for its member count
  ]);

  const ids = channels.map((c) => c._id);
  const reads = await chatRepository.findReadStates(user._id, ids);
  const now = new Date();
  // Per tab: Chat and Order updates are read separately (models/ChatReadState.js).
  const readBy = new Map(reads.map((r) => [idOf(r.channel), {
    chat: r.lastReadSeq ?? 0,
    updates: r.lastReadUpdatesSeq ?? r.lastReadSeq ?? 0,
    // Muted until a time counts as 'off' until then, for every client.
    notify: r.mutedUntil > now ? 'off' : r.notify ?? 'all',
    mutedUntil: r.mutedUntil > now ? r.mutedUntil : null,
    hiddenLatest: r.hiddenLatest ? idOf(r.hiddenLatest) : null,
  }]));
  const readOf = (c) => readBy.get(idOf(c)) ?? { chat: 0, updates: 0, notify: 'all', mutedUntil: null, hiddenLatest: null };
  // The newest message was "deleted for me": show the newest one I still see.
  // Only those channels are looked up — normally none.
  const previewBy = new Map(await Promise.all(channels
    .filter((c) => c.lastPreview && readOf(c).hiddenLatest === idOf(c.lastPreview.message))
    .map(async (c) => {
      const m = await chatRepository.findLatestVisible(c._id, user._id);
      return [idOf(c), m ? { ...homePreviewOf(m), deleted: !!m.deletedAt } : null];
    })));
  const lastPreviewOf = (c) => (previewBy.has(idOf(c)) ? previewBy.get(idOf(c)) : c.lastPreview);
  // Count only where something is past a read position — usually a handful of channels.
  const unreadRows = await chatRepository.countUnreadByLane(channels
    .filter((c) => c.lastMessageSeq > Math.min(readOf(c).chat, readOf(c).updates))
    .map((c) => ({ channel: c._id, chatFrom: readOf(c).chat, updatesFrom: readOf(c).updates })), user._id);
  const unreadBy = new Map();
  for (const r of unreadRows) {
    const key = idOf(r._id.channel);
    const u = unreadBy.get(key) ?? { chat: 0, updates: 0 };
    u[r._id.updates ? 'updates' : 'chat'] += r.n;
    unreadBy.set(key, u);
  }

  // Unread that addresses this person, whatever the channel's setting: the badge of an
  // "@mentions only" channel ("someone asked you something", not "people are talking"),
  // and RV Chat's Mentions tab, which counts every channel.
  const mentionRows = await chatRepository.countUnreadMentions(channels
    .filter((c) => unreadBy.has(idOf(c)))
    .map((c) => ({ channel: c._id, chatFrom: readOf(c).chat, updatesFrom: readOf(c).updates })), user._id, teamOf(user));
  const mentionsBy = new Map(mentionRows.map((r) => [idOf(r._id), r.n]));

  // Names for DM partners, resolved in one query.
  const uid = idOf(user);
  const partnerIds = new Set();
  for (const c of channels) if (c.kind === 'dm') for (const m of c.members) if (idOf(m) !== uid) partnerIds.add(idOf(m));
  const partners = await userRepository.findDisplayByIds([...partnerIds]);
  const partnerById = new Map(partners.map((p) => [idOf(p), p]));

  // Direct messages and groups: how far everyone else has read (the ✓✓ on my
  // messages). The lowest of them — "seen" means seen by all. Spaces do not
  // show it: one position across the whole company would mean nothing.
  const dms = channels.filter((c) => c.kind === 'dm');
  const othersRead = new Map();
  if (dms.length) {
    const rows = await chatRepository.findReadPositionsMany(dms.map((c) => ({
      channel: c._id, users: c.members.filter((m) => idOf(m) !== uid),
    })));
    const byChannel = new Map();
    for (const r of rows) {
      const k = idOf(r.channel);
      if (!byChannel.has(k)) byChannel.set(k, new Map());
      byChannel.get(k).set(idOf(r.user), r.lastReadSeq ?? 0);
    }
    for (const c of dms) {
      const seen = byChannel.get(idOf(c)) ?? new Map();
      const others = c.members.map(idOf).filter((m) => m !== uid);
      othersRead.set(idOf(c), others.length ? Math.min(...others.map((m) => seen.get(m) ?? 0)) : 0);
    }
  }

  const order = new Map(DEFAULT_SPACES.map((s, i) => [s.key, i]));
  return channels
    .map((c) => {
      const read = readOf(c);
      const unread = unreadBy.get(idOf(c)) ?? { chat: 0, updates: 0 };
      const isGroupDm = c.kind === 'dm' && c.members.length > 2;
      const lastPreview = lastPreviewOf(c);
      const partner = c.kind === 'dm' && !isGroupDm
        ? partnerById.get(c.members.map(idOf).find((m) => m !== uid) ?? '')
        : null;
      return {
        id: idOf(c),
        kind: c.kind,
        key: c.key ?? null,
        // A group conversation is named after the others in it, from where I sit.
        name: isGroupDm
          ? groupNameFor(c, uid, partnerById)
          : c.kind === 'dm' ? partner?.name ?? 'Former member' : channelNameFor(c, user),
        description: descriptionFor(c, user),
        audience: c.audience,
        team: c.team ?? null,
        // The OTHER team, from where this person sits (null for admins and non-pair channels).
        withTeam: c.audience === 'teams' && (c.teams || []).includes(teamOf(user))
          ? (c.teams || []).find((t) => t !== teamOf(user)) ?? null
          : null,
        system: !!c.system,
        partner: c.kind === 'dm' && !isGroupDm ? personOf(partner) : null,
        memberCount: c.kind === 'dm' || !isAutomatic(c) ? c.members.length : everyone.filter((u) => isListed(u, c)).length,
        // Group conversation: who is in it (ids — names come from the people list).
        ...(isGroupDm ? { group: true, memberIds: c.members.map(idOf) } : {}),
        // May this person add / remove members?
        canManageMembers: mayManageMembers(user, c),
        whoJoins: c.kind === 'space' ? c.whoJoins ?? 'invite' : null,
        // People waiting to be let in, for those who can let them in.
        joinRequests: mayManageMembers(user, c) ? (c.joinRequests || []).length : 0,
        canLeave: mayLeave(user, c),
        // May I change its name/description/photo, and may I write in it?
        canEditDetails: mayEditDetails(user, c),
        canRunGroup: mayRunGroup(user, c),
        canPost: mayPost(user, c),
        photoUrl: c.photo?.url ?? null,
        // Call link: the saved Google Meet link, and whether I may change it.
        meetUrl: c.meetUrl ?? null,
        canSetMeet: maySetMeet(user, c),
        lastMessageSeq: c.lastMessageSeq,
        lastMessageAt: c.lastMessageAt,
        // The newest message for the Home list. Never the message id: nothing
        // needs it, and the row is the same for everyone who can read the channel.
        lastPreview: lastPreview
          ? {
            by: lastPreview.by || '',
            mine: !!lastPreview.sender && idOf(lastPreview.sender) === uid,
            text: lastPreview.deleted ? '' : lastPreview.text || '',
            deleted: !!lastPreview.deleted,
          }
          : null,
        lastReadSeq: read.chat,
        lastReadUpdatesSeq: read.updates,
        // Direct messages only: everyone else has read up to here (null in spaces).
        othersReadSeq: c.kind === 'dm' ? othersRead.get(idOf(c)) ?? 0 : null,
        unreadChat: unread.chat,
        unreadUpdates: unread.updates,
        unread: unread.chat + unread.updates,
        // Notification setting, and the unread that addresses me.
        notify: read.notify,
        mutedUntil: read.mutedUntil,
        unreadMentions: mentionsBy.get(idOf(c)) ?? 0,
      };
    })
    .sort((a, b) => {
      // System spaces first in their fixed order, then everything else by activity.
      const oa = a.key != null && order.has(a.key) ? order.get(a.key) : Infinity;
      const ob = b.key != null && order.has(b.key) ? order.get(b.key) : Infinity;
      if (oa !== ob) return oa - ob;
      return new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0);
    });
}

/** "Anu, Ravi and Priya" — a group conversation's name for one of its members. */
function groupNameFor(c, uid, partnerById) {
  const names = (c.members || []).map(idOf).filter((m) => m !== uid)
    .map((m) => (partnerById.get(m)?.name || 'Former member').split(/\s+/)[0]);
  if (names.length <= 1) return names[0] ?? 'Group';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

async function loadAccessible(user, channelId) {
  if (!mongoose.isValidObjectId(channelId)) throw fail('Channel not found', 404);
  const channel = await chatRepository.findChannelById(channelId);
  // 404 for "exists but not yours" too — never confirm a private channel exists.
  if (!channel || !canAccess(user, channel)) throw fail('Channel not found', 404);
  return channel;
}

/**
 * The bytes of a file shared in a channel (private storage). Same rule as
 * reading the messages: 404 unless the reader may see the channel.
 */
export async function readChatFile(user, channelId, name, { download = false } = {}) {
  const channel = await loadAccessible(user, channelId);
  if (!CHAT_FILE_NAME.test(String(name))) throw fail('File not found', 404);
  let type = chatFileType(name) ?? ANY_FILE;
  const publicId = `${chatFolder(idOf(channel))}/${name}`;
  // A video is not pulled through this process: the player asks for byte ranges
  // (Safari will not play without them) and a clip can be 40 MB. Access is
  // checked above; the reader is then sent to a short-lived private link that
  // R2 serves with Range support. Same pattern as the Lesson Library.
  if (type.kind === 'video') {
    const url = await r2PrivateUrl({
      key: publicId,
      ttlSeconds: CHAT_VIDEO_URL_TTL_SECONDS,
      contentType: type.mime,
      downloadAs: download ? String(name).replace(/^\d+-[a-z0-9]+-/, '') : undefined,
    });
    if (!url) throw fail('File not found', 404);
    return { redirect: url, mime: type.mime };
  }
  let buffer;
  try {
    buffer = await readPrivateAsset({ publicId, provider: 'r2' });
  } catch {
    throw fail('File not found', 404);
  }
  // Shown in the page only when the bytes are what the name says; everything else is a download.
  if (type !== ANY_FILE && !bytesMatch(type.mime, buffer)) type = ANY_FILE;
  return { buffer, mime: type.mime, inline: type.kind === 'image' || type.mime === 'application/pdf' };
}

/**
 * A page of messages, oldest → newest.
 *   before=<seq>  older history (scrolling up); default = the latest page
 *   after=<seq>   catch-up after a reconnect
 */
export async function listMessages(user, channelId, { before, after, limit } = {}) {
  const channel = await loadAccessible(user, channelId);
  const size = Math.min(Math.max(parseInt(limit, 10) || PAGE_SIZE_DEFAULT, 1), PAGE_SIZE_MAX);

  let docs;
  if (after != null && after !== '') {
    docs = await chatRepository.findMessagesAfter(channel._id, Number(after), size, user._id);
  } else {
    // The timeline: top-level messages, by latest activity in their thread.
    const cursor = before != null && before !== '' ? Number(before) : null;
    docs = (await chatRepository.findTimelineBefore(channel._id, cursor, size, user._id)).reverse();
  }

  const oldest = docs[0] ? (docs[0].activitySeq ?? docs[0].seq) : null;
  return {
    messages: await withStars(user, docs.map((m) => shapeMessage(m, null, user))),
    // Cursor for the next older page (an activitySeq), or null at the beginning.
    nextBefore: after == null || after === '' ? (docs.length === size && oldest > 1 ? oldest : null) : undefined,
  };
}

/** Bounded page of a thread: the root, and its replies oldest first. */
export const THREAD_PAGE_MAX = 100;

/**
 * One thread. The root decides access: a thread is readable exactly when its
 * channel is, and "not yours" is a 404 like everywhere else in chat.
 *   after=<seq>  replies newer than this (paging forward / catching up)
 */
export async function getThread(user, rootId, { after, limit } = {}) {
  if (!mongoose.isValidObjectId(rootId)) throw fail('Thread not found', 404);
  const root = await chatRepository.findMessageWithSender(rootId);
  if (!root || root.threadRoot) throw fail('Thread not found', 404);
  await loadAccessible(user, root.channel);
  const size = Math.min(Math.max(parseInt(limit, 10) || THREAD_PAGE_MAX, 1), THREAD_PAGE_MAX);
  const from = after != null && after !== '' ? Number(after) : null;
  const replies = await chatRepository.findThreadReplies(root._id, from, size, user._id);
  // Opening a thread reads it (for the Threads list's unread count).
  await chatRepository.markThreadRead(root._id, user._id, root.activitySeq ?? root.seq);
  const [shapedRoot, ...shapedReplies] = await withStars(user, [root, ...replies].map((m) => shapeMessage(m, null, user)));
  return {
    root: shapedRoot,
    replies: shapedReplies,
    nextAfter: replies.length === size ? replies[replies.length - 1].seq : null,
  };
}

/**
 * The message being quoted, snapshotted. It must be a live message in the SAME
 * channel: quoting from another conversation would copy its text to people who
 * cannot read it. "Not here" is a 404, like every other chat lookup.
 */
async function loadQuote(channel, quoteId) {
  if (!quoteId) return null;
  if (!mongoose.isValidObjectId(quoteId)) throw fail('Quoted message not found', 404);
  const q = await chatRepository.findMessageWithSender(quoteId);
  if (!q || idOf(q.channel) !== idOf(channel) || q.deletedAt) throw fail('Quoted message not found', 404);
  const preview = (q.text || ((q.attachments || []).length ? 'Shared a file' : '')).slice(0, 200);
  return {
    quote: { message: q._id, seq: q.seq, by: q.kind === 'system' ? 'Autobacs updates' : q.sender?.name || '', preview },
    // Who wrote it — told "replied to you" (never stored on the message).
    author: q.kind === 'user' && q.sender ? idOf(q.sender) : null,
  };
}

/** A reply needs a live top-level message in the same channel to hang from. */
async function loadThreadRoot(channel, rootId) {
  if (!rootId) return null;
  if (!mongoose.isValidObjectId(rootId)) throw fail('Thread not found', 404);
  const root = await chatRepository.findMessageById(rootId);
  if (!root || idOf(root.channel) !== idOf(channel)) throw fail('Thread not found', 404);
  if (root.threadRoot) throw fail('Reply to the thread itself, not to a reply', 400);
  return root;
}

/**
 * Search message text across every channel the caller may see.
 *
 * ── Why the channel list is resolved first ──────────────────────────────────
 * Search is the one place where a mistake leaks the WHOLE history rather than
 * one message: a query that forgot to scope by channel would happily return
 * another team's space or somebody else's DM. So the accessible channels are
 * resolved from the same `accessFilter` the channel list uses, and the ids are
 * handed to the query — there is no code path here that searches without them.
 *
 * ── Pagination ──────────────────────────────────────────────────────────────
 * Keyset on `createdAt`, newest first, bounded. Chat history only grows, and
 * `skip` over it degrades linearly while duplicating rows whenever someone
 * posts mid-scroll. Mongo cannot use an index to sort a $text match, so the
 * sort happens in memory over the matches — hence the hard page ceiling and
 * the two-character minimum, which together keep that set small.
 *
 * @param {object} user
 * @param {object} opts
 * @param {string} opts.q         what to search for
 * @param {string} [opts.channelId] restrict to one channel
 * @param {string} [opts.before]  ISO date cursor — results older than this
 * @param {number} [opts.limit]
 */
/** The start of a calendar day in India, `plusDays` later. Null when it is not a real date. */
function dayStart(day, plusDays = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day ?? ''))) return null;
  const at = new Date(`${day}T00:00:00+05:30`);
  return Number.isNaN(at.getTime()) ? null : new Date(at.getTime() + plusDays * 24 * 60 * 60 * 1000);
}

/** `from` = only this person's messages; `since` / `until` = days, both included; `files` = only messages with a file. */
export async function searchMessages(user, { q, channelId, before, limit, from, since, until, files } = {}) {
  const term = String(q || '').trim();
  // Two characters matches most of the history and helps nobody; the client
  // should not fire until then either, but the server does not rely on that.
  if (term.length < 2) return { messages: [], nextBefore: null };

  const size = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 50);

  let channelIds;
  if (channelId) {
    // Reuses the single-channel access check, so a search scoped to a channel
    // the caller cannot see 404s exactly as reading it would.
    const channel = await loadAccessible(user, channelId);
    channelIds = [channel._id];
  } else {
    const channels = await chatRepository.findChannels(accessFilter(user), '_id name kind');
    channelIds = channels.map((c) => c._id);
  }
  if (!channelIds.length) return { messages: [], nextBefore: null };

  if (from && !mongoose.isValidObjectId(from)) throw fail('Choose a person from the list', 400);
  const firstDay = since ? dayStart(since) : null;
  const afterLastDay = until ? dayStart(until, 1) : null;
  if ((since && !firstDay) || (until && !afterLastDay)) throw fail('That date is not valid', 400);

  // The page cursor and the last day both cap the time: whichever is earlier.
  const cursor = [before ? new Date(before) : null, afterLastDay]
    .filter((d) => d && !Number.isNaN(d.getTime())).sort((a, b) => a - b)[0] ?? null;
  let docs;
  try {
    docs = await chatRepository.searchMessages(
      channelIds,
      term,
      { before: cursor, limit: size, user: user._id, from: from || null, since: firstDay, files: files === 'true' || files === true },
    );
  } catch (err) {
    // Production runs autoIndex: false, so between a deploy and the index-drift
    // run the text index does not exist yet and Mongo refuses $text outright.
    // That window should read as "search isn't ready", not as a crash.
    if (err?.code === 27 || /text index required/i.test(err?.message || '')) {
      throw fail('Search is still being set up. Please try again shortly.', 503);
    }
    throw err;
  }

  // The channel name travels with each hit: a result list spans channels, and
  // "which conversation was this in?" is the first thing a reader asks.
  //
  // A DM has no name of its own — it is named after whoever else is in it, so
  // the label differs per viewer, exactly as in listChannels(). Resolving it
  // here keeps a DM hit from arriving with a blank label, and only the partners
  // of channels that actually produced a hit are looked up.
  const hitChannels = new Set(docs.map((m) => String(m.channel)));
  const found = (await chatRepository.findChannels(
    { _id: { $in: channelIds.filter((id) => hitChannels.has(String(id))) } },
    CHANNEL_NAME_FIELDS,
  ));

  const nameOf = await channelNamer(user, found);
  const names = new Map(found.map((c) => [String(c._id), { name: nameOf(c), kind: c.kind }]));

  return {
    messages: (await withStars(user, docs.map((m) => shapeMessage(m, null, user)))).map((m, i) => ({
      ...m,
      channel: String(docs[i].channel),
      channelName: names.get(String(docs[i].channel))?.name ?? '',
      channelKind: names.get(String(docs[i].channel))?.kind ?? 'space',
    })),
    // Null when the page came back short — there is nothing older to ask for.
    nextBefore: docs.length === size ? docs[docs.length - 1].createdAt : null,
  };
}

/**
 * Recent orders for the "attach an order" picker. Deliberately a bounded, newest-first
 * read on an indexed field — never a text scan over a growing collection. `q` filters
 * that page in memory, which is right for a picker: anything older is reached by
 * opening the order itself.
 */
export async function listRecentOrders(q) {
  const orders = await orderRepository.find(
    { paymentStatus: 'paid' },
    { sort: { createdAt: -1 }, limit: 40, select: '_id wpId totalAmount status createdAt shippingAddress.fullName' },
  );
  const term = String(q || '').trim().toLowerCase();
  return (orders || [])
    .map((o) => ({
      id: idOf(o),
      code: orderNumber(o),
      customer: o.shippingAddress?.fullName || 'Customer',
      total: o.totalAmount,
      status: o.status,
      placedAt: o.createdAt,
    }))
    .filter((o) => !term || o.code.toLowerCase().includes(term) || o.customer.toLowerCase().includes(term))
    .slice(0, 20);
}

/** The channel's Files tab: newest shared photos and documents. */
export async function listFiles(user, channelId, { before, limit } = {}) {
  const channel = await loadAccessible(user, channelId);
  const size = Math.min(Math.max(parseInt(limit, 10) || 30, 1), PAGE_SIZE_MAX);
  const docs = await chatRepository.findMessagesWithFiles(channel._id, before, size, { includeDeleted: isAdmin(user), user: user._id });
  const files = docs.flatMap((m) =>
    (m.attachments || []).map((a, i) => ({
      id: `${idOf(m)}-${i}`,
      messageId: idOf(m),
      seq: m.seq,
      // Only ever true for an admin — nobody else is shown a deleted file.
      deleted: !!m.deletedAt,
      url: a.url,
      kind: a.kind,
      name: a.name,
      mime: a.mime,
      size: a.size,
      sharedBy: personOf(m.sender),
      sharedAt: m.createdAt,
    })),
  );
  return { files, nextBefore: docs.length === size ? docs[docs.length - 1].createdAt : null };
}

// ── writes ───────────────────────────────────────────────────────────────────

async function markRead(userId, channelId, seq, part = 'all') {
  await chatRepository.advanceRead(userId, channelId, seq, part).catch((err) => {
    if (err?.code !== 11000) throw err; // concurrent first read — the other upsert won
  });
}

/** Post a message. Idempotent on (channel, sender, clientId). */
/**
 * Presigned PUTs for files about to go in a message (services/directFileUpload.js):
 * the website's proxy refuses a request body over ~4.5 MB, so the browser
 * uploads straight to the private bucket and sends only the keys.
 */
export async function chatUploadTargets(user, channelId, { files } = {}) {
  const channel = await loadAccessible(user, channelId);
  assertMayPost(user, channel);
  return {
    uploads: await directUploadTargets(chatFolder(idOf(channel)), files, { maxFiles: MAX_ATTACHMENTS_PER_MESSAGE, capFor: maxBytesFor, anyType: true }),
  };
}

/** Uploaded keys → message attachments, checked against storage; never a file already in a message. */
async function claimChatUploads(channel, keys) {
  const refs = await claimDirectUploads(chatFolder(idOf(channel)), keys, {
    capFor: maxBytesFor,
    anyType: true,
    taken: (list) => chatRepository.fileInUse(channel._id, list),
  });
  return refs.map((r) => ({
    url: chatFileUrl(idOf(channel), r.publicId.split('/').pop()),
    publicId: r.publicId, provider: 'r2', kind: r.kind, name: r.name, mime: r.mime, size: r.size, width: null, height: null,
  }));
}

export async function sendMessage(user, channelId, {
  text, clientId, mentions, mentionTeams, mentionAll, orderIds, files, threadRoot, quoteId, uploads,
} = {}) {
  const channel = await loadAccessible(user, channelId);
  assertMayPost(user, channel);
  // Before any upload: a reply to a thread that is not there must not leave files behind.
  const root = await loadThreadRoot(channel, threadRoot);
  const quoted = await loadQuote(channel, quoteId);
  const quote = quoted?.quote ?? null;
  const body = cleanMessageMarkup(cleanText(text));
  const hasFiles = Array.isArray(files) && files.length > 0;
  const keys = Array.isArray(uploads) ? uploads : [];
  // A photo on its own is a perfectly good message; only an empty one is refused.
  if (!body && !hasFiles && !keys.length) throw fail('Message cannot be empty', 400);
  if (body.length > MESSAGE_MAX_LENGTH) throw fail(tooLongMessage(), 400);
  if ((hasFiles ? files.length : 0) + keys.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw fail(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files at a time`, 400);
  }

  // Idempotency first: a retry must not upload the same photo twice.
  if (clientId) {
    const existing = await chatRepository.findByClientId(channel._id, user._id, clientId);
    if (existing) return { message: shapeMessage(existing), duplicate: true };
  }

  const [people, teams] = await resolveMentions(channel, mentions, mentionTeams);
  const all = mentionAll === true;
  if (all && !mayMentionAll(user, channel)) {
    throw fail('Only admins and team heads can @all in Team Report', 403);
  }
  const refs = await resolveOrderRefs(orderIds);
  const claimed = keys.length ? await claimChatUploads(channel, keys) : [];
  let attachments;
  try {
    attachments = [...claimed, ...(hasFiles ? await uploadChatAttachments(files, { channelId: idOf(channel) }) : [])];
  } catch (err) {
    await Promise.all(claimed.map((a) => deletePrivateAsset({ publicId: a.publicId, provider: 'r2' })));
    throw err;
  }

  const result = await insertMessage(channel, {
    kind: 'user', sender: user, text: body, clientId,
    attachments, mentions: people, mentionTeams: teams, mentionAll: all, refs, threadRoot: root, quote,
    // A reply to someone (a quote of their message, or a reply in their thread) reaches them
    // like a mention does — even with the chat set to "@mentions only".
    replyTo: [quoted?.author, root?.kind === 'user' && root.sender ? idOf(root.sender) : null].filter(Boolean),
  });
  if (!result.duplicate) notifyMentions(channel, user, result.message, people, teams, all);
  return result;
}

/**
 * "@all" pings everyone in a conversation. Anywhere for anyone, except
 * #company (everybody in the business), where only admins and team heads may.
 */
export const mayMentionAll = (user, channel) =>
  channel.audience !== 'all' || isAdmin(user) || user?.staff?.isHead === true;

/**
 * Keep only mentions the channel can actually see — mentioning someone must
 * never tell them a private space exists, nor email them about it.
 */
async function resolveMentions(channel, mentions, mentionTeams) {
  const ids = [...new Set((Array.isArray(mentions) ? mentions : []).filter((id) => mongoose.isValidObjectId(id)).map(String))].slice(0, 50);
  const candidates = ids.length ? await userRepository.findChatUsersByIds(ids) : [];
  const allowed = candidates.filter((u) => canAccess(u, channel)).map((u) => u._id);

  const teams = [...new Set((Array.isArray(mentionTeams) ? mentionTeams : []).map(String))]
    .filter((t) => STAFF_TEAM_VALUES.includes(t))
    // Only meaningful where the whole team is present: their own space, #company,
    // or a team-to-team conversation that team is part of.
    .filter((t) => channel.audience === 'all' || channel.audience === 'team'
      || (channel.audience === 'teams' && (channel.teams || []).includes(t)))
    .slice(0, 5);

  return [allowed, teams];
}

/** Orders referenced by id (picked in the UI). Looked up by _id, never scanned. */
async function resolveOrderRefs(orderIds) {
  const ids = [...new Set((Array.isArray(orderIds) ? orderIds : []).filter((id) => mongoose.isValidObjectId(id)).map(String))].slice(0, 5);
  if (!ids.length) return [];
  const orders = await orderRepository.find({ _id: { $in: ids } }, { select: '_id wpId', limit: ids.length });
  return (orders || []).map((o) => ({ type: 'order', code: orderNumber(o), target: o._id }));
}

/**
 * Email the people addressed who do NOT have chat open. Fire-and-forget: chat
 * has already accepted the message, so a mail problem must not fail the send.
 */
function notifyMentions(channel, sender, message, people, teams, all = false) {
  (async () => {
    const direct = people.map(String);
    const fromTeams = teams.length || all
      ? (await userRepository.findChatUsers())
          // canAccess either way: the email quotes the message, so only someone who can read it gets one.
          .filter((u) => canAccess(u, channel) && (all || teams.includes(teamOf(u))))
          .map((u) => idOf(u))
      : [];
    const addressed = [...new Set([...direct, ...fromTeams])].filter((id) => id !== idOf(sender));
    if (!addressed.length) return;
    // Someone who switched this conversation off hears nothing from it — not even a mention.
    const off = new Set((await chatRepository.findQuietened(channel._id, addressed))
      .filter((r) => r.notify === 'off').map((r) => idOf(r.user)));
    const targets = addressed.filter((id) => !off.has(id));
    if (!targets.length) return;

    const online = await onlineAmong(targets);
    const offline = targets.filter((id) => !online.has(id));
    if (!offline.length) return;

    const users = (await userRepository.findContactsByIds(offline)).filter((u) => u.email);
    const where = channel.kind === 'dm'
      ? ((channel.members || []).length > 2 ? 'a group conversation' : 'a direct message')
      : spaceLabel(channel);
    const link = `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/team/chat?c=${idOf(channel)}`;
    const preview = plainMessageText(message.text).slice(0, 300) || '(shared a file)';
    await Promise.all(users.map((u) => emailHandler.sendEmail({
      to: u.email,
      subject: `${sender.name} mentioned you in ${where}`,
      text: `${sender.name} mentioned you in ${where} on team chat:\n\n${preview}\n\nOpen team chat: ${link}`,
    }).catch(() => {})));
  })().catch((err) => console.error('[chat] mention notification failed:', err.message));
}

async function insertMessage(channel, {
  kind, sender, text, clientId, attachments = [], mentions = [], mentionTeams = [], mentionAll = false, refs = [],
  threadRoot = null, threadOrder, quote = null, forwardedFrom = null, call = null, poll = null, push = true, replyTo = [],
}) {
  const at = new Date();
  // The id is chosen here so the channel's Home preview can name the message
  // in the same write that takes its seq.
  const _id = new mongoose.Types.ObjectId();
  const lastPreview = homePreviewOf({ _id, kind, sender, text, attachments, poll });
  const seq = await chatRepository.nextSeq(channel._id, at, lastPreview);
  if (seq == null) throw fail('Channel not found', 404);
  // Shown in the Order updates tab: an automatic post, or a reply in its thread.
  const updates = kind === 'system' || threadRoot?.kind === 'system' || threadRoot?.lane === 'updates';

  let doc;
  try {
    doc = await chatRepository.createMessage({
      _id,
      channel: channel._id,
      seq,
      kind,
      ...(updates ? { lane: 'updates' } : {}),
      sender: sender?._id ?? null,
      text,
      attachments,
      mentions,
      mentionTeams,
      ...(mentionAll ? { mentionAll: true } : {}),
      refs,
      ...(forwardedFrom ? { forwardedFrom } : {}),
      ...(threadRoot ? { threadRoot: threadRoot._id } : { activitySeq: seq }),
      ...(threadOrder ? { threadOrder } : {}),
      ...(clientId ? { clientId } : {}),
      ...(quote ? { quote } : {}),
      ...(call ? { call } : {}),
      ...(poll ? { poll } : {}),
    });
  } catch (err) {
    // Same clientId raced in from a parallel request: return the winner. The seq
    // we took stays unused — harmless, readers never assume seqs are contiguous.
    if (err?.code === 11000 && clientId) {
      const existing = await chatRepository.findByClientId(channel._id, sender?._id ?? null, clientId);
      if (existing) {
        // Our preview now names a message that was never written. Point it at
        // the winner, unless a newer message has already moved it on.
        await chatRepository.repointPreview(channel._id, _id, homePreviewOf(existing));
        return { message: shapeMessage(existing), duplicate: true };
      }
    }
    throw err;
  }

  // Your own message is never "unread" — in the tab it was written in.
  if (sender) await markRead(sender._id, channel._id, seq, updates ? 'updates' : 'chat');

  const message = shapeMessage(doc, sender);
  // A reply moves its thread: the root's summary and position travel with the
  // event, so every open timeline can bring the thread back to the bottom.
  let thread = null;
  if (threadRoot) {
    const root = await chatRepository.bumpThread(threadRoot._id, {
      seq,
      at,
      preview: ((poll ? `📊 ${text}` : text) || (attachments.length ? 'Shared a file' : '')).slice(0, 200),
      by: kind === 'system' ? 'Autobacs updates' : sender?.name || '',
      mentions,
    });
    if (root) thread = shapeMessage(root);
    await recordThreadReply(channel, threadRoot, { kind, sender, seq, at });
  }
  await publishChatEvent({
    type: 'message', channelId: idOf(channel), route: audienceOf(channel), message, ...(thread ? { thread } : {}),
  });
  // The first link's card, fetched after the message is out — never awaited.
  if (kind === 'user') void attachPreview(channel, doc);
  // A pop-up on the devices of everyone who can see it — not awaited: chat never waits for push.
  if (push) void pushForMessage(channel, {
    kind, text: poll ? `📊 Poll: ${text}` : text, attachments, sender, updates, mentions, mentionTeams, mentionAll, threadRoot: threadRoot?._id ?? null,
    messageId: _id, replyTo,
  });
  return { message, thread, duplicate: false };
}

/**
 * Keep the "Threads" list in step with a reply. The message is already
 * written, so a failure here is logged rather than failing the send: the cost
 * is a thread missing from someone's list until the next reply, never a lost
 * or doubled message.
 */
async function recordThreadReply(channel, root, { kind, sender, seq, at }) {
  try {
    await chatRepository.recordThreadReply({
      root: root._id,
      channel: channel._id,
      replier: kind === 'user' ? sender?._id ?? null : null,
      rootAuthor: root.kind === 'user' && root.sender ? root.sender._id ?? root.sender : null,
      rootSeq: root.seq,
      seq,
      at,
    });
  } catch (err) {
    console.error('[chat] could not record thread reply:', err.message);
  }
}

/**
 * Does `user`, with notification setting `level` for a conversation, want to
 * hear about a message addressed to `mentions` / `mentionTeams`?
 */
export function wantsNotification(level, user, { mentions = [], mentionTeams = [], mentionAll = false, replyTo = [] } = {}) {
  if (level === 'off') return false;
  if (level !== 'mentions') return true;
  return notifyReason(user, { mentions, mentionTeams, mentionAll, replyTo }) !== 'message';
}

/**
 * Why a message concerns `user`: 'mention' (named, their team, or @all),
 * 'reply' (a reply to their message or thread), else 'message'. The phone
 * says so in the title ("Priya mentioned you") and rings on its own channel.
 */
export function notifyReason(user, { mentions = [], mentionTeams = [], mentionAll = false, replyTo = [] } = {}) {
  const uid = idOf(user);
  if (mentionAll || mentions.some((m) => idOf(m) === uid) || (!!teamOf(user) && mentionTeams.includes(teamOf(user)))) return 'mention';
  if (replyTo.some((r) => idOf(r) === uid)) return 'reply';
  return 'message';
}

// ── link previews ────────────────────────────────────────────────────────────

const MAX_PREVIEWS_IN_FLIGHT = 4;
let previewsInFlight = 0;

/**
 * Fetch the card for a message's first link and tell the room. Best-effort:
 * a slow site, a blocked address or a busy server simply means no card. Kept
 * to a few fetches at once so a burst of links cannot tie up the server.
 */
async function attachPreview(channel, m) {
  const url = firstUrl(m.text);
  if (!url || !linkPreviewsEnabled() || previewsInFlight >= MAX_PREVIEWS_IN_FLIGHT) return;
  if (MEET_URL.test(url)) return; // a call link gets a "Join call" card on screen instead
  previewsInFlight += 1;
  try {
    const preview = await previewFor(url);
    if (!preview) return;
    await publishPreview(channel, await chatRepository.setPreview(m._id, m.text, preview));
  } catch (err) {
    console.error('[chat] link preview failed (ignored):', err.message);
  } finally {
    previewsInFlight -= 1;
  }
}

async function publishPreview(channel, updated) {
  if (!updated) return;
  await publishChatEvent({
    type: 'message_preview',
    channelId: idOf(channel),
    route: audienceOf(channel),
    messageId: idOf(updated),
    threadRoot: updated.threadRoot ? idOf(updated.threadRoot) : null,
    preview: updated.preview ? { url: updated.preview.url, title: updated.preview.title, description: updated.preview.description || '', site: updated.preview.site || '' } : null,
  });
}

/**
 * Push notification for a new message (services/pushService.js). Everyone who
 * can read the channel, except the sender — admins included, for every team's
 * space: the owner asked to hear about all of it, and it matches what their bell
 * already counts and chimes for in the page. Never throws.
 */
/** A message with no words: what it carries, for the notification line. */
export function attachmentLine(attachments = []) {
  if (!attachments.length) return '';
  const a = attachments[0];
  if (String(a.mime || '').startsWith('audio/')) return '🎤 Voice message';
  if (a.kind === 'image') return attachments.length > 1 ? `📷 ${attachments.length} photos` : '📷 Photo';
  if (a.kind === 'video') return '🎥 Video';
  return '📎 Shared a file';
}

async function pushForMessage(channel, {
  kind, text, attachments = [], sender, updates = false, mentions = [], mentionTeams = [], mentionAll = false, threadRoot = null,
  messageId = null, replyTo = [],
}) {
  try {
    // Browser pop-ups need the VAPID keys; phone pop-ups (RV Chats) need only a
    // registered phone. Neither → nothing to do, and no staff list is read.
    const web = pushConfigured();
    if (!web && !(await chatPushRepository.anyDevice())) return;
    const senderId = idOf(sender);
    const people = await userRepository.findChatUsers();
    const readers = people.filter((u) => idOf(u) !== senderId && canAccess(u, channel));
    if (!readers.length) return;
    // Each reader's own setting for this conversation ("@mentions only", "off").
    const quiet = new Map((await chatRepository.findQuietened(channel._id, readers.map((u) => u._id)))
      .map((r) => [idOf(r.user), r.notify]));
    const addressed = { mentions, mentionTeams, mentionAll, replyTo };
    const recipients = readers.filter((u) => wantsNotification(quiet.get(idOf(u)) ?? 'all', u, addressed));
    if (!recipients.length) return;
    const where = channel.kind === 'dm'
      ? ((channel.members || []).length > 2 ? 'Group' : '')
      : channel.customName ? channel.customName
        : channel.audience === 'teams' ? pairName(channel.teams || [])
          : (channel.team ? STAFF_TEAM_LABELS[channel.team] || channel.team : spaceLabel(channel));
    const body = (plainMessageText(text) || attachmentLine(attachments)).replace(/\s+/g, ' ').slice(0, 200);
    const title = kind === 'system' ? `Autobacs update${where ? ` · ${where}` : ''}` : `${sender?.name || 'Message'}${where ? ` · ${where}` : ''}`;
    // The phone app opens the same conversation (thread, message) on tap, and
    // says when the message is FOR you: "Priya mentioned you · Sales".
    const phone = sendToPhones(
      recipients.map((u) => {
        const reason = kind === 'user' ? notifyReason(u, addressed) : 'message';
        return {
          userId: idOf(u),
          ...(reason !== 'message' && {
            title: `${sender?.name || 'Someone'} ${reason === 'mention' ? 'mentioned you' : 'replied to you'}${where ? ` · ${where}` : ''}`,
            androidChannel: ANDROID_MENTIONS_CHANNEL,
          }),
          data: {
            type: 'chat',
            channelId: idOf(channel),
            ...(messageId && { messageId: idOf(messageId) }),
            reason,
            ...(threadRoot && { threadRoot: idOf(threadRoot) }),
            ...(updates && { updates: true }),
          },
        };
      }),
      { title, body },
    );
    if (web) await sendToUsers(
      // An order update opens that space's Order updates tab, a thread reply
      // opens its thread, a message opens Chat.
      recipients.map((u) => ({
        userId: idOf(u),
        url: `${isAdmin(u) ? '/admin/chat' : '/team/chat'}?c=${idOf(channel)}${updates ? '&t=updates' : ''}${threadRoot ? `&th=${idOf(threadRoot)}` : ''}`,
      })),
      {
        title,
        body,
        // Separate tags, so an order update never replaces a chat pop-up (or vice versa).
        tag: `chat-${idOf(channel)}${updates ? '-updates' : ''}`,
      },
    );
    await phone; // never rejects (sendToPhones catches everything)
  } catch (err) {
    console.error('[Chat] push failed (ignored):', err.message);
  }
}

/**
 * Post an automatic message from the system into a default space (e.g. 'team:operations').
 * Used by business events (new paid order, refund request…). Never throws: a chat
 * hiccup must not fail the business operation that triggered it.
 */
export async function postSystemMessage(spaceKey, text, { key, orderIds, mentions, threadOrder } = {}) {
  try {
    await ensureDefaultSpaces();
    const channel = await chatRepository.findChannelByKey(spaceKey);
    const body = cleanText(text).slice(0, MESSAGE_MAX_LENGTH);
    if (!channel || !body) return null;

    // `key` makes the post idempotent: the queue retries a job, this posts once.
    // System messages have sender null, so (channel, null, key) is the unique tuple.
    if (key) {
      const existing = await chatRepository.findByClientId(channel._id, null, key);
      if (existing) return shapeMessage(existing);
    }
    const refs = await resolveOrderRefs(orderIds);
    // Same visibility filter as a person's mention. No email: the event that
    // triggered this post has already emailed the people it addresses.
    const [people] = await resolveMentions(channel, mentions, []);
    const base = { kind: 'system', sender: null, text: body, clientId: key, refs, mentions: people };

    // One thread per order per space: the first update starts it, the rest reply.
    const orderId = threadOrder && mongoose.isValidObjectId(threadOrder) ? new mongoose.Types.ObjectId(String(threadOrder)) : null;
    if (orderId) {
      const root = await chatRepository.findOrderThreadRoot(channel._id, orderId);
      if (root) return (await insertMessage(channel, { ...base, threadRoot: root })).message;
      try {
        return (await insertMessage(channel, { ...base, threadOrder: orderId })).message;
      } catch (err) {
        // Two first updates raced to start the thread; the loser replies to the winner.
        // (A duplicate on the idempotency key is handled inside insertMessage.)
        if (err?.code !== 11000) throw err;
        const winner = await chatRepository.findOrderThreadRoot(channel._id, orderId);
        if (!winner) throw err;
        return (await insertMessage(channel, { ...base, threadRoot: winner })).message;
      }
    }
    return (await insertMessage(channel, base)).message;
  } catch (err) {
    console.error(`[chat] system message to ${spaceKey} failed:`, err.message);
    return null;
  }
}

/**
 * The line a finished person-to-person call leaves in its DM (chatCallService).
 * Written as the caller's, keyed on the call id so a retried end writes it once.
 * Only a missed call pops up on the callee's devices and stays unread for them;
 * any other outcome is something both people just took part in.
 */
export const CALL_LINE_TEXT = Object.freeze({
  completed: (media) => `${media === 'audio' ? 'Voice' : 'Video'} call`,
  declined: (media) => `Declined ${media === 'audio' ? 'voice' : 'video'} call`,
  missed: (media) => `Missed ${media === 'audio' ? 'voice' : 'video'} call`,
  cancelled: (media) => `Missed ${media === 'audio' ? 'voice' : 'video'} call`,
  failed: (media) => `${media === 'audio' ? 'Voice' : 'Video'} call ended`,
});

export async function postCallLine(channelId, { callId, caller, callee, media, outcome, durationSec = 0 }) {
  const channel = await chatRepository.findChannelById(channelId);
  if (!channel) return null;
  const text = CALL_LINE_TEXT[outcome](media);
  const unanswered = outcome === 'missed' || outcome === 'cancelled';
  const { message } = await insertMessage(channel, {
    kind: 'call',
    sender: caller,
    text,
    clientId: `call:${idOf(callId)}`,
    call: { callId, media, outcome, durationSec: Math.max(0, Math.round(durationSec)) },
    push: unanswered,
  });
  if (!unanswered && callee) await markRead(callee._id ?? callee, channel._id, message.seq, 'chat');
  return message;
}

const READ_PARTS = ['chat', 'updates', 'all'];

/**
 * Mark one tab read up to `seq` — 'chat', 'updates', or 'all' (both; what a
 * page loaded before the split still sends).
 */
export async function markChannelRead(user, channelId, seq, part = 'all') {
  const channel = await loadAccessible(user, channelId);
  const which = READ_PARTS.includes(part) ? part : 'all';
  const upTo = Math.min(Math.max(Number(seq) || 0, 0), channel.lastMessageSeq);
  await markRead(user._id, channel._id, upTo, which);
  // Direct messages and small groups show "Seen" live; tell the others there.
  // Spaces do not: one read in #company would wake every open tab in the company.
  if (channel.kind === 'dm' && which !== 'updates' && upTo > 0) {
    void publishChatEvent({ type: 'seen', channelId: idOf(channel), route: audienceOf(channel), userId: idOf(user), seq: upTo })
      .catch(() => {});
  }
  return { lastReadSeq: upTo, part: which };
}

/** The most people "Seen by" lists (a whole-company space is a few dozen; this is a ceiling, not a page). */
export const SEEN_BY_MAX = 500;

/**
 * "Seen by": who among the people who can read this conversation (other than
 * the author) has read up to this message, and who has not yet. For chat
 * messages in the conversation itself — thread replies are read in their
 * thread, which keeps no per-person position, so they are not offered.
 * Same visibility rule as reading the message: 404 unless I can read it.
 */
export async function seenBy(user, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);
  if (m.deletedAt) throw fail('This message was deleted', 404);
  if (m.kind !== 'user' || m.threadRoot) throw fail('"Seen by" is shown for messages in the conversation only', 400);
  const authorId = idOf(m.sender);
  // Member-only conversations (direct messages, groups, private spaces) read just their
  // members; open spaces read the staff list. canAccess still decides either way.
  const memberOnly = channel.kind === 'dm' || channel.audience === 'members';
  const candidates = memberOnly
    ? await userRepository.findChatUsersByIds((channel.members || []).map(idOf))
    : await userRepository.findChatUsers();
  const people = candidates
    .filter((u) => idOf(u) !== authorId && canAccess(u, channel))
    .slice(0, SEEN_BY_MAX);
  const positions = await chatRepository.findReadPositions(channel._id, people.map((u) => u._id));
  const at = new Map(positions.map((p) => [idOf(p.user), p]));
  const seen = [];
  const notSeen = [];
  for (const u of people) {
    const p = at.get(idOf(u));
    if (p && p.lastReadSeq >= m.seq) seen.push(personOf(u));
    else notSeen.push(personOf(u));
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  return { messageId: idOf(m), seen: seen.sort(byName), notSeen: notSeen.sort(byName) };
}

// ── editing and deleting your own message ────────────────────────────────────
/*
  The author may edit or delete their own message for CHAT_EDIT_WINDOW_MS after
  sending it. Nobody may EDIT anyone else's — not a head, not an admin. Whoever
  runs a group (company admin, group admin) may DELETE any person's message in
  it, at any time (owner, 2026-12-31): everyone sees it was a group admin, and
  the group's change history says who.

  Chat stays part of the company record (the reason deleting was switched off
  in the first place): both actions are SOFT. The row and its earlier text stay,
  and an admin reading the conversation sees them. What changes is what
  everyone else sees — "edited", or "This message was deleted".

  A snapshot of the old words also lives in two other places, and both are
  handled here, or the delete would only be cosmetic:
    - the `quote` of every reply that quoted it (flagged / refreshed);
    - the thread root's "last reply" summary, when this was the newest reply.
*/

const windowStart = (now = Date.now()) => new Date(now - CHAT_EDIT_WINDOW_MS);
const previewOf = (m) => (m.text || ((m.attachments || []).length ? 'Shared a file' : '')).slice(0, 200);

/** The channel's Home-list preview of message `m` (ChatChannel.lastPreview). */
export const HOME_PREVIEW_LENGTH = 140;
function homePreviewOf(m) {
  const files = m.attachments || [];
  const text = (m.poll ? `📊 ${m.text || ''}` : m.text || '').replace(/\s+/g, ' ').trim()
    || (files.length === 1
      ? (String(files[0].mime || '').startsWith('audio/') ? '🎤 Voice message' : `📎 ${files[0].name}`)
      : files.length ? `📎 ${files.length} files` : '');
  return {
    message: m._id,
    sender: m.kind === 'system' ? null : m.sender?._id ?? m.sender ?? null,
    by: m.kind === 'system' ? 'Autobacs updates' : (m.sender?.name || '').slice(0, 80),
    text: text.slice(0, HOME_PREVIEW_LENGTH),
  };
}

/** Rewrite the channel's preview if it shows `m`, and tell its readers' lists to refresh. */
async function refreshHomePreview(channel, m, fields) {
  if (await chatRepository.setPreviewIfLatest(channel._id, m._id, fields)) {
    await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(channel) });
  }
}
const EDIT_WINDOW_MINUTES = Math.round(CHAT_EDIT_WINDOW_MS / 60000);

/**
 * Load a message the user is about to change, and say plainly why not when
 * they may not. Order matters: "not a channel you can see" (404) before "not
 * yours" before "too late", so nobody learns anything about a message they
 * could not read, and a non-author is not told how old someone else's is.
 */
async function loadOwnMessage(user, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageWithSender(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);
  if (m.kind !== 'user' || idOf(m.sender) !== idOf(user._id)) {
    throw fail('You can only change your own messages', 403);
  }
  return { m, channel };
}

/**
 * A message `user` may delete: their own, or — for whoever runs the group (the
 * company admin or a group admin, never a moderator) — any person's message in
 * it, however old. Direct messages have nobody who runs them, and an automatic
 * post is nobody's to delete.
 */
async function loadDeletable(user, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageWithSender(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);
  const runs = mayRunGroup(user, channel);
  if (m.kind !== 'user' || (!runs && idOf(m.sender) !== idOf(user._id))) {
    throw fail(m.kind === 'user' ? 'You can only delete your own messages' : 'Automatic updates cannot be deleted', 403);
  }
  return { m, channel, runs };
}

function assertWithinWindow(m) {
  if (new Date(m.createdAt).getTime() < windowStart().getTime()) {
    throw fail(`Messages can only be edited or deleted within ${EDIT_WINDOW_MINUTES} minutes of sending`, 403);
  }
}

/**
 * If `m` is its thread's newest reply, rewrite the thread's summary from the
 * newest reply everyone can still see. Returns the root shaped for broadcast
 * (no viewer), or null when the thread did not change.
 */
async function refreshThreadSummaryFor(m) {
  if (!m.threadRoot) return null;
  const root = await chatRepository.findMessageById(m.threadRoot);
  if (!root || root.activitySeq !== m.seq) return null; // a newer reply leads the summary
  const latest = await chatRepository.findLatestLiveReply(root._id);
  const updated = await chatRepository.setThreadSummary(root._id, latest
    ? {
      preview: previewOf(latest),
      by: latest.kind === 'system' ? 'Autobacs updates' : latest.sender?.name || '',
      mentions: latest.mentions || [],
    }
    : { preview: '', by: '', mentions: [] });
  return updated ? shapeMessage(updated) : null;
}

/**
 * Edit your own message's text. Attachments, mentions and references stay as
 * they were — and nobody is emailed again: a mention notification is about the
 * moment you were addressed, and re-sending it on every typo fix would teach
 * people to ignore them.
 */
export async function editMessage(user, messageId, { text } = {}) {
  const { m, channel } = await loadOwnMessage(user, messageId);
  if (m.deletedAt) throw fail('This message was deleted', 409);
  // People vote on the words they saw; changing the question under them would change their answer.
  if (m.poll) throw fail('A poll cannot be edited — delete it and send a new one', 409);
  assertWithinWindow(m);

  const body = cleanMessageMarkup(cleanText(text));
  if (body.length > MESSAGE_MAX_LENGTH) throw fail(tooLongMessage(), 400);
  if (!body && !(m.attachments || []).length) {
    throw fail('A message needs some text — delete it instead', 400);
  }
  if (body === m.text) return { message: shapeMessage(m, null, user), thread: null };

  const updated = await chatRepository.editOwnMessage(m._id, user._id, {
    fromText: m.text, toText: body, notBefore: windowStart(),
  });
  if (!updated) {
    // Lost a race: the window closed between the check and the write, or a
    // second edit landed first. Re-read to give the real reason.
    const now = await chatRepository.findMessageById(m._id);
    if (now?.deletedAt) throw fail('This message was deleted', 409);
    assertWithinWindow(now);
    throw fail('This message was changed at the same time — please try again', 409);
  }

  await chatRepository.refreshQuotePreviews(channel._id, updated._id, previewOf(updated));
  // A different first link (or none) means a different card (or none).
  if (firstUrl(updated.text) !== firstUrl(m.text)) {
    if (m.preview) await publishPreview(channel, await chatRepository.setPreview(updated._id, updated.text, null));
    void attachPreview(channel, updated);
  }
  const thread = await refreshThreadSummaryFor(updated);
  await refreshHomePreview(channel, updated, { text: homePreviewOf(updated).text });
  await publishChatEvent({
    type: 'message_edited',
    channelId: idOf(channel),
    route: audienceOf(channel),
    message: shapeMessage(updated), // broadcast: no viewer, never the history
    ...(thread ? { thread } : {}),
  });
  return { message: shapeMessage(updated, null, user), thread };
}

/**
 * Delete your own message. Deleting one that is already deleted is a success,
 * not an error: the person wanted it gone, and it is — a double click or a
 * retried request should not show them a failure.
 */
export async function deleteMessage(user, messageId) {
  const { m, channel, runs } = await loadDeletable(user, messageId);
  if (m.deletedAt) return { deleted: true, messageId: idOf(m), thread: null };
  if (!runs) assertWithinWindow(m);

  const updated = runs
    ? await chatRepository.deleteAnyMessage(m._id, user._id)
    : await chatRepository.deleteOwnMessage(m._id, user._id, { notBefore: windowStart() });
  if (!updated) {
    const now = await chatRepository.findMessageById(m._id);
    if (now?.deletedAt) return { deleted: true, messageId: idOf(m), thread: null };
    assertWithinWindow(now);
    throw fail('Could not delete the message — please try again', 409);
  }

  await chatRepository.markQuotesDeleted(channel._id, updated._id);
  const thread = await refreshThreadSummaryFor(updated);
  // The deleted words must not live on in the Home list.
  await refreshHomePreview(channel, updated, { text: '', deleted: true });
  // Only the id goes out. The words stay in the database for admins, and the
  // live stream reaches everyone in the channel.
  await publishChatEvent({
    type: 'message_deleted',
    channelId: idOf(channel),
    route: audienceOf(channel),
    messageId: idOf(updated),
    ...(wasRemovedByAdmin(updated) ? { byAdmin: true } : {}),
    ...(thread ? { thread } : {}),
  });
  return {
    deleted: true, messageId: idOf(updated), thread,
    // For the group's change history: whose message it was, never what it said.
    ...(wasRemovedByAdmin(updated) ? { removed: { channelId: idOf(channel), userId: idOf(updated.sender) } } : {}),
  };
}

/** Did `user` delete this message for themselves? */
const isHiddenFrom = (m, user) => (m.hiddenFor || []).some((id) => idOf(id) === idOf(user));

/**
 * "Delete for me": the message disappears for the caller only — any message
 * they can read, however old. Nobody else is told and nothing is destroyed, so
 * the company record stays whole. `on: false` brings it back. Idempotent.
 */
export async function hideMessage(user, messageId, { on = true } = {}) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);
  const hide = on !== false;
  await chatRepository.setHidden(m._id, user._id, hide);
  if (hide && channel.lastPreview && idOf(channel.lastPreview.message) === idOf(m)) {
    await chatRepository.setHiddenLatest(user._id, channel._id, m._id);
  }
  return { messageId: idOf(m), channelId: idOf(channel), hidden: hide };
}

/** A group people made: its members are exactly its list, and it can be deleted. */
const isCustomGroup = (channel) => channel.kind === 'space' && channel.audience === 'members' && !channel.system;
/** A space the app made: its people come from their team, adjusted by the admin (see models/ChatChannel.js). */
export const isAutomatic = (channel) => channel.kind === 'space' && !isCustomGroup(channel);

/** A group's own admins (ids), always people in it. Custom groups from before `groupAdmins` are run by their creator. */
export function groupAdminsOf(channel) {
  const ids = channel.groupAdmins ?? (isCustomGroup(channel) && channel.createdBy ? [channel.createdBy] : []);
  if (isAutomatic(channel)) return ids.map(idOf).filter((id) => !has(channel.removed, id));
  const members = new Set((channel.members || []).map(idOf));
  return ids.map(idOf).filter((id) => members.has(id));
}

/** A custom group's moderators (ids), always people in it. A group admin already does more, so is not listed twice. */
export function moderatorsOf(channel) {
  if (!isCustomGroup(channel)) return [];
  const members = new Set((channel.members || []).map(idOf));
  const admins = new Set(groupAdminsOf(channel));
  return (channel.moderators || []).map(idOf).filter((id) => members.has(id) && !admins.has(id));
}

/** Who runs a group — its admins and settings: the company admin and the group's admins (while they can read it). */
export const mayRunGroup = (user, channel) => channel.kind === 'space'
  && (isAdmin(user) || (canAccess(user, channel) && groupAdminsOf(channel).includes(idOf(user))));

/**
 * Who adds and removes people. A custom group: whoever runs it, its moderators, and any
 * team head who is in it. An automatic space: only the company admin — it holds a whole
 * team's private talk and order updates.
 */
export const mayManageMembers = (user, channel) => (isCustomGroup(channel)
  ? mayRunGroup(user, channel) || (canAccess(user, channel) && (user?.staff?.isHead === true || moderatorsOf(channel).includes(idOf(user))))
  : channel.kind === 'space' && isAdmin(user));

/**
 * Who opens a group to people outside it. Whoever joins can read what was already
 * written, so it takes both: running the group and choosing its people. In an
 * automatic space that is the company admin alone.
 */
export const mayOpenUp = (user, channel) => channel.audience !== 'all' && mayRunGroup(user, channel) && mayManageMembers(user, channel);

/** Name, description and photo: whoever runs it, a team head in it, or every member where the group allows it. */
export const mayEditDetails = (user, channel) => mayRunGroup(user, channel)
  || (isCustomGroup(channel) && user?.staff?.isHead === true && canAccess(user, channel))
  || (channel.kind === 'space' && channel.whoEdits === 'everyone' && canAccess(user, channel));

/** May this person write here? Everyone who can read — unless the group lets only its admins post. */
export const mayPost = (user, channel) => channel.kind !== 'space' || channel.whoPosts !== 'admins' || mayRunGroup(user, channel);

/** Only groups people made: automatic posts (orders, payments, refunds) go to the others. */
const mayDelete = (user, channel) => isCustomGroup(channel) && mayRunGroup(user, channel);

function assertMayPost(user, channel) {
  if (!mayPost(user, channel)) throw fail('Only group admins can send messages in this group', 403);
}

export async function loadManageable(user, channelId, may = mayManageMembers) {
  const channel = await loadAccessible(user, channelId);
  if (channel.kind !== 'space') throw fail('A direct message has no group settings', 400);
  if (!may(user, channel)) {
    throw fail(isAutomatic(channel) && may === mayManageMembers ? 'Only the admin can change who is in this chat' : REFUSED.get(may), 403);
  }
  return channel;
}
const REFUSED = new Map([
  [mayManageMembers, 'Only a group admin, a moderator or a team head in this group can change who is in it'],
  [mayEditDetails, 'Only a group admin or a team head in this group can change it'],
  [mayRunGroup, 'Only a group admin can do that'],
  [mayOpenUp, 'Only the admin, or a group admin of a group people made, can change who may join'],
]);

/** The people of a group. In an automatic space, `added`: put in by the admin, not by their team. */
export async function memberList(channel) {
  const admins = new Set(groupAdminsOf(channel));
  const mods = new Set(moderatorsOf(channel));
  const row = (u) => ({ ...personOf(u), groupAdmin: admins.has(idOf(u)), ...(mods.has(idOf(u)) ? { moderator: true } : {}) });
  if (isAutomatic(channel)) {
    return (await userRepository.findChatUsers()).filter((u) => isListed(u, channel))
      .map((u) => ({ ...row(u), ...(inByTeam(u, channel) ? {} : { added: true }) }));
  }
  return (await userRepository.findDisplayByIds((channel.members || []).map(idOf))).map(row);
}

/** Who asked to join, longest waiting first. Someone who has left since is dropped. */
async function waitingToJoin(channel) {
  const asked = new Map((channel.joinRequests || []).map((r) => [idOf(r.user), r.at]));
  if (!asked.size) return [];
  return (await userRepository.findChatUsersByIds([...asked.keys()]))
    .map((u) => ({ ...personOf(u), askedAt: asked.get(idOf(u)) }))
    .sort((a, b) => new Date(a.askedAt) - new Date(b.askedAt));
}

/**
 * The people in a group or space, for its Group info panel. Anyone who can read
 * it may look; what they may change is in the flags.
 */
export async function listSpaceMembers(user, channelId) {
  const channel = await loadAccessible(user, channelId);
  if (channel.kind !== 'space') throw fail('This chat has no member list', 400);
  const canManage = mayManageMembers(user, channel);
  const automatic = isAutomatic(channel);
  // Taken out of an automatic space, so the admin can see it and put them back.
  const takenOut = automatic && canManage
    ? (await userRepository.findChatUsersByIds((channel.removed || []).map(idOf))).filter((u) => inByTeam(u, channel)).map(personOf)
    : [];
  return {
    members: await memberList(channel),
    ...(automatic ? { automatic: true, takenOut } : {}),
    canManage,
    canDelete: mayDelete(user, channel),
    // May I choose the group's admins and settings?
    canRun: mayRunGroup(user, channel),
    whoPosts: channel.whoPosts ?? 'everyone',
    whoEdits: channel.whoEdits ?? 'admins',
    whoJoins: channel.whoJoins ?? 'invite',
    canOpenUp: mayOpenUp(user, channel),
    ...(canManage ? { requests: await waitingToJoin(channel) } : {}),
    createdBy: channel.createdBy ? idOf(channel.createdBy) : null,
  };
}

/**
 * Delete a custom group — the company admin or a group admin. It disappears for everyone; its messages
 * and files are kept (archived), not destroyed, so nothing said in it is lost.
 */
export async function deleteSpace(user, channelId) {
  const channel = await loadAccessible(user, channelId);
  if (channel.kind !== 'space') throw fail('A direct message cannot be deleted', 400);
  if (isAutomatic(channel)) throw fail('This chat is built in: automatic updates are posted here, so it cannot be deleted. You can take people out, or let only group admins send messages.', 400);
  if (!mayDelete(user, channel)) throw fail('Only a group admin can delete this group', 403);
  const before = audienceOf(channel);
  const archived = await chatRepository.archiveGroup(channel._id, user._id);
  if (!archived) throw fail('Channel not found', 404);
  // Everyone who had it in their list drops it (route computed before archiving).
  await publishChatEvent({ type: 'channel', channelId: idOf(archived), route: before });
  return { deleted: true };
}

/** Add people to a group or space. Only active staff and admins can be added. */
export async function addSpaceMembers(user, channelId, userIds) {
  const channel = await loadManageable(user, channelId);
  const requested = [...new Set((Array.isArray(userIds) ? userIds : []).map(String).filter((id) => mongoose.isValidObjectId(id)))];
  if (!requested.length) throw fail('Choose who to add', 400);
  const valid = await userRepository.findChatUsersByIds(requested);
  if (!valid.length) throw fail('Those people cannot use team chat', 400);
  const updated = isAutomatic(channel)
    // Someone of the team who had been taken out is simply put back; anyone else is an extra member.
    ? await chatRepository.adjustAutoMembers(channel._id, {
      back: valid.map((u) => u._id), put: valid.filter((u) => !inByTeam(u, channel)).map((u) => u._id),
    })
    : await chatRepository.addMembers(channel._id, valid.map((u) => u._id));
  if (!updated) throw fail('Channel not found', 404);
  // The new members' channel lists refresh; the stream reaches them by membership.
  await publishChatEvent({ type: 'channel', channelId: idOf(updated), route: audienceOf(updated) });
  return { members: await memberList(updated), added: valid.length };
}

/** Remove someone from a group or space. A group admin is stepped down first, so a group never loses its last one by accident. */
export async function removeSpaceMember(user, channelId, memberId) {
  const channel = await loadManageable(user, channelId);
  if (!mongoose.isValidObjectId(memberId)) throw fail('Person not found', 404);
  if (groupAdminsOf(channel).includes(String(memberId))) {
    throw fail('This person is a group admin. Remove them as group admin first.', 400);
  }
  // Moderators look after members, not each other.
  if (moderatorsOf(channel).includes(String(memberId)) && !mayRunGroup(user, channel)) {
    throw fail('This person is a moderator. Only a group admin can remove them.', 403);
  }
  const before = audienceOf(channel);
  let updated;
  if (isAutomatic(channel)) {
    const [person] = await userRepository.findDisplayByIds([memberId]);
    if (!person) throw fail('Person not found', 404);
    if (isAdmin(person)) throw fail('Admins can see every group, so they cannot be taken out of one', 400);
    updated = await chatRepository.adjustAutoMembers(channel._id, {
      drop: [person._id], out: inByTeam(person, channel) ? [person._id] : [],
    });
  } else {
    updated = await chatRepository.removeMember(channel._id, memberId);
  }
  if (!updated) throw fail('Channel not found', 404);
  // Tell the removed person's list too (route computed before the removal).
  await publishChatEvent({ type: 'channel', channelId: idOf(updated), route: before });
  return { members: await memberList(updated) };
}

/** May `user` leave this group? Custom groups only — and not an admin, who sees every group anyway. */
export const mayLeave = (user, channel) => channel.kind === 'space' && channel.audience === 'members' && !channel.system
  && !isAdmin(user) && (channel.members || []).some((m) => idOf(m) === idOf(user));

/** Leave a custom group. Its last group admin first makes someone else one, so it is never left without. */
export async function leaveSpace(user, channelId) {
  const channel = await loadAccessible(user, channelId);
  if (channel.kind !== 'space' || channel.audience !== 'members') throw fail('You can only leave a group. This chat is set by your team.', 400);
  if (!mayLeave(user, channel)) throw fail('Admins see every group, so they cannot leave one', 400);
  const admins = groupAdminsOf(channel);
  const uid = idOf(user);
  let updated;
  if (admins.includes(uid)) {
    const rest = admins.filter((id) => id !== uid);
    if (!rest.length && channel.members.length > 1) {
      throw fail('You are the only group admin. Hand over the group to someone first, then leave.', 409);
    }
    updated = await chatRepository.setGroupAdmins(channel._id, { seen: channel.groupAdmins, admins: rest, leaving: user._id });
    if (!updated) throw fail(CHANGED_MEANWHILE, 409);
  } else {
    updated = await chatRepository.removeMember(channel._id, user._id);
    if (!updated) throw fail('Channel not found', 404);
  }
  // Routed as it was before, so my own other devices drop it too.
  await publishChatEvent({ type: 'channel', channelId: idOf(updated), route: audienceOf(channel) });
  return { left: true, channelId: idOf(updated) };
}

const CHANGED_MEANWHILE = 'This group was changed at the same moment. Please try again.';

/** Make a member a group admin, or step one down. */
export async function setGroupAdmin(user, channelId, memberId, { on = true } = {}) {
  const channel = await loadManageable(user, channelId, mayRunGroup);
  const id = String(memberId);
  if (!(await memberList(channel)).some((m) => m.id === id)) throw fail('This person is not in the group', 404);
  const admins = groupAdminsOf(channel);
  if (admins.includes(id) === on) return { members: await memberList(channel) }; // already so
  if (on) {
    if (!(await userRepository.findChatUsersByIds([id])).length) throw fail('This person can no longer use team chat', 400);
  } else {
    if (channel.createdBy && idOf(channel.createdBy) === id && id !== idOf(user) && !isAdmin(user)) {
      throw fail('Only the person who created the group can step down as its admin', 403);
    }
    // The company admin runs an automatic space, so that one may have none.
    if (admins.length === 1 && isCustomGroup(channel)) throw fail('A group needs at least one admin. Make someone else a group admin first.', 409);
  }
  return saveGroupAdmins(channel, on ? [...admins, id] : admins.filter((a) => a !== id), id);
}

/** Make a member a moderator — they add and remove people, nothing more — or step one down. */
export async function setModerator(user, channelId, memberId, { on = true } = {}) {
  const channel = await loadManageable(user, channelId, mayRunGroup);
  if (isAutomatic(channel)) throw fail('Only the admin changes who is in this chat, so it has no moderators', 400);
  const id = String(memberId);
  if (on) {
    if (!has(channel.members, id)) throw fail('This person is not in the group', 404);
    if (groupAdminsOf(channel).includes(id)) throw fail('This person is a group admin already', 400);
    if (!(await userRepository.findChatUsersByIds([id])).length) throw fail('This person can no longer use team chat', 400);
  }
  const updated = await chatRepository.setModerator(channel._id, id, on);
  if (!updated) throw fail(CHANGED_MEANWHILE, 409);
  await publishChatEvent({ type: 'channel', channelId: idOf(updated), route: audienceOf(updated) });
  return { members: await memberList(updated) };
}

/** Hand the group to someone else in it: they become a group admin and the caller stops being one, in one step. */
export async function handOverGroup(user, channelId, memberId) {
  const channel = await loadManageable(user, channelId, mayRunGroup);
  if (isAutomatic(channel)) throw fail('This chat is run by the admin. Make someone a group admin instead.', 400);
  const id = String(memberId);
  if (id === idOf(user)) throw fail('Choose someone else to hand over to', 400);
  if (!(channel.members || []).some((m) => idOf(m) === id)) throw fail('This person is not in the group', 404);
  if (!(await userRepository.findChatUsersByIds([id])).length) throw fail('This person can no longer use team chat', 400);
  const rest = groupAdminsOf(channel).filter((a) => a !== idOf(user) && a !== id);
  return saveGroupAdmins(channel, [...rest, id], id);
}

async function saveGroupAdmins(channel, admins, mustBeMember) {
  const updated = await chatRepository.setGroupAdmins(channel._id, {
    seen: channel.groupAdmins, admins, ...(isCustomGroup(channel) ? { mustBeMember } : {}),
  });
  if (!updated) throw fail(CHANGED_MEANWHILE, 409);
  await publishChatEvent({ type: 'channel', channelId: idOf(updated), route: audienceOf(updated) });
  return { members: await memberList(updated) };
}

export const DELETED_GROUPS_MAX = 50;

/** Deleted groups, for the company admin to bring one back. */
export async function listDeletedGroups(user) {
  if (!isAdmin(user)) throw fail('Only the admin can see deleted groups', 403);
  const rows = await chatRepository.findDeletedGroups(DELETED_GROUPS_MAX);
  return {
    groups: rows.map((c) => ({
      id: idOf(c), name: c.name, description: c.description || '', memberCount: (c.members || []).length,
      deletedAt: c.archivedAt ?? null, deletedBy: c.archivedBy?.name ?? null,
    })),
  };
}

/** Bring a deleted group back with its people, messages and files. Its name gets a number if it was reused meanwhile. */
export async function restoreGroup(user, channelId) {
  if (!isAdmin(user)) throw fail('Only the admin can restore a group', 403);
  const channel = await chatRepository.findChannelById(channelId);
  if (!channel || !channel.archived || !isCustomGroup(channel)) throw fail('Group not found', 404);
  let { name } = channel;
  for (let n = 2; await chatRepository.spaceNameTaken(spaceNameKey(name)); n += 1) name = `${channel.name.slice(0, 55)}${/\s/.test(channel.name) ? ' ' : '-'}${n}`;
  const restored = await chatRepository.restoreGroup(channel._id, name);
  if (!restored) throw fail('Group not found', 404);
  await publishChatEvent({ type: 'channel', channelId: idOf(restored), route: audienceOf(restored) });
  return { channel: { id: idOf(restored), name: restored.name } };
}

/**
 * Change a group's name, description, or who may post / edit. An automatic space
 * keeps its stored name (automatic posts and old links use it) and shows the
 * admin's instead; typing the automatic one again goes back to it.
 */
export async function updateSpace(user, channelId, { name, description, whoPosts, whoEdits, whoJoins } = {}) {
  const settings = whoPosts !== undefined || whoEdits !== undefined;
  const channel = await loadManageable(user, channelId, whoJoins !== undefined ? mayOpenUp : settings ? mayRunGroup : mayEditDetails);
  const fields = {};
  if (name !== undefined) {
    const clean = spaceName(name);
    if (isAutomatic(channel)) {
      const back = clean === channelNameFor({ ...channel, customName: undefined }, user);
      if (!back) await assertSpaceNameFree(clean, channel._id);
      fields.customName = back ? undefined : clean;
    } else if (clean !== channel.name) {
      // Its own name in another style ('team-leads' → 'Team Leads') is not a clash.
      await assertSpaceNameFree(clean, channel._id);
      fields.name = clean;
    }
  }
  if (description !== undefined) {
    const clean = cleanSpaceDescription(description);
    if (isAutomatic(channel)) {
      fields.customDescription = clean === descriptionFor({ ...channel, customDescription: undefined }, user) ? undefined : clean;
    } else fields.description = clean;
  }
  if (whoPosts !== undefined) fields.whoPosts = whoPosts;
  if (whoEdits !== undefined) fields.whoEdits = whoEdits;
  if (whoJoins !== undefined) fields.whoJoins = whoJoins;
  const updated = Object.keys(fields).length ? await chatRepository.updateGroup(channel._id, fields) : channel;
  if (!updated) throw fail('Channel not found', 404);
  await publishChatEvent({ type: 'channel', channelId: idOf(updated), route: audienceOf(updated) });
  return { channel: { id: idOf(updated), name: channelNameFor(updated, user), description: descriptionFor(updated, user) } };
}

/**
 * Set the group's photo, or (no file) remove it. Stored exactly like a photo
 * sent in the chat, so the same checks on size, type and who may see it apply.
 */
export async function setSpacePhoto(user, channelId, file = null) {
  const channel = await loadManageable(user, channelId, mayEditDetails);
  if (file && attachmentType(file.mimetype)?.kind !== 'image') throw fail('Choose a photo (JPG, PNG, WebP or GIF)', 400);
  if (file) assertRealFiles([file]);
  const [stored] = file ? await uploadChatAttachments([file], { channelId: idOf(channel) }) : [];
  const photo = stored ? { url: stored.url, publicId: stored.publicId, provider: stored.provider } : null;
  const before = await chatRepository.setGroupPhoto(channel._id, photo);
  if (!before) throw fail('Channel not found', 404);
  // The old file is of no use to anyone; failing to remove it must not fail the change.
  if (before.photo?.provider === 'r2') {
    await deletePrivateAsset({ publicId: before.photo.publicId, provider: 'r2' }).catch((err) => console.error('[chat] old group photo not removed:', err.message));
  }
  await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(channel) });
  return { channelId: idOf(channel), photoUrl: photo?.url ?? null };
}

/** A group name must be long enough, not a built-in space's, and not another group's. */
async function assertSpaceNameFree(cleanName, exceptId = null) {
  const key = spaceNameKey(cleanName);
  if (key.length < 2) throw fail('Space name must be at least 2 characters', 400);
  if (cleanName.length > SPACE_NAME_MAX) throw fail(`The name is too long (max ${SPACE_NAME_MAX} characters)`, 400);
  const reserved = new Set([
    ...DEFAULT_SPACES.map((s) => s.name),
    ...STAFF_TEAM_VALUES.map((t) => STAFF_TEAM_LABELS[t]),
    ...Object.values(SPACE_DISPLAY_NAMES), // "Team Report"
    'company',
  ].map(spaceNameKey));
  if (reserved.has(key)) throw fail('That name is already used by a default space', 409);
  if (await chatRepository.spaceNameTaken(key, exceptId)) throw fail('A space with that name already exists', 409);
}

/** New custom space. Admins and team heads only; the creator is always a member. */
/** A space's "what is it for?" line: refused when over the cap, never cut. */
function cleanSpaceDescription(raw) {
  const text = cleanText(raw);
  if (text.length > SPACE_DESCRIPTION_MAX) {
    throw fail(`The description is too long (max ${SPACE_DESCRIPTION_MAX.toLocaleString('en-IN')} characters).`, 400);
  }
  return text;
}

export async function createSpace(user, { name, description, memberIds, whoJoins } = {}) {
  if (!canCreateSpace(user)) throw fail('Only admins and team heads can create spaces', 403);
  const cleanName = spaceName(name);
  await assertSpaceNameFree(cleanName);

  const requested = Array.isArray(memberIds) ? memberIds.filter((id) => mongoose.isValidObjectId(id)) : [];
  const valid = await userRepository.findChatUsersByIds(requested);
  const members = [...new Set([idOf(user), ...valid.map(idOf)])];

  const channel = await chatRepository.createChannel({
    kind: 'space',
    name: cleanName,
    description: cleanSpaceDescription(description),
    audience: 'members',
    members,
    createdBy: user._id,
    groupAdmins: [user._id],
    ...(whoJoins ? { whoJoins } : {}),
  });
  await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(channel) });
  return { id: idOf(channel), name: channel.name };
}

/** How many other people a group conversation may have (8 including you), as in a Google Chat group DM. */
export const MAX_GROUP_OTHERS = 7;

/**
 * Open (or reuse) a conversation with one person (a DM) or a few (a group
 * conversation). Anyone who can chat may start either — unlike a named space,
 * which only admins and heads create.
 *
 * Both are kind 'dm': private to their members, admins NOT implicitly in.
 * The key is the sorted member ids, so opening the same people again — even
 * twice at the same moment — lands in the one conversation.
 */
export async function openConversation(user, { userId, userIds } = {}) {
  const requested = [...new Set([
    ...(userId ? [String(userId)] : []),
    ...(Array.isArray(userIds) ? userIds.map(String) : []),
  ])].filter((id) => id !== idOf(user));
  if (!requested.length) {
    if (userId && String(userId) === idOf(user)) throw fail('You cannot message yourself', 400);
    throw fail('Choose who to message', 400);
  }
  if (requested.length > MAX_GROUP_OTHERS) throw fail(`A group conversation can have up to ${MAX_GROUP_OTHERS + 1} people`, 400);
  if (requested.some((id) => !mongoose.isValidObjectId(id))) throw fail('Person not found', 404);
  const others = await userRepository.findChatUsersByIds(requested);
  if (others.length !== requested.length) throw fail('Person not found', 404);

  const members = [idOf(user), ...others.map(idOf)].sort();
  const key = members.length === 2 ? `dm:${members[0]}:${members[1]}` : `gdm:${members.join(':')}`;
  let channel = await chatRepository.findChannelByKey(key);
  if (!channel) {
    try {
      channel = await chatRepository.createChannel({
        kind: 'dm', key, audience: 'members', members, ...(members.length > 2 ? { createdBy: user._id } : {}),
      });
      await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(channel) });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      channel = await chatRepository.findChannelByKey(key); // someone opened it at the same moment
    }
  }
  return { id: idOf(channel) };
}

// ── reactions ────────────────────────────────────────────────────────────────
/*
  Anyone who can read a message can react to it — a person's message or an
  automatic order update (a ✅ on "Order paid" is how people say "on it").
  Not a deleted one: there is nothing left to react to.

  The request says what the reaction should BE (`on: true|false`), not "toggle":
  a retried or double-sent tap then lands in the same state instead of
  undoing itself. Reactions never send a pop-up or an email — they are the
  quiet way to answer.
*/

export const MAX_REACTIONS_PER_MESSAGE = 20;

/** The emoji, if `raw` is exactly one emoji; otherwise null (shared with task comments: utils/reactions.js). */
export { normalizeEmoji };

/** Add (`on`, the default) or remove the caller's reaction on a message. */
export async function reactToMessage(user, messageId, { emoji, on = true } = {}) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const e = normalizeEmoji(emoji);
  if (!e) throw fail('Pick an emoji', 400);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  // 404 before anything else: nobody learns a message exists in a channel they cannot read.
  const channel = await loadAccessible(user, m.channel);
  if (m.deletedAt) throw fail('This message was deleted', 409);

  const updated = await chatRepository.setReaction(m._id, user._id, e, on !== false, MAX_REACTIONS_PER_MESSAGE);
  if (!updated) throw fail('This message was deleted', 409); // deleted between the read and the write

  const reactions = shapeReactions(updated.reactions);
  if (on !== false && !reactions.some((r) => r.emoji === e)) {
    throw fail(`A message can have up to ${MAX_REACTIONS_PER_MESSAGE} different reactions`, 400);
  }
  // Only tell the room when something changed — a retried tap is silent.
  if (JSON.stringify(reactions) !== JSON.stringify(shapeReactions(m.reactions))) {
    await publishChatEvent({
      type: 'message_reactions',
      channelId: idOf(channel),
      route: audienceOf(channel),
      messageId: idOf(m),
      threadRoot: m.threadRoot ? idOf(m.threadRoot) : null,
      reactions,
    });
  }
  return { messageId: idOf(m), reactions };
}

// ── notification settings ───────────────────────────────────────────────────

export const NOTIFY_LEVELS = Object.freeze(['all', 'mentions', 'off']);

/**
 * Set how loudly a conversation reaches this person: 'all', 'mentions' (only
 * when they or their team are @mentioned) or 'off'. Their own setting only —
 * nobody can quieten a conversation for someone else.
 */
export async function setChannelNotify(user, channelId, level) {
  if (!NOTIFY_LEVELS.includes(level)) throw fail('Choose all, mentions or off', 400);
  const channel = await loadAccessible(user, channelId);
  await chatRepository.setNotify(user._id, channel._id, level);
  return { channelId: idOf(channel), notify: level };
}

/** The longest mute that ends by itself; "Always" is the 'off' setting. */
const MAX_MUTE_DAYS = 366;

/** Mute a conversation for me until a time (WhatsApp's "8 hours" / "1 week"); null un-mutes it. */
export async function muteChannel(user, channelId, until) {
  let end = null;
  if (until != null) {
    end = new Date(until);
    const now = Date.now();
    if (Number.isNaN(end.getTime()) || end.getTime() <= now) throw fail('Choose a time in the future', 400);
    if (end.getTime() > now + MAX_MUTE_DAYS * 86_400_000) throw fail('A mute can be at most a year long', 400);
  }
  const channel = await loadAccessible(user, channelId);
  await chatRepository.setMutedUntil(user._id, channel._id, end);
  return { channelId: idOf(channel), mutedUntil: end };
}

// ── mark as unread ───────────────────────────────────────────────────────────

/**
 * "Mark as unread" from a message: it and everything after it in the same tab
 * (Chat, or Order updates) count as unread again — for this person only.
 * Doing it twice is the same as doing it once.
 */
export async function markUnreadFrom(user, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);
  const part = m.kind === 'system' || m.lane === 'updates' ? 'updates' : 'chat';
  const row = await chatRepository.moveReadBack(user._id, channel._id, m.seq - 1, part);
  return {
    channelId: idOf(channel),
    part,
    lastReadSeq: row?.lastReadSeq ?? 0,
    lastReadUpdatesSeq: row?.lastReadUpdatesSeq ?? row?.lastReadSeq ?? 0,
  };
}

// ── stars ────────────────────────────────────────────────────────────────────
/*
  "Star" a message to come back to it. Private: nobody else learns who starred
  what, and nothing is broadcast. Any message you can read, including order
  updates; not a deleted one (there is nothing to come back to).
*/

export const STARRED_PAGE_MAX = 50;

/** Star (`on`, the default) or un-star a message, for the caller only. Idempotent both ways. */
export async function starMessage(user, messageId, { on = true } = {}) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);
  if (on !== false) {
    if (m.deletedAt) throw fail('This message was deleted', 409);
    await chatRepository.addStar(user._id, m._id, channel._id);
  } else {
    await chatRepository.removeStar(user._id, m._id);
  }
  return { messageId: idOf(m), starred: on !== false };
}

/**
 * My starred messages, newest star first, with the conversation each is in.
 * Stars in a conversation I can no longer read (left the team, group deleted)
 * are skipped, never shown — and so are messages since deleted, except to an
 * admin, who sees deleted messages everywhere.
 *   before=<star id>  the next page
 */
/** Each channel's name as `user` sees it (a DM is named after the other person), resolved in one query. */
async function channelNamer(user, channels) {
  const uid = idOf(user);
  const partnerIds = new Set();
  for (const c of channels) if (c.kind === 'dm') for (const m of c.members || []) if (idOf(m) !== uid) partnerIds.add(idOf(m));
  const partnerById = new Map((await userRepository.findDisplayByIds([...partnerIds])).map((p) => [idOf(p), p]));
  return (c) => {
    if (c.kind !== 'dm') return channelNameFor(c, user);
    if ((c.members || []).length > 2) return groupNameFor(c, uid, partnerById);
    return partnerById.get((c.members || []).map(idOf).find((m) => m !== uid) ?? '')?.name ?? 'Former member';
  };
}

const CHANNEL_NAME_FIELDS = 'kind key name customName audience team teams members removed system archived';

export async function listStarred(user, { before, limit } = {}) {
  const size = Math.min(Math.max(parseInt(limit, 10) || 25, 1), STARRED_PAGE_MAX);
  const cursor = before && mongoose.isValidObjectId(before) ? new mongoose.Types.ObjectId(String(before)) : null;
  const stars = await chatRepository.findStars(user._id, cursor, size);
  if (!stars.length) return { messages: [], nextBefore: null };

  const channelIds = [...new Set(stars.map((s) => idOf(s.channel)))];
  const channels = (await chatRepository.findChannels({ _id: { $in: channelIds } }, CHANNEL_NAME_FIELDS))
    .filter((c) => canAccess(user, c));
  const channelById = new Map(channels.map((c) => [idOf(c), c]));
  const nameOf = await channelNamer(user, channels);

  const readable = stars.filter((s) => channelById.has(idOf(s.channel)));
  const docs = await chatRepository.findMessagesByIds(readable.map((s) => s.message));
  const docById = new Map(docs.map((d) => [idOf(d), d]));

  const messages = readable
    .map((s) => docById.get(idOf(s.message)))
    .filter((d) => d && !isHiddenFrom(d, user) && (!d.deletedAt || isAdmin(user)))
    .map((d) => {
      const c = channelById.get(idOf(d.channel));
      return {
        ...shapeMessage(d, null, user),
        starred: true,
        channel: idOf(c),
        channelName: nameOf(c),
        channelKind: c.kind,
      };
    });
  return {
    messages,
    // The cursor follows the stars read, not the ones shown, so skipped stars never stall paging.
    nextBefore: stars.length === size ? idOf(stars[stars.length - 1]._id) : null,
  };
}

// ── mentions ─────────────────────────────────────────────────────────────────

export const MENTIONS_PAGE_MAX = 50;

/**
 * The "Mentions" view: every message that addresses me — by name, my team, or
 * @all — in the conversations I can read TODAY, newest first, cursor-paginated
 * by message id. "Today" matters: someone who moved from Sales to Accounts
 * stops seeing #sales mentions the moment they move, because the channel list
 * comes from the same rule as everything else (accessFilter), not from the
 * message. Deleted messages are left out for everyone; my own messages too.
 */
export async function listMentions(user, { before, limit } = {}) {
  const size = Math.min(Math.max(parseInt(limit, 10) || 25, 1), MENTIONS_PAGE_MAX);
  const cursor = before && mongoose.isValidObjectId(before) ? new mongoose.Types.ObjectId(String(before)) : null;
  const channels = await chatRepository.findChannels(accessFilter(user), CHANNEL_NAME_FIELDS);
  if (!channels.length) return { messages: [], nextBefore: null };
  const channelById = new Map(channels.map((c) => [idOf(c), c]));

  const docs = await chatRepository.findMentions(user._id, teamOf(user), channels.map((c) => c._id), cursor, size);
  const used = [...new Set(docs.map((d) => idOf(d.channel)))].map((id) => channelById.get(id));
  const nameOf = await channelNamer(user, used);
  return {
    messages: docs.map((d) => {
      const c = channelById.get(idOf(d.channel));
      return { ...shapeMessage(d, null, user), channel: idOf(c), channelName: nameOf(c), channelKind: c.kind };
    }),
    nextBefore: docs.length === size ? idOf(docs[docs.length - 1]._id) : null,
  };
}

// ── threads I'm in ───────────────────────────────────────────────────────────

export const THREADS_PAGE_MAX = 50;

/** The Threads list cursor: "<lastActivityAt ms>_<follow id>". Null when absent or malformed. */
function parseThreadCursor(before) {
  const m = /^(\d{1,15})_([a-f0-9]{24})$/.exec(String(before ?? ''));
  return m ? { at: new Date(Number(m[1])), id: new mongoose.Types.ObjectId(m[2]) } : null;
}

/**
 * The "Threads" list: threads I started or replied to, newest activity first,
 * each with how many replies I have not seen. Only conversations I can read
 * today — leaving a group or a team hides its threads, though the rows stay
 * (they come back if I do). The cursor follows the rows read, not the ones
 * shown, so hidden rows never stall paging.
 */
export async function listThreads(user, { before, limit } = {}) {
  const size = Math.min(Math.max(parseInt(limit, 10) || 25, 1), THREADS_PAGE_MAX);
  const rows = await chatRepository.findThreadFollows(user._id, parseThreadCursor(before), size);
  if (!rows.length) return { threads: [], nextBefore: null };

  const channelIds = [...new Set(rows.map((r) => idOf(r.channel)))];
  const channels = (await chatRepository.findChannels({ _id: { $in: channelIds } }, CHANNEL_NAME_FIELDS))
    .filter((c) => canAccess(user, c));
  const channelById = new Map(channels.map((c) => [idOf(c), c]));
  const readable = rows.filter((r) => channelById.has(idOf(r.channel)));

  const [roots, unreadRows, nameOf] = await Promise.all([
    chatRepository.findMessagesByIds(readable.map((r) => r.root)),
    chatRepository.countUnreadReplies(readable, user._id),
    channelNamer(user, channels),
  ]);
  const rootById = new Map(roots.map((m) => [idOf(m), m]));
  const unreadBy = new Map(unreadRows.map((u) => [idOf(u._id), u.n]));

  const last = rows[rows.length - 1];
  return {
    threads: readable
      .filter((r) => rootById.has(idOf(r.root)) && !isHiddenFrom(rootById.get(idOf(r.root)), user))
      .map((r) => {
        const c = channelById.get(idOf(r.channel));
        return {
          root: shapeMessage(rootById.get(idOf(r.root)), null, user),
          channel: idOf(c),
          channelName: nameOf(c),
          channelKind: c.kind,
          lastActivityAt: r.lastActivityAt,
          unread: unreadBy.get(idOf(r.root)) ?? 0,
        };
      }),
    nextBefore: rows.length === size ? `${new Date(last.lastActivityAt).getTime()}_${idOf(last._id)}` : null,
  };
}

// ── typing ───────────────────────────────────────────────────────────────────

/**
 * "I am typing" in a conversation (or one of its threads). Goes only to the
 * people who can read the conversation (the stream routes on audienceOf),
 * throttled per person, never stored in MongoDB. The thread id is checked only
 * for shape: it is echoed to the same readers, so a made-up one tells nobody
 * anything — and checking it would cost a read per keystroke burst.
 * @returns {Promise<{ sent: boolean }>} sent=false: throttled, nothing went out.
 */
export async function announceTyping(user, channelId, { threadRoot } = {}) {
  const channel = await loadAccessible(user, channelId);
  const root = threadRoot && mongoose.isValidObjectId(threadRoot) ? String(threadRoot) : null;
  if (!(await claimTyping(idOf(channel), idOf(user), root))) return { sent: false };
  await publishChatEvent({
    type: 'typing',
    channelId: idOf(channel),
    threadRoot: root,
    userId: idOf(user),
    name: user.name || '',
    route: audienceOf(channel),
  });
  return { sent: true };
}

// ── forward ──────────────────────────────────────────────────────────────────

/**
 * Forward a message into another conversation (or the same one). Both must be
 * conversations the caller can read — forwarding can only move words to people
 * the caller could already talk to. The copy is the caller's own message,
 * marked "Forwarded · originally from <name>": text, files (copied, see
 * copyChatAttachments) and order links travel; mentions and quotes do not —
 * a forward must not ping people the original pinged.
 *
 * Idempotent on (target, caller, clientId) like any send.
 */
export async function forwardMessage(user, messageId, { channelId, clientId } = {}) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const source = await chatRepository.findMessageWithSender(messageId);
  if (!source) throw fail('Message not found', 404);
  await loadAccessible(user, source.channel);
  if (source.deletedAt) throw fail('This message was deleted', 409);
  const target = await loadAccessible(user, channelId);
  assertMayPost(user, target);

  if (clientId) {
    const existing = await chatRepository.findByClientId(target._id, user._id, clientId);
    if (existing) return { message: shapeMessage(existing), duplicate: true };
  }

  const attachments = await copyChatAttachments(source.attachments, { channelId: idOf(target) });
  const by = source.kind === 'system' ? 'Autobacs updates' : source.sender?.name || 'Former member';
  return insertMessage(target, {
    kind: 'user',
    sender: user,
    text: source.text || '',
    clientId,
    attachments,
    refs: (source.refs || []).map((r) => ({ type: r.type, code: r.code, target: r.target })),
    forwardedFrom: { message: source._id, by, at: source.createdAt },
    // A forwarded poll is a new poll: same question and options, nobody's votes.
    ...(source.poll ? { poll: freshPoll(source.poll) } : {}),
  });
}

// ── polls ────────────────────────────────────────────────────────────────────
/*
  WhatsApp-style polls. A poll is a normal message (kind 'user') that carries
  `poll`; it goes out through insertMessage like any send — same seq, same
  live event, same pop-up and clientId idempotency. Votes never pop up.

  A vote says what the caller's choice should BE (`optionIds`, empty = take
  my vote back), not "toggle", so a double tap or a retry lands in the same
  state. One write replaces the caller's whole choice (chatRepository.setPollVote).
*/

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 12;
export const POLL_QUESTION_MAX = 300;
export const POLL_OPTION_MAX = 100;

const pollOptionId = (i) => `o${i + 1}`;
const freshPoll = (p) => ({
  question: p.question,
  multiple: !!p.multiple,
  options: p.options.map((o, i) => ({ id: pollOptionId(i), text: o.text, votes: [] })),
});

/** Validate and clean what a person typed into the poll form. Throws a 400 with a plain reason. */
export function cleanPoll({ question, options, multiple } = {}) {
  const q = cleanText(question).replace(/\s+/g, ' ');
  if (!q) throw fail('Type a question for the poll', 400);
  if (q.length > POLL_QUESTION_MAX) throw fail(`A poll question can be up to ${POLL_QUESTION_MAX} characters`, 400);
  const list = (Array.isArray(options) ? options : [])
    .map((o) => cleanText(typeof o === 'string' ? o : o?.text).replace(/\s+/g, ' '))
    .filter(Boolean);
  if (list.length < POLL_MIN_OPTIONS) throw fail(`A poll needs at least ${POLL_MIN_OPTIONS} options`, 400);
  if (list.length > POLL_MAX_OPTIONS) throw fail(`A poll can have up to ${POLL_MAX_OPTIONS} options`, 400);
  if (list.some((o) => o.length > POLL_OPTION_MAX)) throw fail(`Each option can be up to ${POLL_OPTION_MAX} characters`, 400);
  const seen = new Set();
  for (const o of list) {
    const k = o.toLowerCase();
    if (seen.has(k)) throw fail(`"${o}" is in the poll twice`, 400);
    seen.add(k);
  }
  return {
    question: q,
    multiple: multiple === true || multiple === 'true',
    options: list.map((text, i) => ({ id: pollOptionId(i), text, votes: [] })),
  };
}

/** Send a poll into a conversation the caller can read. Idempotent on clientId like a message. */
export async function createPoll(user, channelId, { question, options, multiple, clientId } = {}) {
  const channel = await loadAccessible(user, channelId);
  assertMayPost(user, channel);
  const poll = cleanPoll({ question, options, multiple });
  if (clientId) {
    const existing = await chatRepository.findByClientId(channel._id, user._id, clientId);
    if (existing) return { message: shapeMessage(existing), duplicate: true };
  }
  return insertMessage(channel, { kind: 'user', sender: user, text: poll.question, clientId, poll });
}

/** Set the caller's vote on a poll. `optionIds: []` takes it back. Returns the new tally. */
export async function votePoll(user, messageId, { optionIds } = {}) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  // 404 before anything else: nobody learns a poll exists in a conversation they cannot read.
  const channel = await loadAccessible(user, m.channel);
  if (!m.poll) throw fail('This message is not a poll', 400);
  if (m.deletedAt) throw fail('This poll was deleted', 409);

  const chosen = [...new Set((Array.isArray(optionIds) ? optionIds : []).map(String))];
  const valid = new Set(m.poll.options.map((o) => o.id));
  if (chosen.some((id) => !valid.has(id))) throw fail('That option is not in this poll', 400);
  if (!m.poll.multiple && chosen.length > 1) throw fail('This poll allows one answer', 400);

  const updated = await chatRepository.setPollVote(m._id, user._id, chosen);
  if (!updated) throw fail('This poll was deleted', 409); // deleted between the read and the write

  const poll = shapePoll(updated.poll);
  // Only tell the room when something changed — a retried tap is silent.
  if (JSON.stringify(poll) !== JSON.stringify(shapePoll(m.poll))) {
    await publishChatEvent({
      type: 'message_poll',
      channelId: idOf(channel),
      route: audienceOf(channel),
      messageId: idOf(m),
      threadRoot: m.threadRoot ? idOf(m.threadRoot) : null,
      poll,
    });
  }
  return { messageId: idOf(m), poll };
}

// ── pins ─────────────────────────────────────────────────────────────────────
/*
  Pin a message to the top of its conversation, as in Google Chat: anyone who
  can read the conversation can pin or unpin, and everyone in it sees the
  change live. A deleted message cannot be pinned and drops off the list.
  Pinning twice keeps the first pin; unpinning twice is a no-op.
*/

export const MAX_PINS_PER_CHANNEL = 20;

/** Pin (`on`, the default) or unpin a message. */
export async function pinMessage(user, messageId, { on = true } = {}) {
  if (!mongoose.isValidObjectId(messageId)) throw fail('Message not found', 404);
  const m = await chatRepository.findMessageById(messageId);
  if (!m) throw fail('Message not found', 404);
  const channel = await loadAccessible(user, m.channel);

  let changed = null;
  if (on !== false) {
    if (m.deletedAt) throw fail('This message was deleted', 409);
    if (!m.pinnedAt) {
      if ((await chatRepository.countPins(channel._id)) >= MAX_PINS_PER_CHANNEL) {
        throw fail(`A conversation can have up to ${MAX_PINS_PER_CHANNEL} pinned messages — unpin one first`, 400);
      }
      changed = await chatRepository.pin(m._id, { by: user._id, byName: user.name || '' });
    }
  } else if (m.pinnedAt) {
    changed = await chatRepository.unpin(m._id);
  }

  const now = changed ?? (await chatRepository.findMessageById(m._id));
  const pinned = now?.pinnedAt && !now.deletedAt ? { by: now.pinnedByName || '', at: now.pinnedAt } : null;
  if (changed) {
    await publishChatEvent({
      type: 'message_pinned',
      channelId: idOf(channel),
      route: audienceOf(channel),
      messageId: idOf(m),
      threadRoot: m.threadRoot ? idOf(m.threadRoot) : null,
      pinned,
    });
  }
  return { messageId: idOf(m), pinned };
}

/** The conversation's pinned messages, newest pin first (bounded). */
export async function listPins(user, channelId) {
  const channel = await loadAccessible(user, channelId);
  const docs = await chatRepository.findPins(channel._id, MAX_PINS_PER_CHANNEL, user._id);
  return { messages: await withStars(user, docs.map((d) => shapeMessage(d, null, user))) };
}

// ── presence and status ──────────────────────────────────────────────────────
/*
  "Online" here means "has team chat open" (the live stream heartbeat in
  chatPresence) — exactly what the green dot claims, no more: it does not know
  whether someone is at their desk with the chat closed.

  A status is a short line ("On leave till Friday") anyone can set for
  themselves, optionally until a time; it is everybody's to read.
*/

export const STATUS_MAX_LENGTH = 80;
const MAX_STATUS_DAYS = 366;

/** Who of the people who can chat has team chat open right now, and when the others last did. */
export async function listOnline() {
  const ids = (await userRepository.findChatUsers()).map(idOf);
  const [online, seen] = await Promise.all([onlineAmong(ids), lastSeenAmong(ids)]);
  return {
    online: [...online],
    lastSeen: Object.fromEntries([...seen].filter(([id]) => !online.has(id)).map(([id, ms]) => [id, new Date(ms).toISOString()])),
  };
}

/** Set my status; `until` (optional) must be in the future and within a year. */
export async function setMyStatus(user, { text, until } = {}) {
  const clean = cleanText(text).replace(/\s+/g, ' ');
  if (!clean) throw fail('Write a status, or clear it', 400);
  if (clean.length > STATUS_MAX_LENGTH) throw fail(`A status can be up to ${STATUS_MAX_LENGTH} characters`, 400);
  let end = null;
  if (until != null && until !== '') {
    end = new Date(until);
    const now = Date.now();
    if (Number.isNaN(end.getTime()) || end.getTime() <= now) throw fail('"Clear after" must be in the future', 400);
    if (end.getTime() > now + MAX_STATUS_DAYS * 86_400_000) throw fail('"Clear after" can be at most a year away', 400);
  }
  const row = await chatRepository.setStatus(user._id, { text: clean, until: end });
  await announceStatus(user);
  return { status: { text: row.text, until: row.until ?? null } };
}

export async function clearMyStatus(user) {
  await chatRepository.clearStatus(user._id);
  await announceStatus(user);
  return { status: null };
}

/** Everyone who can chat refreshes the person's status (route: #company's audience). */
function announceStatus(user) {
  return publishChatEvent({
    type: 'status',
    userId: idOf(user),
    route: { kind: 'space', audience: 'all', team: null, teams: [], members: [], archived: false },
  });
}

// ── calls (Google Meet) ──────────────────────────────────────────────────────
/*
  Calls happen in Google Meet (the company keeps Google Workspace); chat only
  carries the link. A conversation can keep a standing Meet link so "📞 Call"
  is one tap: in a space, admins and team heads set it; in a direct message or
  group conversation, anyone in it can. Only a real meet.google.com meeting
  link is accepted, so the button can never send people somewhere else.
*/

export const MEET_URL = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:\?[\w=&%.-]*)?$/;

export const maySetMeet = (user, channel) =>
  canAccess(user, channel) && (channel.kind === 'dm' || isAdmin(user) || user?.staff?.isHead === true);

/** Save (or with null, remove) the conversation's Google Meet link. */
export async function setMeetLink(user, channelId, url) {
  const channel = await loadAccessible(user, channelId);
  if (!maySetMeet(user, channel)) throw fail('Only admins and team heads can set the call link for a space', 403);
  const clean = url == null || url === '' ? null : String(url).trim();
  if (clean && !MEET_URL.test(clean)) throw fail('Paste a Google Meet link, like https://meet.google.com/abc-defg-hij', 400);
  await chatRepository.setMeetUrl(channel._id, clean);
  await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(channel) });
  return { channelId: idOf(channel), meetUrl: clean };
}
