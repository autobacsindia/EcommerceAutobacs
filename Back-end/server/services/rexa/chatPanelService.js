import conversations from '../../repositories/whatsappConversationRepository.js';
import { toE164India } from '../../utils/identity.js';
import { assistantConfig, HANDOFF_LABELS } from '../../config/whatsappAssistant.js';
import { STAFF_TEAMS } from '../../config/staff.js';

/**
 * The staff view of customer WhatsApp chats (the panel's "WhatsApp chats" page):
 * the list, one conversation, and Pause / Resume for the assistant.
 *
 * Who: the admin and the GTM (sales) team — the people who already hold customers'
 * numbers on the leads sheet. Everyone else gets a 403 from the route.
 *
 * Staff do not reply from here: they answer in the Waplify inbox as they do today.
 * This page shows what the customer wrote, what the assistant sent or only drafted,
 * and why a chat was handed over.
 */

const PAGE = 30;
const MAX_PAGE = 50;
const SHOWN_MESSAGES = 80;

export const canSeeChats = (user) => user?.role === 'admin'
  || (user?.role === 'staff' && user.staff?.active === true && user.staff.team === STAFF_TEAMS.SALES);

const encodeCursor = (row) => Buffer.from(`${new Date(row.lastMessageAt).getTime()}|${row._id}`).toString('base64url');
function decodeCursor(raw) {
  if (!raw) return null;
  try {
    const [ms, id] = Buffer.from(String(raw), 'base64url').toString('utf8').split('|');
    const at = new Date(Number(ms));
    return Number.isNaN(at.getTime()) || !toE164India(id) ? null : { at, id };
  } catch {
    return null;
  }
}

const handoffOf = (c) => (c.handoff?.reason
  ? {
    reason: c.handoff.reason,
    label: HANDOFF_LABELS[c.handoff.reason] || c.handoff.reason,
    summary: c.handoff.summary || '',
    at: c.handoff.at || null,
    leadId: c.handoff.lead ? String(c.handoff.lead) : null,
  }
  : null);

const messageOf = (m) => ({
  id: String(m._id),
  dir: m.dir,
  by: m.by,
  text: m.text,
  type: m.type,
  state: m.state,
  note: m.note || null,
  tools: m.tools || [],
  at: m.at,
});

const rowOf = (c) => {
  const last = c.messages?.[c.messages.length - 1] || null;
  return {
    phone: c._id,
    name: c.contactName || '',
    paused: !!c.paused,
    needsHuman: !!c.needsHuman,
    handoff: handoffOf(c),
    lastMessageAt: c.lastMessageAt,
    lastInboundAt: c.lastInboundAt,
    preview: last ? { dir: last.dir, state: last.state, text: String(last.text || '').slice(0, 140), type: last.type } : null,
  };
};

/** Is the assistant on, and how many chats wait for a person. */
export async function summary() {
  const config = assistantConfig(toE164India);
  return {
    mode: config.mode,
    assistantName: config.assistantName,
    needsHuman: await conversations.countNeedsHuman(),
  };
}

/** One page of chats, newest first. */
export async function listChats({ filter, cursor, limit } = {}) {
  const size = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);
  const rows = await conversations.list({
    needsHuman: filter === 'needs_human',
    cursor: decodeCursor(cursor),
    limit: size,
  });
  const page = rows.slice(0, size);
  return {
    chats: page.map(rowOf),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
  };
}

/** One conversation (its latest messages), or null. */
export async function getChat(rawPhone) {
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
    messages: (c.messages || []).slice(-SHOWN_MESSAGES).map(messageOf),
  };
}

/** A person takes the chat: the assistant stays quiet on it. */
export async function pauseChat(rawPhone, user) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.pause(phone, { reason: 'staff', summary: `Paused by ${user?.name || 'staff'}`, by: user?._id || null });
  return c ? getChat(phone) : null;
}

/** Give the chat back to the assistant and clear "needs a person". */
export async function resumeChat(rawPhone, user) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const c = await conversations.resume(phone, user?._id || null);
  return c ? getChat(phone) : null;
}

export default { canSeeChats, summary, listChats, getChat, pauseChat, resumeChat };
