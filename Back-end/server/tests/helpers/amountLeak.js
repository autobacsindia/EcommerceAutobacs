/**
 * "Does this text give away a price?" for tests that search a whole response.
 *
 * A bare /600/ also matches request ids, ObjectIds and cookies that happen to hold
 * those digits, so such a test fails at random. This matches an amount only when it
 * stands alone as a number: rupees (7313, 7313.11, "7,313.1") or the same amount in
 * whole paise (731311). Proven both ways in tests/amountLeak.test.js.
 */
const grouped = (n) => {
  const s = String(n);
  if (!/^\d{3,}$/.test(s)) throw new Error(`amountLeak needs whole rupees of three digits or more, got ${s}`);
  // Commas may sit where Indian or Western grouping puts them: 4,57,500 or 457,500.
  return [...s].map((d, i) => (i > 0 && s.length - i >= 3 ? `,?${d}` : d)).join('');
};

/** @param {number[]} rupees whole-rupee amounts  @param {string[]} words field names or text that must not appear either */
export function amountLeak(rupees, words = []) {
  const amounts = `(?<![\\w-])(?<!\\d\\.)(?:${rupees.map(grouped).join('|')})(?:\\.\\d+|\\d\\d)?(?![\\w-])`;
  return new RegExp([...words, amounts].join('|'), 'i');
}
