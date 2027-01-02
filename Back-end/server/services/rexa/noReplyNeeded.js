import { isAutomaticNote } from '../instagram/dmNotes.js';
import { customerWords, isCallPermissionTap, isHiddenText } from './chatHistory.js';

/**
 * When the right answer is silence (owner 2027-01-02). Live: our side said the request was
 * with the team, the customer wrote "Ok", and the AI answered that "Ok" and the next one
 * with the same news in other words. An experienced salesperson lets "ok" close the chat.
 *
 * Silence needs BOTH: every new message only acknowledges, and nothing our side said last
 * was waiting for an answer ("Shall I book it?" "Ok" is a yes, and is answered). When in
 * doubt the AI answers: a spare line costs less than an ignored customer. Pure, used by the
 * WhatsApp and Instagram reply job and by the panel's "AI will reply in…" countdown.
 */

const MAX_CHARS = 60;
const squeeze = (w) => w.replace(/(.)\1+/gu, '$1');
const set = (text) => new Set(text.trim().split(/\s+/).map(squeeze));

// At least one of these: "I have read it". English, then Malayalam / Hindi / Tamil in
// English letters, then in their own script. "yes" is not here: it can mean "do it".
const ACK = set(`
  ok okay okey okie oki okk k kk kay thanks thank thankyou thanku thankz thanx thx thnx tnx tnks tks tq tysm ty
  sure fine alright great sweet good nice cool super perfect awesome noted understood welcome hm hmm
  sari shari seri sheri nanni nandi aayikotte ayikotte aykotte
  accha acha achha theek thik tik shukriya dhanyavad dhanyavaad dhanyawad
  nandri
  ശരി ഓകെ ഓക്കെ ഓക്കേ ഓകേ നന്ദി ആയിക്കോട്ടെ
  ठीक अच्छा ओके धन्यवाद शुक्रिया
  சரி ஓகே நன்றி`);
// Allowed around them, never enough alone.
const FILLER = set(`
  you u so much very a lot for the your that then it is its
  bro brother bruh dude man sir mam maam madam ji da dear team machane machaa mone cheta chetta chettan chechi bhai boss anna
  hai h hain he ha haan oh ah will wait i ill
  ചേട്ടാ സർ है जी सर भाई அண்ணா`);
// Left out of FILLER on purpose: no, not, but, and, yes, waiting, when, price, send, call.

const GLAD = /[\u{1F44D}\u{1F44C}\u{1F64F}\u{1F44F}\u{1F91D}\u{1F60A}\u{1F642}\u{1F600}-\u{1F604}\u{1F60D}\u{1F970}\u{1F60E}\u{1F607}\u{1F525}\u{1F4AF}\u{2705}\u{2764}\u{1F499}-\u{1F49C}]/u;
const ANY_EMOJI = /\p{Extended_Pictographic}/gu;

// "Thanks for the update" is a goodbye; "ok update" asks for one.
const THANKS_FOR = /\b(thanks|thank you|thx) for (?:the|your) (?:quick )?(?:info|information|details|update|reply|response|help|support)\b/g;

