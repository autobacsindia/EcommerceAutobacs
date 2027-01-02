import { MAX_INBOUND_CHARS, MAX_HISTORY_CHARS } from '../../config/whatsappAssistant.js';
import { isAutomaticNote } from '../instagram/dmNotes.js';

/**
 * The stored chat as the model reads it (WhatsApp and Instagram). Pure.
 *
 * Owner 2027-01-02: "customers should never feel ignored, forgotten or forced to repeat
 * information they have already provided." What went wrong before, all found on live chats:
 *   - only the last 16 messages were sent, so a car named early in the chat was lost;
 *   - a salesperson's reply was replayed as the assistant's own, so the AI apologised for
 *     and took back a colleague's promise;
 *   - a reply typed in the Waplify inbox (no text reaches us) took one of the 16 places;
 *   - anything our side wrote BEFORE the customer's first message was thrown away;
 *   - words under a photo were dropped.
 *
 * Roles: the customer is `user`, the AI's own replies are `assistant`. Everything else (a
 * salesperson, a gap of days, a photo) is a note in [square brackets] on the user turn.
 * Square brackets in anything a person typed become round ones, so no customer can forge
 * a note. Nothing here reaches the customer; guard.js stripNotes is the net under that.
 */

const GAP_MS = 6 * 60 * 60 * 1000;
const IST_TIME = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});

/** Stored when a provider does not share what was sent (inboxSendService.js, dmService.js). */
const NO_TEXT = /^\[[^\]]*(?:does not share the text|sent from the Instagram app)[^\]]*\]$/;
/** Our side wrote something the provider does not share with us. */
export const isHiddenText = (text) => NO_TEXT.test(String(text ?? '').trim());
const typed = (text, max = MAX_INBOUND_CHARS) => String(text ?? '').trim().slice(0, max).replace(/\[/g, '(').replace(/\]/g, ')');

/** WhatsApp's "allow calls" tap: a button, not something the customer said. */
export const isCallPermissionTap = (m) => String(m?.type || '').startsWith('call_permission');

/**
 * What the customer wrote, whatever the message type: a photo's caption, a location or a
 * button tap counts as much as plain text. '' when there is nothing to read. Waplify fills
 * `unsupported` with its own notice, which is not the customer's words.
 */
export function customerWords(m) {
  if (m?.dir === 'out' || m?.type === 'unsupported' || isCallPermissionTap(m)) return '';
  return String(m?.text ?? '').trim();
}

const FILE_WORDS = { image: 'a photo', audio: 'a voice note', video: 'a video', document: 'a file', share: 'a post', story_mention: 'a story', sticker: 'a sticker' };
const READABLE = new Set(['text', 'location', 'contact', 'contacts', 'button', 'interactive', 'opt_in', 'opt_out']);
const isFile = (m) => !READABLE.has(m.type || 'text') && m.type !== 'reaction';

const gapWords = (ms) => {
  const days = Math.round(ms / 86_400_000);
  return days >= 1 ? `${days} day${days === 1 ? '' : 's'} later` : `${Math.round(ms / 3_600_000)} hours later`;
};

/** One stored message → { role, text } lines, or null when the model need not see it. */
function lineOf(m) {
  if (m.dir === 'in') {
    if (isCallPermissionTap(m) || m.type === 'deleted') return null;
    const words = typed(customerWords(m));
    if (m.type === 'reaction') return words ? { role: 'user', text: `[The customer reacted with ${words}]` } : null;
    if (!isFile(m)) return words ? { role: 'user', text: words } : null;
    return { role: 'user', text: `[The customer sent ${FILE_WORDS[m.type] || 'something'} you cannot open]${words ? `\n${words}` : ''}` };
  }
  // `sending` is a salesperson's reply on its way: they have spoken.
  if (!(m.state === 'sent' || m.state === 'shadow' || (m.by === 'staff' && m.state === 'sending'))) return null;
  if (m.by !== 'staff') {
    // Waplify's own welcome, or Instagram's automatic greeting: nobody said anything.
    return isAutomaticNote(m) || NO_TEXT.test(String(m.text).trim()) ? null : { role: 'assistant', text: String(m.text ?? '').trim() };
  }
  const who = typed(m.staffName, 40) || 'A salesperson';
  if (NO_TEXT.test(String(m.text).trim())) return { role: 'user', hiddenBy: who };
  const words = typed(m.text);
  return words ? { role: 'user', text: `[${who} from our sales team wrote to the customer: ${words}]` } : null;
}

const hiddenNote = (who, n) => `[${who} from our sales team also replied here (${n} message${n === 1 ? '' : 's'}). The words are not available to you.]`;

/**
 * Stored chat → API messages, starting on a user turn, same-role lines merged.
 * The whole stored chat is used; only a chat longer than MAX_HISTORY_CHARS loses its
 * oldest messages, and then the model is told so.
 *
 * @param {object[]} history - every message but the ones to answer, oldest first
 * @param {object[]} pending - the customer messages to answer now
 * @param {{ handledMark?: string, mediaNote?: string }} [opts]
 */
export function buildTurns(history, pending, { handledMark = '', mediaNote = '' } = {}) {
  const kept = [];
  let chars = 0;
  let cut = false;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const line = lineOf(history[i]);
    if (!line) continue;
    chars += (line.text || '').length;
    if (chars > MAX_HISTORY_CHARS) { cut = true; break; }
    kept.unshift({ ...line, at: history[i].at });
  }

  const turns = [];
  const push = (role, text) => {
    if (!text) return;
    const last = turns[turns.length - 1];
    if (last?.role === role) last.content += `\n${text}`;
    else turns.push({ role, content: text });
  };
  let lastAt = null;
  const time = (at) => {
    const t = at ? new Date(at).getTime() : NaN;
    if (!Number.isFinite(t)) return;
    if (lastAt !== null && t - lastAt >= GAP_MS) push('user', `[${gapWords(t - lastAt)}, ${IST_TIME.format(t)}]`);
    lastAt = t;
  };

  if (cut) push('user', '[Older messages of this chat are not shown.]');
  else if (kept[0]?.role === 'assistant') push('user', '[Our side wrote first.]');
  for (let i = 0; i < kept.length; i += 1) {
    const line = kept[i];
    time(line.at);
    if (!line.hiddenBy) { push(line.role, line.text); continue; }
    let n = 1;
    while (kept[i + 1]?.hiddenBy === line.hiddenBy) { i += 1; n += 1; lastAt = new Date(kept[i].at).getTime(); }
    push('user', hiddenNote(line.hiddenBy, n));
  }
  if (turns.length) push('user', handledMark);
  let files = false;
  for (const m of pending) {
    if (isCallPermissionTap(m)) continue;
    time(m.at);
    push('user', typed(customerWords(m)));
    if (isFile(m)) files = true;
  }
  if (files) push('user', mediaNote);
  return turns;
}

export default { buildTurns, customerWords, isCallPermissionTap };
