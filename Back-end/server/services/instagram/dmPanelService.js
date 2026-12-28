/**
 * The staff view of Instagram chats (part of the sales inbox): the list, one chat, a
 * salesperson's reply, "I'll handle this" / give back to the AI, owner and hide.
 *
 * Who may see and reply is the WhatsApp rule (services/rexa/chatPanelService.js): the
 * admin and the GTM team; on a chat somebody owns, only its owner, the GTM head and the
 * admin reply. What differs from WhatsApp:
 *   - there is no phone number, so no call link and no lead lookup by number;
 *   - after 24 hours Instagram allows nothing from here (no templates): staff answer in
 *     the Instagram app, and that reply is shown on the chat like any other;
 *   - photos and voice notes are seen in the Instagram app; here only that there is one.
 */
import AppError from '../../utils/AppError.js';
import conversations from '../../repositories/instagramConversationRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import { instagramConfig } from '../../config/instagramAutoDm.js';
import { DM_MAX_PARTS, getInstagramAiMode, instagramAssistantConfig } from '../../config/instagramAssistant.js';
import { OPEN_LEAD_STATUSES } from '../../config/leadConstants.js';
import {
  aiTimingOf, canHideChats, canReplyToChat, chatResolved, resolutionOf, decodeCursor, encodeCursor, handoffOf, messageOf, ownerOf, pageSize, previewOf,
  windowClosesAt, windowOpen,
} from '../rexa/chatPanelService.js';
import { salesTeam } from '../leadAutoAssign/rotation.js';
import { recordPanelReply } from '../gtmMetricsService.js';
import { sendDm, splitForInstagram, InstagramDmError } from './dmChannel.js';

const SHOWN_MESSAGES = 80;
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_TEXT = 2000;
const ID_RE = /^\d{3,32}$/;
const CHAT_RE = /^ig:\d{3,32}$/;

const fail = (message, status) => new AppError(message, status, { expose: true });
const notMine = (conv) => fail(`This chat is ${ownerOf(conv)?.name || 'someone else'}'s. Ask them, or the GTM head to move it to you.`, 403);

/** The panel uses Instagram's own id ("9000001"); the stored chat is "ig:9000001". */
export const chatIdFromParam = (raw) => (ID_RE.test(String(raw ?? '')) ? `ig:${raw}` : null);
const publicId = (id) => String(id).replace(/^ig:/, '');
const nameOf = (c) => c.contactName || (c.username ? `@${c.username}` : 'Instagram customer');
const profileUrl = (c) => (/^[A-Za-z0-9._]{1,60}$/.test(c.username || '') ? `https://www.instagram.com/${c.username}/` : null);

/** Is the AI on, and how long it waits. The badge count comes from the inbox counts. */
export function dmSummary() {
  const config = instagramAssistantConfig();
  const minutes = (ms) => Math.round(ms / 60_000);
  return {
    mode: config.mode,
    style: 'salesman',
    assistantName: config.assistantName,
    humanActiveMinutes: minutes(config.humanActiveMs),
    salesWaitMinutes: minutes(config.salesWaitMs),
    humanGraceMinutes: minutes(config.humanGraceMs),
    pauseResumeHours: Math.round(config.pauseResumeMs / 3_600_000),
  };
}

const rowOf = (c) => ({
  id: publicId(c._id),
  name: nameOf(c),
  username: c.username || null,
  paused: !!c.paused,
  needsHuman: !!c.needsHuman,
  lastMessageAt: c.lastMessageAt,
  owner: ownerOf(c),
  preview: previewOf(c),
  resolved: chatResolved(c),
  // Until when the panel may reply (Instagram's 24 hours); null = that time is over.
  replyUntil: windowClosesAt(c),
});

/** One page of chats, newest first (cursor). filter: mine | hidden | resolved. */
export async function listDms({ filter, mine = false, cursor, limit, user = null, q = '' } = {}) {
  const size = pageSize(limit);
  const text = String(q || '').trim().replace(/^@/, '').slice(0, 50);
  const rows = await conversations.list({
    search: text ? { text } : null,
    needsHuman: false,
    hidden: filter === 'hidden',
    resolved: filter === 'resolved',
    owner: (mine || filter === 'mine') && user?._id ? user._id : null,
    cursor: decodeCursor(cursor, (id) => CHAT_RE.test(id)),
    limit: size,
  });
  const page = rows.slice(0, size);
  return { chats: page.map(rowOf), nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null };
}

/** The chat behind an Instagram lead, for its card: when, waiting or not, and until when we may reply. */
export async function dmForLead(chatId, now = new Date()) {
  const c = await conversations.summaryOf(`ig:${chatId}`);
  if (!c) return null;
  return { id: chatId, needsHuman: !!c.needsHuman, lastMessageAt: c.lastMessageAt, preview: previewOf(c), profileUrl: profileUrl(c), replyUntil: windowClosesAt(c, now) };
}

async function leadOf(id) {
  const lead = await leadRepository.findByIdentityKey(id);
  if (!lead || !OPEN_LEAD_STATUSES.includes(lead.status)) return null;
  return { id: String(lead._id), name: lead.name || '', status: lead.status };
}

