import { resolvedView } from '../leadResolution.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import { toE164India, normalizePhone } from '../../utils/identity.js';
import { OPEN_LEAD_STATUSES, isWhatsAppOnlyLead, RESOLVE_REASONS } from '../../config/leadConstants.js';
import { assistantConfig, HANDOFF_LABELS } from '../../config/whatsappAssistant.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';
import { isOptedOut } from '../whatsapp/optOutService.js';
import { customerLanguage } from './translateService.js';
import { languageName } from '../../config/whatsappTranslate.js';
import { aiReplyDue, pauseEndsAt } from './handoverTiming.js';
import { noReplyNeeded } from './noReplyNeeded.js';
import { cutText } from '../../utils/cutText.js';
import { shownState } from './unconfirmedSend.js';
import { awayOf, catchUpView } from './catchUpService.js';

/**
 * The staff view of customer WhatsApp chats (the panel's "WhatsApp chats" page):
 * the list, one conversation, and Pause / Resume for the assistant.
 *
 * Who: the admin and the GTM (sales) team — the people who already hold customers'
 * numbers on the leads sheet. Everyone else gets a 403 from the route.
 *
 * Salespeople read AND answer here (services/rexa/staffReplyService.js), so they do
 * not switch to the Waplify app — which stays only for WhatsApp calls. The page shows
 * what the customer wrote, what the assistant or a person sent (or only drafted), and
 * why a chat was handed over.
 */

const PAGE = 30;
const MAX_PAGE = 50;
const SHOWN_MESSAGES = 80;

export const canSeeChats = (user) => user?.role === 'admin'
  || (user?.role === 'staff' && user.staff?.active === true && user.staff.team === STAFF_TEAMS.SALES);

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/**
 * Who may reply on this chat: its owner, the GTM head and the admin. An unowned chat
 * is open to anyone in GTM (replying makes it theirs — chatOwnerService.claimIfUnowned).
 */
export const canReplyToChat = (user, conv) => {
  if (!canSeeChats(user)) return false;
  if (user.role === 'admin' || gtmRoleOf(user) === 'head') return true;
  // Unowned = free for any GTM member — unless Waplify has it with an agent who has no
  // panel login (then only the head / admin, so a reply cannot take it from them).
  if (!conv?.owner) return !conv?.waplifyOwnerId;
  return idOf(conv.owner) === idOf(user._id);
};
const canMove = (user) => user?.role === 'admin' || gtmRoleOf(user) === 'head';
export const ownerOf = (c) => {
  if (c.owner) return { id: idOf(c.owner), name: c.ownerName || '' };
  // Assigned in Waplify to someone with no panel login: show who, so nobody grabs it.
  if (c.waplifyOwnerId) return { id: '', name: `${c.waplifyOwnerName || 'A Waplify agent'} (Waplify only)` };
  return null;
};

/** Meta's customer-service window: free text only within 24 h of the customer's last message. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export function windowOpen(conv, now = new Date()) {
  const last = conv?.lastInboundAt ? new Date(conv.lastInboundAt).getTime() : NaN;
  return Number.isFinite(last) && now.getTime() - last < WINDOW_MS;
}

/** When the window closes (ISO), or null when it is already closed. */
export function windowClosesAt(conv, now = new Date()) {
  if (!windowOpen(conv, now)) return null;
  return new Date(new Date(conv.lastInboundAt).getTime() + WINDOW_MS).toISOString();
}

/** The sales lead for this number, as the chat shows it (or null). */
export async function leadForPhone(phone) {
  const lead = await leadRepository.findForPhone(normalizePhone(phone), OPEN_LEAD_STATUSES);
  if (!lead) return null;
  return {
    id: String(lead._id),
    name: lead.name || '',
    status: lead.status,
    // Only WhatsApp signals → it is on the WhatsApp leads sheet, not Website leads.
    channel: isWhatsAppOnlyLead(lead) ? 'whatsapp' : 'website',
    owner: lead.assignedRep ? { repId: String(lead.assignedRep._id), name: lead.assignedRep.name || '', userId: lead.assignedRep.user ? String(lead.assignedRep.user) : null } : null,
  };
}

/**
 * The WhatsApp chat for a lead's phone, as the lead page shows it (or null): enough
 * to say "they wrote to us on WhatsApp" and open the chat.
 */
export async function chatForLeadPhone(rawPhone) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.summaryOf(phone);
  if (!c) return null;
  const last = c.messages?.[c.messages.length - 1] || null;
  return {
    phone,
    lastMessageAt: c.lastMessageAt,
    lastInboundAt: c.lastInboundAt || null,
    needsHuman: !!c.needsHuman,
    preview: last ? { dir: last.dir, text: cutText(last.text, 140), type: last.type } : null,
  };
}

