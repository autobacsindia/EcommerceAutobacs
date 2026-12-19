/**
 * WhatsApp opt-out: a customer who replies STOP gets no more order updates on
 * WhatsApp (email is unaffected). A START reply turns them back on.
 *
 * Only a reply that is JUST the keyword counts — "stop sending the wrong part" is a
 * question for the team, not an opt-out. Case, spaces and trailing punctuation are
 * ignored. "Cancel" is deliberately NOT a keyword: on an order thread it far more
 * often means "cancel my order".
 *
 * Neither provider has a built-in opt-out for API messages (Waplify's docs describe
 * none), so the webhooks call `handleReply` for every inbound text.
 */

import whatsappOptOutRepository from '../../repositories/whatsappOptOutRepository.js';
import { toE164India } from '../../utils/identity.js';

export const STOP_WORDS = Object.freeze(new Set(['STOP', 'STOP ALL', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT', 'OPT-OUT']));
export const START_WORDS = Object.freeze(new Set(['START', 'UNSTOP', 'OPT IN', 'OPTIN', 'OPT-IN']));

/** "  Stop. " → "STOP"; anything long is never a keyword. */
export const keywordOf = (text) => {
  const t = String(text ?? '').trim();
  if (!t || t.length > 20) return '';
  return t.toUpperCase().replace(/[.!,;:\s]+$/g, '').replace(/\s+/g, ' ');
};

/**
 * Apply one inbound customer message.
 * @param {string} phone - as the provider sent it ("919876543210" or "+91…")
 * @param {string} text
 * @param {'waplify'|'meta'} provider
 * @returns {Promise<'opted-out'|'opted-in'|'ignored'>}
 */
export async function handleReply(phone, text, provider) {
  const word = keywordOf(text);
  if (!STOP_WORDS.has(word) && !START_WORDS.has(word)) return 'ignored';
  const to = toE164India(phone);
  if (!to) return 'ignored';
  if (STOP_WORDS.has(word)) {
    await whatsappOptOutRepository.optOut(to, { source: 'reply', provider, keyword: word });
    console.log(`[WhatsApp] A customer opted out of WhatsApp updates (${provider}, …${to.slice(-4)})`);
    return 'opted-out';
  }
  const removed = await whatsappOptOutRepository.optIn(to);
  if (removed) console.log(`[WhatsApp] A customer opted back in to WhatsApp updates (${provider}, …${to.slice(-4)})`);
  return 'opted-in';
}

export const isOptedOut = (phone) => whatsappOptOutRepository.isOptedOut(phone);
/** Set of the E.164 numbers among `phones` that replied STOP (one read). */
export const optedOutAmong = (phones) => whatsappOptOutRepository.optedOutAmong(phones);

export default { handleReply, isOptedOut, optedOutAmong, keywordOf };
