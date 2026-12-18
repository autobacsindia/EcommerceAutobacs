/**
 * The delivery-fee lines a CUSTOMER sees (owner, pilot order 2026-12-17).
 *
 * "Docket / Processing fee", "Fuel surcharge" and "Platform / Payment fee" are not
 * shown as their own lines; their amounts are added into "Shipping fee". Display
 * only: every amount is the server's, nothing is charged differently, and the lines
 * add up to the same "Delivery fees total" to the paisa (the sum is done in paise).
 *
 * MIRROR of Back-end/server/utils/customerFeeLines.js (order email + order summary
 * PDF). Staff and admin views read the raw lines and keep the full breakdown.
 */
export const FOLDED_FEE_CODES: ReadonlySet<string> = new Set(['docket', 'fuel', 'payment']);
export const FOLD_INTO = 'shipping';
const FOLD_INTO_LABEL = 'Shipping fee';

const paise = (n: number) => Math.round((Number(n) || 0) * 100);

export function customerFeeLines<L extends { code: string; label: string; amount: number }>(lines: readonly L[]): L[] {
  const folded = lines.filter((l) => FOLDED_FEE_CODES.has(l.code));
  if (!folded.length) return [...lines];
  const extra = folded.reduce((sum, l) => sum + paise(l.amount), 0);
  const kept = lines.filter((l) => !FOLDED_FEE_CODES.has(l.code));
  const target = kept.findIndex((l) => l.code === FOLD_INTO);
  if (target === -1) return [{ code: FOLD_INTO, label: FOLD_INTO_LABEL, amount: extra / 100 } as L, ...kept];
  return kept.map((l, i) => (i === target ? { ...l, amount: (paise(l.amount) + extra) / 100 } : l));
}