export const pageSize = (limit) => Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);
export const encodeCursor = (row) => Buffer.from(`${new Date(row.lastMessageAt).getTime()}|${row._id}`).toString('base64url');
export function decodeCursor(raw, isChatId = toE164India) {
  if (!raw) return null;
  try {
    const [ms, id] = Buffer.from(String(raw), 'base64url').toString('utf8').split('|');
    const at = new Date(Number(ms));
    return Number.isNaN(at.getTime()) || !isChatId(id) ? null : { at, id };
  } catch {
    return null;
  }
}

export const handoffOf = (c) => (c.handoff?.reason
  ? {
    reason: c.handoff.reason,
    label: HANDOFF_LABELS[c.handoff.reason] || c.handoff.reason,
    summary: c.handoff.summary || '',
    at: c.handoff.at || null,
    leadId: c.handoff.lead ? String(c.handoff.lead) : null,
  }
  : null);

export const messageOf = (m, now = new Date()) => ({
  id: String(m._id),
  dir: m.dir,
  by: m.by,
  text: m.text,
  type: m.type,
  // A timed-out panel reply reads "Sending…, checking", then "Not sent" (unconfirmedSend.js).
  ...shownState(m, now),
  tools: m.tools || [],
  staffName: m.staffName || null,
  template: m.template || null,
  // Only THAT there is a photo/file and its type: the bytes come from …/media.
  media: m.media && (m.media.publicId || m.media.url) ? { mime: m.media.mime || null } : null,
  translation: m.translation?.text ? { text: m.translation.text, lang: m.translation.lang, language: languageName(m.translation.lang) } : null,
  at: m.at,
});

/** The one-line preview of a chat's newest message. */
export const previewOf = (c) => {
  const last = c.messages?.[c.messages.length - 1] || null;
  return last ? { dir: last.dir, state: shownState(last).state, text: cutText(last.text, 140), type: last.type } : null;
};

const rowOf = (c) => ({
  phone: c._id,
  name: c.contactName || '',
  paused: !!c.paused,
  needsHuman: !!c.needsHuman,
  handoff: handoffOf(c),
  hidden: !!c.hiddenAt,
  resolved: chatResolved(c),
  lastMessageAt: c.lastMessageAt,
  lastInboundAt: c.lastInboundAt,
  owner: ownerOf(c),
  preview: previewOf(c),
});

/** Is the assistant on, and how many chats wait for a person. */
export async function summary() {
  const config = assistantConfig(toE164India);
  return {
    mode: config.mode,
    // first_reply: Sprocket sends ONE welcome per new chat; every_message: Rexa answers each message.
    style: config.style,
    // salesman: how long a team reply keeps the AI quiet on that chat.
    humanActiveMinutes: Math.round(config.humanActiveMs / 60_000),
    // salesman: the waits the panel explains ("waits 3 minutes … 10 if you were on it").
    salesWaitMinutes: Math.round(config.salesWaitMs / 60_000),
    humanGraceMinutes: Math.round(config.humanGraceMs / 60_000),
    pauseResumeHours: Math.round(config.pauseResumeMs / 3_600_000),
    assistantName: config.assistantName,
    needsHuman: await conversations.countNeedsHuman(),
  };
}

/**
 * The search box: a full 10-digit number (with or without +91 / 0) is an exact lookup;
 * anything else matches part of the name or number. null when empty.
 */
export function searchOf(q) {
  const text = typeof q === 'string' ? q.trim().slice(0, 50) : '';
  if (!text) return null;
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 10 && /^[\d\s+()-]+$/.test(text)) {
    const phone = toE164India(digits);
    if (phone) return { phone };
  }
  return { text };
}

/** One page of chats, newest first. filter: needs_human | mine (needs `user`). */
export async function listChats({ filter, mine = false, cursor, limit, user = null, q = '' } = {}) {
  const size = pageSize(limit);
  const rows = await conversations.list({
    search: searchOf(q),
    needsHuman: filter === 'needs_human',
    hidden: filter === 'hidden',
    resolved: filter === 'resolved',
    owner: (mine || filter === 'mine') && user?._id ? user._id : null,
    cursor: decodeCursor(cursor),
    limit: size,
  });
  const page = rows.slice(0, size);
  return {
    chats: page.map(rowOf),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
  };
}

/**
 * One conversation (its latest messages), or null. With `user`, also what that person
 * may do on it: reply, and whether only a template is allowed (24-hour window closed).
 */
