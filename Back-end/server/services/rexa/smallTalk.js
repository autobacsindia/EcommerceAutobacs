/**
 * Small talk while a chat waits for the team (owner 2026-12-15).
 *
 * After the AI hands a chat to the team it goes quiet. Live: "Bro?" and "Bruh!!" went
 * unanswered while the customer waited for a salesperson. A short nudge like that gets ONE
 * short, fixed line (no model call): the team has their message and will reply. Anything
 * with real content stays for the salesperson.
 *
 * "Ok" and "thanks" get nothing (owner 2027-01-02, noReplyNeeded.js): the hand-over line
 * already said who replies. Nor does a chat closed since the hand-over (owner 2026-12-31).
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
export function waitingNote({ name, teamOpen, hours }) {
  const who = name ? `${name} from our team` : 'Our team';
  const when = teamOpen ? 'will reply here shortly' : `will reply here when the team is back (${hours})`;
  return `Sorry for the wait! ${who} has your message and ${when} 🙏`;
}

/** Don't answer every nudge in a row: one note per gap. */
export const WAITING_NOTE_GAP_MS = 10 * 60 * 1000;
export const WAITING_NOTE = 'Small talk while waiting for the team';
