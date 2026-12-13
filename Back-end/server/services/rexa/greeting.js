/**
 * No double greeting (AI_REPLY_STYLE=salesman).
 *
 * Waplify's own welcome auto-message answers a customer's FIRST message. The AI must not
 * greet on top of it:
 *   - a first message that is only "Hi" / "hlo" / an emoji → the AI sends nothing
 *   - a first message with a real question → the AI answers it, with no greeting
 *
 * Deterministic on purpose: a short word list costs nothing, and a second model call to
 * classify "hi" would cost more than the reply it saves.
 */

/** Longer than this is never "just a greeting", whatever the words. */
export const GREETING_MAX_CHARS = 40;

// Lower-case words a greeting-only message may be made of (English, Malayalam, Hindi and
// Tamil greetings in English letters, plus the fillers people add: "hi sir", "hello team").
const GREETING_WORDS = new Set([
  'hi', 'hello', 'hey', 'hai', 'hy', 'hlo', 'helo', 'hallo', 'hiya', 'yo', 'greetings',
  'good', 'morning', 'afternoon', 'evening', 'night', 'day', 'gm', 'ge', 'gn',
  'namaste', 'namaskar', 'namaskaram', 'vanakkam', 'salaam', 'salam', 'assalamualaikum',
  'assalamu', 'alaikum', 'hola',
  'there', 'sir', 'madam', 'mam', 'maam', 'bro', 'brother', 'dear', 'ji', 'team', 'all',
  'autobacs', 'india', 'chetta', 'chettan', 'chechi', 'anna', 'bhai',
  'ok', 'okay', 'k',
]);

// Stretched spellings: "hiiii", "hellooo", "heyyy", "hloo", "haii".
const STRETCHED = [/^h+i+$/, /^h+e+l+o+$/, /^h+e+y+$/, /^h+l+o+$/, /^h+a+i+$/, /^h+e+l+l+o+w*$/];

const isGreetingWord = (w) => GREETING_WORDS.has(w) || STRETCHED.some((re) => re.test(w));

/** Letters and digits only, lower case, as words. Emoji and punctuation drop out. */
const words = (text) => String(text ?? '')
  .toLowerCase()
  .normalize('NFKC')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .split(' ')
  .filter(Boolean);

/**
 * Is this message only a greeting or small talk? An emoji-only or punctuation-only
 * message counts (nothing to answer). A digit or any other word means it has content.
 */
export function isGreetingOnly(text) {
  const raw = String(text ?? '').trim();
  if (raw.length > GREETING_MAX_CHARS) return false;
  return words(raw).every(isGreetingWord);
}

/**
 * Is this the chat's first contact? Nothing stored before the waiting messages: no
 * earlier customer message and no reply from anyone (team, assistant or system).
 */
export function isFirstContact(conv, pendingIds) {
  const waiting = new Set(pendingIds);
  return !(conv.messages || []).some((m) => !(m.dir === 'in' && waiting.has(m.waId)));
}

// An opening sentence that only greets or introduces us.
const INTRO = /^(?:(?:hi|hello|hey|hai|greetings|good (?:morning|afternoon|evening)|namaste|vanakkam)\b[^.!?\n]*?[,!.]?\s*)?(?:welcome to|thanks? (?:you )?for (?:contacting|reaching out to|messaging|writing to|choosing)|thank you for (?:contacting|reaching out to|messaging|writing to|choosing))\b[^.!?\n]*[.!?]*$/i;
const FIRST_SENTENCE = /^(.+?(?:[.!?]+|\n|,))(?=\s|$)\s*/s;

/**
 * Safety net under the prompt rule: if the draft still opens with "Hi!" or "Hello, welcome
 * to Autobacs!", drop that opening. Never drops the whole reply.
 */
export function dropOpeningGreeting(reply) {
  const original = String(reply ?? '').trim();
  let text = original;
  for (let i = 0; i < 3; i += 1) {
    const m = text.match(FIRST_SENTENCE);
    if (!m) break;
    const opening = m[1].trim();
    if (!(isGreetingOnly(opening) || INTRO.test(opening))) break;
    const rest = text.slice(m[0].length).trim();
    if (!rest) break;
    text = rest;
  }
  return text === original ? original : text.charAt(0).toUpperCase() + text.slice(1);
}

export default { isGreetingOnly, isFirstContact, dropOpeningGreeting, GREETING_MAX_CHARS };
