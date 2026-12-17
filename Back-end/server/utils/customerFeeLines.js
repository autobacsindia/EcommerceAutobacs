/**
 * The delivery-fee lines a CUSTOMER sees (owner, pilot order 2026-12-17).
 *
 * "Docket / Processing fee", "Fuel surcharge" and "Platform / Payment fee" are not
 * shown as their own lines; their amounts are added into "Shipping fee". Display
 * only: the order's snapshot, its totals and what was charged are untouched, and the
 * lines add up to the same total to the paisa (the sum is done in paise).
 *
 * MIRROR of Front-end/web/src/lib/checkout/customerFeeLines.ts — keep them identical.
 * Staff and admin views read the raw lines and keep the full breakdown.
 */
export const FOLDED_FEE_CODES = new Set(['docket', 'fuel', 'payment']);
export const FOLD_INTO = 'shipping';
const FOLD_INTO_LABEL = 'Shipping fee';

const paise = (n) => Math.round((Number(n) || 0) * 100);

/**
 * @template {{code: string, label: string, amount: number}} L
 * @param {readonly L[]} lines
 * @returns {L[]}
 */
export function customerFeeLines(lines) {
  const list = Array.isArray(lines) ? lines : [];
  const folded = list.filter((l) => FOLDED_FEE_CODES.has(l.code));
  if (!folded.length) return [...list];
  const extra = folded.reduce((sum, l) => sum + paise(l.amount), 0);
  const kept = list.filter((l) => !FOLDED_FEE_CODES.has(l.code));
  const target = kept.findIndex((l) => l.code === FOLD_INTO);
  if (target === -1) return [{ code: FOLD_INTO, label: FOLD_INTO_LABEL, amount: extra / 100 }, ...kept];
  return kept.map((l, i) => (i === target ? { ...l, amount: (paise(l.amount) + extra) / 100 } : l));
}

export default customerFeeLines;