/** One chat for `user`, or null. */
export async function getDm(id, { user, now = new Date() }) {
  const c = await conversations.get(id);
  if (!c) return null;
  return {
    ...rowOf(c),
    preview: undefined,
    lastInboundAt: c.lastInboundAt || null,
    profileUrl: profileUrl(c),
    handoff: handoffOf(c),
    lead: await leadOf(id),
    ai: aiTimingOf(c, now, instagramAssistantConfig()),
    canMove: canHideChats(user), // the same people: the admin and the GTM head
    canHide: canHideChats(user),
    ...resolutionOf(c, user),
    hidden: c.hiddenAt ? { at: c.hiddenAt, byName: c.hiddenByName || '' } : null,
    reply: { allowed: canReplyToChat(user, c), windowOpen: windowOpen(c, now), windowClosesAt: windowClosesAt(c, now) },
    messages: (c.messages || []).slice(-SHOWN_MESSAGES).map((m) => messageOf(m, now)),
  };
}

/** The chat, when `user` may act on it. Throws 404 / 403. */
async function actOn(id, user) {
  const conv = id ? await conversations.get(id) : null;
  if (!conv) throw fail('Chat not found', 404);
  if (!canReplyToChat(user, conv)) throw notMine(conv);
  return conv;
}

/** "I'll handle this": the AI stays out until the person is done (or quiet for hours). */
export async function pauseDm(id, user) {
  await actOn(id, user);
  await conversations.pause(id, { reason: 'staff', summary: `Paused by ${user.name || 'staff'}`, by: user._id });
  return getDm(id, { user });
}

export async function resumeDm(id, user) {
  await actOn(id, user);
  await conversations.resume(id, user._id);
  return getDm(id, { user });
}

const headOnly = (user, what) => {
  if (!canHideChats(user)) throw fail(`Only the GTM head or the admin can ${what} a chat`, 403);
};

export async function setDmHidden(id, hidden, user) {
  headOnly(user, 'hide');
  if (!id || !(await conversations.setHidden(id, !!hidden, user.name || 'staff'))) throw fail('Chat not found', 404);
  return getDm(id, { user });
}

/** The GTM head / admin gives the chat to someone in the sales team. */
export async function moveDm(id, user, toUserId) {
  headOnly(user, 'move');
  const to = (await salesTeam()).find((u) => String(u._id) === String(toUserId));
  if (!to) throw fail('Pick someone in the sales team.', 400);
  if (!id || !(await conversations.setOwner(id, to))) throw fail('Chat not found', 404);
  return getDm(id, { user });
}

/**
 * A salesperson's reply. One panel key = one send, however often it is posted. It is
 * really sent in every mode except off: shadow and allowlist hold back only the AI.
 * @returns {Promise<{ outcome: 'sent'|'failed'|'duplicate', reason?: string, checking?: boolean, chat: object }>}
 */
export async function sendDmReply(id, user, { text, clientKey } = {}, { fetchImpl, now = new Date() } = {}) {
  const key = typeof clientKey === 'string' ? clientKey : '';
  if (!KEY_RE.test(key)) throw fail('Missing send key. Reload the page and try again.', 400);
  const body = typeof text === 'string' ? text.trim() : '';
  if (!body) throw fail('Write a message first.', 400);
  if (body.length > MAX_TEXT || splitForInstagram(body, { maxParts: DM_MAX_PARTS + 1 }).length > DM_MAX_PARTS) {
    throw fail('The message is too long for Instagram. Send it in two messages.', 400);
  }
  const conv = await actOn(id, user);
  const duplicate = async () => ({ outcome: 'duplicate', chat: await getDm(id, { user, now }) });
  if (await conversations.findStaffSend(id, key)) return duplicate();
  if (getInstagramAiMode() === 'off') throw fail('Instagram messages are switched off here right now. Reply in the Instagram app.', 503);
  if (!instagramConfig().accessToken) throw fail('Instagram is not connected yet. Reply in the Instagram app.', 503);
  if (!windowOpen(conv, now)) {
    throw fail('It has been more than 24 hours since this customer last wrote, so Instagram does not allow a reply from here. Reply in the Instagram app.', 422);
  }

  const claim = await conversations.claimStaffSend(id, key, { text: body, staff: user._id, staffName: user.name, pause: false }, now);
  if (claim === 'duplicate') return duplicate();
  // Replying on a chat nobody owns makes it yours.
  if (!conv.owner) await conversations.setOwnerIfNone(id, user, now).catch((err) => console.warn(`[InstagramDM] Could not claim a chat: ${err.message}`));

  let sent;
  try {
    sent = await sendDm(id, body, fetchImpl);
  } catch (err) {
    const known = err instanceof InstagramDmError;
    const checking = known && err.kind === 'unconfirmed';
    const note = known ? err.message : 'Not sent because of a problem on our side. Try again.';
    await conversations.settleStaffSend(id, key, { state: 'failed', note }).catch(() => {});
    if (!known) throw err;
    return { outcome: 'failed', reason: note, checking, chat: await getDm(id, { user, now }) };
  }
  // It is with the customer. If this write fails the message stays "Sending…", never "Not sent".
  await conversations.settleStaffSend(id, key, { state: 'sent', waId: sent.messageId, note: sent.note })
    .catch((err) => console.error(`[InstagramDM] A reply WAS sent but could not be recorded: ${err.message}`));
  await recordPanelReply({ user, phone: id, messagesBefore: conv.messages, sentAt: now }); // never throws
  return { outcome: 'sent', chat: await getDm(id, { user, now }).catch(() => null) };
}

export default { dmSummary, listDms, getDm, pauseDm, resumeDm, setDmHidden, moveDm, sendDmReply, chatIdFromParam };
