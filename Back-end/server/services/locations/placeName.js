/**
 * Place names: how two spellings are compared, and what a typed one may look like. Pure.
 */

const plain = (v) => String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "Pathanam-thitta " and "pathanamthitta" are one name: letters only. */
export const placeKey = (v) => plain(v).replace(/[^a-z]/g, '');

/**
 * How it sounds, so the spellings Indian names come in meet: Kozhencherry / Kozhenchery,
 * Trichur / Thrichur, Wayanad / Vayanad. Used to merge the directory's own doubles inside
 * one district and to make the search forgiving, never to match across districts.
 */
export const soundKey = (v) => placeKey(v)
  .replace(/(?<=[bcdgjkpstz])h/g, '')
  .replace(/w/g, 'v')
  .replace(/ee/g, 'i')
  .replace(/oo/g, 'u')
  .replace(/y(?![aeiou])/g, 'i')
  .replace(/(.)\1+/g, '$1');

export const NAME_MAX = 40;
// A company, a person's shop or a street, not a place.
const NOT_A_PLACE = new Set(`
traders trader trading motors motor auto autos automobiles automobile automotive accessories accessory parts spares spare
enterprises enterprise industries industry industrial agency agencies company co corporation corp pvt private ltd limited llp inc
store stores shop showroom mart warehouse godown works workshop garage tyres tyre wheels battery batteries suppliers supplier
supply distributors distributor dealer dealers exports export imports import international brothers bros sons associates
solutions services service center centre complex building floor tower plaza mall house flat plot door room shed unit gate no
road rd street lane marg cross main near opp opposite behind beside junction highway nh bypass phase sector block
phone mobile whatsapp email gst mr mrs ms shri smt`.trim().split(/\s+/));
// Words above that real place names end with.
const PLACE_ENDINGS = new Set(['road', 'junction', 'gate', 'sector', 'block', 'industrial', 'cross', 'phase']);

/** A typed place → { name } tidied, or { problem } in words the form can show. */
export function cleanPlaceName(raw) {
  const text = String(raw ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (text.length < 2) return { problem: 'Type the name of the place.' };
  if (text.length > NAME_MAX) return { problem: `That is too long for a place name (${NAME_MAX} letters at most).` };
  if (/\d/.test(text)) return { problem: 'Only the name of the place: no house numbers, PIN codes or phone numbers.' };
  if (!/^[A-Za-z](?:[A-Za-z]|[.'-]? ?(?=[A-Za-z]))*$/.test(text)) return { problem: 'Use English letters only, for example Kakkanad.' };
  const words = text.toLowerCase().split(/[ .'-]+/);
  if (words.length > 4) return { problem: 'Only the name of the place, not the full address.' };
  const bad = words.find((w, i) => NOT_A_PLACE.has(w) && !(i > 0 && i === words.length - 1 && PLACE_ENDINGS.has(w)));
  if (bad) return { problem: `“${bad}” does not belong in a place name. Type only the town or area, not a company or street.` };
  return { name: text.replace(/(^|[ .-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\B[A-Z]+/g, (m) => (text === text.toUpperCase() ? m.toLowerCase() : m)) };
}
