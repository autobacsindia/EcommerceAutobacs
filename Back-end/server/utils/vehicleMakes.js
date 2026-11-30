/**
 * Keep the vehicle "make" list clean when staff add or edit a vehicle.
 *
 * The make is free text in the admin form, so the same brand drifted into
 * several spellings ("Toyota", "toyota") and models crept into the make
 * ("Toyota Hilux" with model "revo"). Each spelling became its own button in
 * the customer's "Pick your make" list. Pure: unit-tested without a database.
 */

/** "Mercedes-Benz", "mercedes benz" and "MERCEDES BENZ" compare equal. */
export function makeKey(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Resolve the make staff typed against the makes already in use.
 *
 * - Same brand, different spelling → the existing spelling (so it joins that brand).
 * - Brand followed by more words ("Toyota Hilux") → rejected: the extra words
 *   belong in Model.
 * - Anything else → a new brand, trimmed.
 *
 * @param {string} typed   make from the form
 * @param {string[]} existing  distinct makes currently stored
 * @returns {{ ok: true, make: string } | { ok: false, message: string }}
 */
export function resolveMake(typed, existing) {
  const make = String(typed ?? '').trim().replace(/\s+/g, ' ');
  if (!make) return { ok: false, message: 'Make is required' };

  const key = makeKey(make);
  const same = existing.find((m) => makeKey(m) === key);
  if (same) return { ok: true, make: same };

  // Longest brand first, so "Land Rover Defender" is matched as Land Rover.
  const byLength = [...existing].sort((a, b) => makeKey(b).length - makeKey(a).length);
  const lower = make.toLowerCase();
  for (const brand of byLength) {
    const words = brand.trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
    const typedWords = lower.split(/[\s-]+/).filter(Boolean);
    const startsWithBrand = words.length > 0
      && typedWords.length > words.length
      && words.every((w, i) => typedWords[i] === w);
    if (startsWithBrand) {
      const rest = make.split(/[\s-]+/).slice(words.length).join(' ');
      return {
        ok: false,
        message: `Make should be just the brand. Put "${brand}" in Make and "${rest}" in Model.`,
      };
    }
  }
  return { ok: true, make };
}
