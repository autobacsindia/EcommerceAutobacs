/**
 * The staff panel's translator for customer WhatsApp chats
 * (services/rexa/translateService.js): "Translate" on a message, and
 * "Translate to <language>" in the reply box.
 *
 * Haiku on purpose (owner: keep the cost down). A chat message is short, so a call
 * costs a fraction of a paisa; the caps below are a guard against a stuck client or
 * a script, not a budget anyone should meet in normal work.
 */

export const TRANSLATE_MODEL = 'claude-haiku-5-5';

/** Characters of text one call may translate (a WhatsApp message is at most 4096). */
export const MAX_TRANSLATE_CHARS = 4096;

/** Output room: Indian-script text runs to more tokens than its English. */
export const TRANSLATE_MAX_TOKENS = 4000;

/** Staff are waiting on the button. One attempt; they can press it again. */
export const TRANSLATE_TIMEOUT_MS = 20_000;

/** Translations per person per IST day, and the month's spend guard (USD). */
export const TRANSLATE_DAILY_PER_PERSON = 400;
export const TRANSLATE_MONTHLY_BUDGET_USD = 15;

/** Customer messages looked at to tell which language they write in. */
export const LANGUAGE_SAMPLE_MESSAGES = 10;

/**
 * The languages staff can translate a reply into. `script` marks a language by its
 * own alphabet, so most chats are recognised with no model call. Hinglish (Hindi
 * typed in English letters) has no script of its own; it is recognised from a
 * translation the model already made for that chat.
 */
export const LANGUAGES = Object.freeze([
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'Hindi', script: /\p{Script=Devanagari}/u },
  { code: 'hinglish', name: 'Hinglish (Hindi in English letters)' },
  { code: 'ta', name: 'Tamil', script: /\p{Script=Tamil}/u },
  { code: 'ml', name: 'Malayalam', script: /\p{Script=Malayalam}/u },
  { code: 'te', name: 'Telugu', script: /\p{Script=Telugu}/u },
  { code: 'kn', name: 'Kannada', script: /\p{Script=Kannada}/u },
  { code: 'bn', name: 'Bengali', script: /\p{Script=Bengali}/u },
  { code: 'mr', name: 'Marathi' },
  { code: 'gu', name: 'Gujarati', script: /\p{Script=Gujarati}/u },
  { code: 'pa', name: 'Punjabi', script: /\p{Script=Gurmukhi}/u },
  { code: 'or', name: 'Odia', script: /\p{Script=Oriya}/u },
  { code: 'ur', name: 'Urdu', script: /\p{Script=Arabic}/u },
  { code: 'other', name: 'Another language' },
]);

export const LANGUAGE_CODES = Object.freeze(LANGUAGES.map((l) => l.code));
/** A reply can be translated into any listed language except "another language". */
export const REPLY_LANGUAGE_CODES = Object.freeze(LANGUAGE_CODES.filter((c) => c !== 'other' && c !== 'en'));

export const languageName = (code) => LANGUAGES.find((l) => l.code === code)?.name || null;
