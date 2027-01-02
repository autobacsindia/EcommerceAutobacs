import { buildTurns } from './chatHistory.js';
import { callCatchUp } from './catchUpClient.js';
import { guardedModelCall, TranslateRefused } from './translateService.js';
import { MAX_ITEMS, MAX_ITEM_CHARS } from '../../config/chatCatchUp.js';

/**
 * What a salesperson needs when they come back to a chat the AI has been answering
 * (owner 2027-01-02), for WhatsApp and Instagram alike:
 *
 *   awayOf    no AI, always shown: how many replies the AI sent since the team last wrote,
 *             and what it asked the team to do that nobody has answered yet.
 *   catchUp   on a button: the car, what they want, what was discussed, promised and is
 *             pending. Kept on the chat until the next message. Sends NOTHING to anyone.
 */

const isStaff = (m) => m.dir === 'out' && m.by === 'staff' && (m.state === 'sent' || m.state === 'sending');
const isAiReply = (m) => m.dir === 'out' && m.by === 'assistant' && m.state === 'sent';
const ms = (d) => (d ? new Date(d).getTime() : 0);

/**
 * @param {object} c - the stored chat
 * @param {object|null} handoff - chatPanelService.handoffOf(c)
 * @returns {{ aiReplies: number, lastStaff: { name: string, at: Date } | null, asked: object | null }}
 */
export function awayOf(c, handoff) {
  const messages = c.messages || [];
  let at = messages.length - 1;
  while (at >= 0 && !isStaff(messages[at])) at -= 1;
  const staff = at >= 0 ? messages[at] : null;
  // 'staff' is a person pausing the AI, not the AI asking for something.
  const open = handoff && handoff.reason !== 'staff' && c.needsHuman && !(staff && ms(staff.at) > ms(handoff.at));
  return {
    aiReplies: messages.slice(at + 1).filter(isAiReply).length,
    lastStaff: staff ? { name: staff.staffName || '', at: staff.at } : null,
    asked: open ? { label: handoff.label, summary: handoff.summary, at: handoff.at } : null,
  };
}

const lastIdOf = (c) => {
  const last = c.messages?.[c.messages.length - 1];
  return last ? String(last._id) : null;
};

/** The kept summary for the panel, or null. `current: false` = messages came in after it. */
export function catchUpView(c) {
  const s = c.catchUp;
  if (!s?.at) return null;
  return {
    customer: s.customer || '', wants: s.wants || [], discussed: s.discussed || [], promised: s.promised || [], pending: s.pending || [],
    unreadable: s.unreadable || 0, at: s.at, current: s.lastMessage === lastIdOf(c),
  };
}

/** The chat as plain lines. Typed brackets are already round (chatHistory.js). */
export function chatLines(messages) {
  const out = [];
  for (const turn of buildTurns(messages, [])) {
    let inNote = false; // a colleague's message may run over several lines
    for (const text of turn.content.split('\n')) {
      if (turn.role === 'assistant') { out.push(`AI: ${text}`); continue; }
      const note = inNote || text.startsWith('[');
      out.push(note ? text : `CUSTOMER: ${text}`);
      inNote = note && !text.endsWith(']');
    }
  }
  return out.join('\n').replace(/<\/?chat>/gi, '');
}

const line = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM_CHARS);
const lines = (v) => (Array.isArray(v) ? v.map(line).filter(Boolean).slice(0, MAX_ITEMS) : []);

/** Replies typed in Waplify or the Instagram app, whose words never reach us. */
const unreadableIn = (messages) => messages.filter((m) => isStaff(m) && /^\[[^\]]*(?:does not share the text|sent from the Instagram app)/.test(String(m.text || ''))).length;

/**
 * The catch-up for one chat: the kept one while nothing new was said, else a new one.
 * @param {object} conversations - the channel's conversation repository
 * @returns {Promise<object|null>} null = no such chat
 */
export async function catchUp(conversations, id, user) {
  const c = id ? await conversations.get(id) : null;
  if (!c) return null;
  const kept = catchUpView(c);
  if (kept?.current) return kept;
  const chat = chatLines(c.messages || []);
  if (!/^CUSTOMER: /m.test(chat)) throw new TranslateRefused(400, 'The customer has not written anything to summarise yet.');
  const { summary } = await guardedModelCall(user, () => callCatchUp(chat), 'catch_up');
  const saved = {
    customer: line(summary.customer), wants: lines(summary.wants), discussed: lines(summary.discussed), promised: lines(summary.promised), pending: lines(summary.pending),
    unreadable: unreadableIn(c.messages), lastMessage: lastIdOf(c), at: new Date(),
  };
  await conversations.setCatchUp(id, saved);
  return catchUpView({ messages: c.messages, catchUp: saved });
}

export default { awayOf, catchUp, catchUpView, chatLines };
