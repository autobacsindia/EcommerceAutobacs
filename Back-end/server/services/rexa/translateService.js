import conversations from '../../repositories/whatsappConversationRepository.js';
import { toE164India } from '../../utils/identity.js';
import { takeDailyMessage, budgetExhausted, recordUsage } from '../sprocket/limits.js';
import {
  LANGUAGES, REPLY_LANGUAGE_CODES, LANGUAGE_SAMPLE_MESSAGES, MAX_TRANSLATE_CHARS,
  TRANSLATE_DAILY_PER_PERSON, TRANSLATE_MONTHLY_BUDGET_USD, languageName,
} from '../../config/whatsappTranslate.js';
import { callTranslate, TranslateError } from './translateClient.js';

/**
 * The staff panel's translator for customer WhatsApp chats (owner 2026-12-15:
 * salespeople do not read every language the customers write in).
 *
 *   translateMessage  "Translate" on one message → English, shown under the original.
 *                     Kept on the message, so the same message is never paid for twice.
 *   translateReply    "Translate to <language>" in the reply box → the text in that
 *                     language, put back in the box for the salesperson to check. It is
 *                     NEVER sent from here: sending stays the salesperson's own press.
 *   customerLanguage  which language the customer writes in, from their recent messages.
 *
 * Text that is plainly English is never sent to the model.
 */

const LIMITS = Object.freeze({
  budgetScope: 'wa-translate',
  budgetLabel: 'WhatsApp chat translator',
  dailyMessages: TRANSLATE_DAILY_PER_PERSON,
  adminDailyMessages: TRANSLATE_DAILY_PER_PERSON,
  monthlyBudgetUsd: TRANSLATE_MONTHLY_BUDGET_USD,
});

/** A reason the translator could not help, with the status the route answers. */
export class TranslateRefused extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TranslateRefused';
    this.status = status;
  }
}

const REASON_TEXT = Object.freeze({
  config: [503, 'The translator is not set up yet. Please tell the admin.'],
  timeout: [504, 'The translation took too long. Please try again.'],
  unavailable: [502, 'The translator is not reachable right now. Please try again in a minute.'],
  refused: [422, 'This message could not be translated.'],
  bad_output: [502, 'The translation did not come back properly. Please try again.'],
});

// Common English words. A message in Latin letters made mostly of these is English;
// one that is not ("bhai price kya hai") may be Hinglish and goes to the model.
const ENGLISH_WORDS = new Set(`a about after all also am an and any are as at available be because been before but buy by can car cars
 could deliver delivery details do does don't fit fits for from get give go good have hello hi how i i'm if in is it its it's just know
 like looking may me model my need no not now of ok okay on one or order our please price product send sir so some thank thanks that
 the their them then there these they this to today tomorrow up us want was we what when where which will with would yes you your
 madam mam ma'am size colour color cost payment paid address pincode number stock much many time call later`.split(/\s+/));

const WORD = /[\p{L}']+/gu;

/**
 * 'en' when the text is plainly English, a language code when its script names it,
 * or null when only the model can tell (Latin letters that are not plain English).
 */
export function detectLanguage(text) {
  const s = String(text || '');
  for (const lang of LANGUAGES) {
    if (lang.script && lang.script.test(s)) return lang.code;
  }
  const words = (s.toLowerCase().match(WORD) || []);
  if (!words.length) return 'en'; // numbers, emojis, a link: nothing to translate
  const known = words.filter((w) => ENGLISH_WORDS.has(w)).length;
  return known / words.length >= 0.5 ? 'en' : null;
}

/**
 * The language the customer writes in, from their last messages: what their script
 * says, or what the model said when one of them was translated (that is how Hinglish
 * is known). null when nothing says yet.
 */
export function customerLanguage(messages = []) {
  const counts = new Map();
  const inbound = messages.filter((m) => m.dir === 'in' && m.text).slice(-LANGUAGE_SAMPLE_MESSAGES);
  for (const m of inbound) {
    const code = m.translation?.lang || detectLanguage(m.text);
    if (code && code !== 'other') counts.set(code, (counts.get(code) || 0) + 1);
  }
  // Any Indian language beats English: a customer who once writes "ok thanks" in
  // English still writes in Tamil.
  const ranked = [...counts.entries()].sort((a, b) => (a[0] === 'en') - (b[0] === 'en') || b[1] - a[1]);
  const code = ranked[0]?.[0];
  return code ? { code, name: languageName(code) } : null;
}

/**
 * One model call for a person in the chat panel, inside the daily count and the monthly
 * limit, with a plain-English reason when it cannot help. Also used by catchUpService.js.
 */
export async function guardedModelCall(user, call, kind = 'translate') {
  const quota = await takeDailyMessage(user, LIMITS);
  if (!quota.allowed) throw new TranslateRefused(429, 'You have used today\'s translations and summaries. They start again tomorrow.');
  if (await budgetExhausted(LIMITS)) throw new TranslateRefused(429, 'The translator has reached this month\'s limit. Please tell the admin.');
  try {
    const out = await call();
    await recordUsage({ costUsd: out.costUsd, usage: out.usage, kind }, LIMITS);
    return out;
  } catch (err) {
    if (err instanceof TranslateError) {
      const [status, message] = REASON_TEXT[err.reason] || REASON_TEXT.unavailable;
      throw new TranslateRefused(status, message);
    }
    throw err;
  }
}

const guarded = (user, text) => guardedModelCall(user, () => callTranslate(text));

const cleanText = (text) => {
  const s = String(text ?? '').trim();
  if (!s) throw new TranslateRefused(400, 'There is no text to translate.');
  if (s.length > MAX_TRANSLATE_CHARS) throw new TranslateRefused(400, 'This text is too long to translate.');
  return s;
};

/**
 * English for one message of the chat. @returns {Promise<null | { alreadyEnglish: true }
 * | { translation: { text, lang, language } }>} null = no such chat or message.
 */
export async function translateMessage(rawPhone, messageId, user) {
  const phone = toE164India(rawPhone);
  if (!phone || !/^[a-f0-9]{24}$/i.test(String(messageId || ''))) return null;
  const message = await conversations.findMessage(phone, messageId);
  if (!message) return null;
  const shown = (t) => ({ translation: { text: t.text, lang: t.lang, language: languageName(t.lang) } });
  if (message.translation?.text) return shown(message.translation);
  const text = cleanText(message.text);
  if (detectLanguage(text) === 'en') return { alreadyEnglish: true };
  const out = await guarded(user, { text, target: 'English' });
  if (out.language === 'en') return { alreadyEnglish: true };
  const translation = { text: out.translation.slice(0, MAX_TRANSLATE_CHARS), lang: out.language };
  // Stored once: a second press (or a colleague's) at the same moment keeps the first.
  await conversations.setTranslation(phone, messageId, translation);
  return shown(translation);
}

/** The salesperson's reply in the customer's language. Returns text only; sends nothing. */
export async function translateReply(text, language, user) {
  if (!REPLY_LANGUAGE_CODES.includes(language)) throw new TranslateRefused(400, 'Pick a language to translate into.');
  const s = cleanText(text);
  const out = await guarded(user, { text: s, target: languageName(language) });
  return { text: out.translation.slice(0, MAX_TRANSLATE_CHARS), language: languageName(language), lang: language };
}

export default { detectLanguage, customerLanguage, translateMessage, translateReply, TranslateRefused };
