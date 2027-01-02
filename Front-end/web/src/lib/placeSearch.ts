/**
 * Searching a list of names the way people type them: "kozhencheri", "calicut" and
 * "trichur" all find their town. Mirrors the server's spelling rules
 * (Back-end services/locations/placeName.js); the server decides, this only filters.
 */
export type Choice = { value: string; label: string; /** Other names it is found by. */ aka?: string[]; /** Small text beside it. */ hint?: string };

const letters = (v: string) => v.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
const bySound = (v: string) => letters(v)
  .replace(/([bcdgjkpstz])h/g, '$1')
  .replace(/w/g, 'v')
  .replace(/ee/g, 'i')
  .replace(/oo/g, 'u')
  .replace(/y(?![aeiou])/g, 'i')
  .replace(/(.)\1+/g, '$1');

/** Is one of its names exactly this (any case, spacing or common spelling)? */
export const isSamePlace = (c: Choice, typed: string) => [c.label, ...(c.aka ?? [])].some((n) => bySound(n) === bySound(typed));

/** The choices that match, best first: starts with it, contains it, sounds like it. */
export function searchChoices(list: Choice[], typed: string): Choice[] {
  const word = letters(typed);
  if (!word) return typed.trim() ? [] : list;
  const sound = bySound(typed);
  const rank = (c: Choice) => {
    const names = [c.label, ...(c.aka ?? [])];
    if (names.some((n) => letters(n).startsWith(word))) return 0;
    if (names.some((n) => letters(n).includes(word))) return 1;
    return sound && names.some((n) => bySound(n).includes(sound)) ? 2 : 3;
  };
  return list.map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r).map((x) => x.c);
}
