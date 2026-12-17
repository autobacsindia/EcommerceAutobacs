/**
 * Cut text to at most `max` characters WITHOUT splitting an emoji or any other
 * character outside the Basic Multilingual Plane. `String.prototype.slice` counts
 * UTF-16 code units, so `'hi 👍'.slice(0, 4)` leaves half of the emoji and the panel
 * shows "�". Counting code points keeps every character whole.
 *
 * The limit still holds in UTF-16 units (what MongoDB and our 4096 caps assume): a
 * cut result is never longer than `max` code units.
 * @param {unknown} value
 * @param {number} max - code units
 * @returns {string}
 */
export function cutText(value, max) {
  const s = String(value ?? '');
  if (s.length <= max) return s;
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

export default cutText;