export async function getChat(rawPhone, { user = null, now = new Date() } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.get(phone);
  if (!c) return null;
  return {
    phone: c._id,
    name: c.contactName || '',
    paused: !!c.paused,
    needsHuman: !!c.needsHuman,
    handoff: handoffOf(c),
    lastMessageAt: c.lastMessageAt,
    lastInboundAt: c.lastInboundAt || null,
    lead: await leadForPhone(phone),
    owner: ownerOf(c),
    // Sprocket's one welcome reply: scheduled (with when), sent, skipped (and why)…
    firstReply: c.firstReply?.state
      ? { state: c.firstReply.state, dueAt: c.firstReply.dueAt || null, at: c.firstReply.at || null, note: c.firstReply.note || null }
      : null,
    // What the AI did while the team was away, and the kept catch-up of the chat.
    away: awayOf(c, handoffOf(c)),
    catchUp: catchUpView(c),
    // "AI will reply in 2:41 unless you answer" / "Back to the AI at 4:30 pm".
    ai: aiTimingOf(c, now),
    canMove: !!user && canMove(user),
    // "Hide chat": off the list until the customer writes again (admin / GTM head).
    hidden: c.hiddenAt ? { at: c.hiddenAt, byName: c.hiddenByName || '' } : null,
    canHide: canHideChats(user),
    ...resolutionOf(c, user),
    reply: {
      allowed: !!user && canReplyToChat(user, c),
      windowOpen: windowOpen(c, now),
      windowClosesAt: windowClosesAt(c, now),
      optedOut: await isOptedOut(phone),
    },
    // Which language they write in — the reply box offers "Translate to <it>".
    customerLanguage: customerLanguage(c.messages || []),
    messages: (c.messages || []).slice(-SHOWN_MESSAGES).map((m) => messageOf(m, now)),
  };
}

/**
 * The AI salesman's timing on one chat, for the panel: when it will answer unless a
 * person does first, and when a person's pause hands the chat back. Same pure rules as
 * the reply job (handoverTiming.js), so the countdown never lies. null when no AI runs.
 */
export function aiTimingOf(c, now = new Date(), config = assistantConfig(toE164India)) {
  if (config.mode === 'off' || config.style !== 'salesman') return null;
  const ends = pauseEndsAt(c, config);
  if (c.paused) return { replyAt: null, why: null, pauseEndsAt: ends ? new Date(ends) : null };
  const pending = (c.messages || []).filter((m) => m.dir === 'in' && m.state === 'pending' && !String(m.type || '').startsWith('call_permission'));
  // An "ok" that needs no answer: no countdown to a reply that will not come.
  if (noReplyNeeded((c.messages || []).filter((m) => !(m.dir === 'in' && m.state === 'pending')), pending)) return { replyAt: null, why: null, pauseEndsAt: null };
  const due = aiReplyDue(c, pending, config, now);
  return { replyAt: due ? new Date(due.due) : null, why: due?.why || null, pauseEndsAt: null };
}

/** May this person reply on the chat? null when there is no such chat. */
export async function mayReply(rawPhone, user) {
  const phone = toE164India(rawPhone);
  const c = phone ? await conversations.summaryOf(phone) : null;
  return c ? canReplyToChat(user, c) : null;
}

/** Admin and the GTM head may hide a chat from the list (and bring it back). */
export const canHideChats = (user) => user?.role === 'admin' || gtmRoleOf(user) === 'head';

/** The chat's own person, the GTM head or the admin; a chat nobody has: the head or admin. */
export const canResolveChat = (user, c) => canHideChats(user)
  || (canSeeChats(user) && !!c?.owner && idOf(c.owner) === idOf(user._id));

/** Who closed the chat, when and why; null while it is open. */
export function chatResolved(c) {
  return c.resolution?.at ? resolvedView(c.resolution) : null;
}

/** What an open chat shows about being resolved: now, before, and whether this person may. */
export const resolutionOf = (c, user) => ({
  resolved: chatResolved(c),
  canResolve: canResolveChat(user, c),
  resolutionLog: (c.resolutionLog || []).slice().reverse().map((e) => ({
    type: e.type, at: e.at, by: e.byName || null, label: RESOLVE_REASONS[e.reason] || null, note: e.note || '',
  })),
});

/** Hide (or unhide) a chat on the list. null when there is no such chat. */
export async function setChatHidden(rawPhone, hidden, user) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.setHidden(phone, !!hidden, user?.name || 'staff');
  return c ? getChat(phone, { user }) : null;
}

/** A person takes the chat: the assistant stays quiet on it. */
export async function pauseChat(rawPhone, user) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.pause(phone, { reason: 'staff', summary: `Paused by ${user?.name || 'staff'}`, by: user?._id || null });
  return c ? getChat(phone, { user }) : null;
}

/** Give the chat back to the assistant and clear "needs a person". */
export async function resumeChat(rawPhone, user) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.resume(phone, user?._id || null);
  return c ? getChat(phone, { user }) : null;
}

export default {
  canSeeChats, canReplyToChat, canHideChats, setChatHidden, leadForPhone, chatForLeadPhone, windowOpen, windowClosesAt, summary, listChats, getChat, pauseChat, resumeChat, mayReply,
};