/** "Ok", "thanks bro", "ശരി", "theek hai", "👍": read and accepted, nothing asked. */
export function isAcknowledgement(text) {
  const t = String(text ?? '').normalize('NFC').trim();
  if (!t || t.length > MAX_CHARS || /[?？\d]/.test(t)) return false;
  const emoji = t.match(ANY_EMOJI) || [];
  if (emoji.some((e) => !GLAD.test(e))) return false; // 👎 😡 😢 ask for a person's eye
  const words = t.toLowerCase().replace(THANKS_FOR, '$1').replace(/['’]/g, '').split(/[^\p{L}\p{M}]+/u).filter(Boolean).map(squeeze);
  if (!words.length) return emoji.length > 0;
  return words.every((w) => ACK.has(w) || FILLER.has(w)) && words.some((w) => ACK.has(w));
}

// "Anything else I can help with?" wants no answer from a customer who says "ok thanks".
const COURTESY = /[^.!?\n]*\b(?:any ?thing else|any other (?:help|question|doubt)s?|need any (?:more )?help)\b[^.!?\n]*[.!?]*/giu;
const ASKS = /[?？]|\b(?:shall|should) (?:i|we)\b|\bwould you like\b|\bdo you (?:want|need)\b|\bwant (?:me|us) to\b|\b(?:please|kindly|pls|plz) (?:confirm|share|send|tell|type|give|provide)\b|\b(?:confirm|tell me|tell us|let (?:me|us) know|share|type) (?:if|which|what|whether|when|where|your|the)\b/iu;

/** Did this message of ours leave the customer something to answer? */
export function asksSomething(text) {
  const t = String(text ?? '').replace(/https?:\/\/\S+/gi, ' ').replace(COURTESY, ' ');
  // "Let me know if you need anything" is a goodbye, not a question.
  return ASKS.test(t.replace(/\blet (?:me|us) know if (?:you|there)\b[^.!?\n]*/giu, ' '));
}

const spoken = (m) => m.dir === 'out' && !isAutomaticNote(m)
  && (m.state === 'sent' || m.state === 'shadow' || (m.by === 'staff' && m.state === 'sending'));

/**
 * What our side said last, before the messages to answer: everything since the customer's
 * previous real message, because a question and a photo often go out one after the other.
 * @returns {'asked'|'unknown'|'closed'|'nothing'} `unknown`: a salesperson wrote in an app
 *   that does not share the words, so only they know whether it was a question.
 */
export function lastWordFromUs(history) {
  let found = 'nothing';
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i];
    if (m.dir === 'in') {
      if (isCallPermissionTap(m) || m.type === 'reaction') continue;
      if (found !== 'nothing') break;
      if (isAcknowledgement(customerWords(m))) continue; // an earlier "ok" to the same line
      break; // a question of theirs is still open
    }
    if (!spoken(m)) continue;
    if (isHiddenText(m.text)) { if (m.by === 'staff') found = 'unknown'; }
    else if (asksSomething(m.text)) return 'asked';
    else if (found === 'nothing') found = 'closed';
  }
  return found;
}

/**
 * @param {object[]} history - the chat without the messages to answer, oldest first
 * @param {object[]} pending - the customer messages to answer
 * @returns {null|'closed'|'unknown'} null: answer as usual.
 */
export function noReplyNeeded(history, pending) {
  if (!pending.length || !pending.every((m) => (m.type || 'text') === 'text' && isAcknowledgement(m.text))) return null;
  const last = lastWordFromUs(history);
  return last === 'closed' || last === 'unknown' ? last : null;
}

// Words that always deserve an answer, whatever the model thinks.
const NEEDS_ANSWER = /[?？]|\b(?:price|rate|cost|how|what|when|where|which|why|who|discount|refund|return|cancel|wrong|damaged|broken|defective|missing|complaint|late|delay(?:ed)?|waiting|update|send|call|need|want|order|buy|pay|kitna|kitne|kab|kya|ethra|eppo|eppol|evide|entha|enthu|venam|chahiye)\b/iu;

/**
 * May the model's own "no reply needed" stand ("will check with my wife and come back")?
 * @returns {boolean} false: it has to write an answer.
 */
export function modelMayStaySilent(history, pending) {
  if (!pending.length || !pending.every((m) => (m.type || 'text') === 'text')) return false;
  const words = pending.map(customerWords);
  if (words.some((w) => !w || w.length > 160 || NEEDS_ANSWER.test(w))) return false;
  return lastWordFromUs(history) === 'closed';
}

export const NO_REPLY_NOTE = 'The customer only acknowledged. No reply needed.';
export const CHECK_REPLY_NOTE = 'The customer only acknowledged, but the AI cannot read what the team wrote last. Please check whether this answers a question.';

export default { isAcknowledgement, asksSomething, lastWordFromUs, noReplyNeeded, modelMayStaySilent };
