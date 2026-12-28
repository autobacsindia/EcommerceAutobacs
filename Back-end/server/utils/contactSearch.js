/**
 * Searching leads by phone or e-mail, when the list hides those from some people.
 *
 * A salesperson sees a lead's phone and e-mail only while following it. Search
 * follows the same rule: a PART of a number or address matches only leads whose
 * contact the person may see. A WHOLE number or address (they already have it: the
 * customer is on the line) still finds the lead whoever has it.
 *
 * `scope`: { seesAll } for a head or admin, else { own } — the clause for the
 * leads this person follows, or null when there are none.
 */
import { escapeRegex, phoneSearchPattern } from './identity.js';

const WHOLE_PHONE_DIGITS = 10;
const WHOLE_EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

const scoped = (clause, whole, { seesAll = false, own = null }) => {
  if (seesAll || whole) return clause;
  return own ? { $and: [own, clause] } : null;
};

/** The phone clause for a typed number, or null when it is not a number or may not be searched. */
export function phoneClause(typed, scope) {
  const pattern = phoneSearchPattern(typed);
  if (!pattern) return null;
  return scoped({ phone: { $regex: pattern } }, String(typed).replace(/\D/g, '').length >= WHOLE_PHONE_DIGITS, scope);
}

/** The e-mail clause for one typed word, or null when it may not be searched. */
export function emailClause(word, scope) {
  const whole = WHOLE_EMAIL.test(word);
  // Whole address: an exact match, so "a@b.co" cannot be used to test for "a@b.com".
  const source = whole && !scope.seesAll ? `^${escapeRegex(word)}$` : escapeRegex(word);
  return scoped({ email: new RegExp(source, 'i') }, whole, scope);
}

/** True when the whole search text is one phone number, however it is spaced. */
export const isPhoneText = (q) => /^\+?\d{4,15}$/.test(compactPhone(q));
export const compactPhone = (q) => String(q ?? '').replace(/[\s\-().]/g, '');

/** Matches nothing: a search that may not be run answers like one that found nobody. */
export const noMatch = () => ({ _id: { $in: [] } });
