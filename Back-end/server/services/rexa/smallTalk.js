/**
 * Small talk while a chat waits for the team (owner 2026-12-15).
 *
 * After the AI hands a chat to the team it goes quiet. Live: "Sweet, thanks bro",
 * "Bro?", "Bruh!!" all went unanswered while the customer waited for a salesperson.
 * Short wind-up / nudge messages like these now get ONE short, fixed line (no model
 * call): the team has their message and will reply. Anything with real content stays
 * for the salesperson.
 *
 * Only while the chat really is waiting (owner 2026-12-31): a customer sent 👍 to
 * "your order has shipped" six days after a hand-over, on a chat already closed, and was
 * told a salesperson "will reply here shortly". So: nothing for a bare emoji, nothing on
 * a chat closed since the hand-over, and no sign-off line once the hand-over is a day old.
 */

// Words compared after squeezing repeated letters ("bruhhh" → "bruh", "okkk" → "ok",
// "sweet" → "swet"), so write them squeezed here too.
const WORDS = new Set([
  'ok', 'okay', 'k', 'kay', 'oki', 'okie', 'thanks', 'thank', 'thanku', 'thankyou', 'thx', 'tnx', 'tq', 'ty', 'you', 'u', 'so', 'much',
  'bro', 'bruh', 'brother', 'dude', 'man', 'sir', 'ji', 'da', 'machane', 'mone', 'cheta', 'chetan', 'chechi', 'bhai', 'bos',
  'swet', 'col', 'nice', 'great', 'super', 'awesome', 'wow', 'god', 'fine', 'alright', 'sure', 'done', 'perfect',
  'hm', 'haha', 'hehe', 'lol', 'lmao', 'yes', 'ya', 'yeah', 'yep', 'yup', 'ah', 'oh', 'acha', 'shari', 'seri', 'sheri',
  'helo', 'hi', 'hey', 'hy', 'there', 'any', 'update', 'waiting', 'stil', 'pls', 'plz', 'please',
]);
const NUDGE = /\?|\b(bruh|helo|hi|hey|hy|any|update|waiting|stil|still)\b/;
const MAX_CHARS = 40;

const squeeze = (w) => w.replace(/(.)\1+/g, '$1');
const words = (text) => String(text || '').toLowerCase()
  .replace(/[^\p{L}\p{N}\s?]/gu, ' ')
  .split(/\s+/).map((w) => w.replace(/\?/g, '')).filter(Boolean).map(squeeze);

/** A short wind-up or nudge with nothing for a salesperson to act on. */
export function isSmallTalk(text) {
  const t = String(text || '').trim();
  if (!t || t.length > MAX_CHARS) return false;
  const w = words(t);
  return w.every((x) => WORDS.has(x)); // emoji-only / "?" only → no words → small talk
}

/** "Bro?", "hello??", "any update": the customer is waiting, not signing off. */
export function isNudge(text) {
  const t = String(text || '').toLowerCase();
  return t.includes('?') || words(t).some((w) => NUDGE.test(w));
}

/** Only emoji / punctuation: a reaction, not a message to answer ("??" is a nudge). */
export const isReactionOnly = (text) => words(text).length === 0 && !isNudge(text);

/** After this long, "thanks" is about something else, not about the wait. */
export const SIGN_OFF_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Is the chat still waiting for the team after the hand-over at `handoffAt`? Not when it
 * was closed since, in Waplify (`closedAt`) or in the panel (`resolutionLog`).
 */
export function stillWaiting({ closedAt, resolutionLog } = {}, handoffAt) {
  const from = new Date(handoffAt).getTime();
  const closes = [closedAt, ...(resolutionLog || []).filter((e) => e.type === 'resolve').map((e) => e.at)];
  return !closes.some((at) => at && new Date(at).getTime() >= from);
}

/** The one line we send. `name` is the salesperson's first name, or ''. */
export function waitingNote({ nudge, name, teamOpen, hours }) {
  const who = name ? `${name} from our team` : 'Our team';
  const when = teamOpen ? 'will reply here shortly' : `will reply here when the team is back (${hours})`;
  return nudge
    ? `Sorry for the wait! ${who} has your message and ${when} 🙏`
    : `Anytime! 😊 ${who} ${when}.`;
}

/** Don't answer every "ok" in a row: one note per gap. */
export const WAITING_NOTE_GAP_MS = 10 * 60 * 1000;
export const WAITING_NOTE = 'Small talk while waiting for the team';
