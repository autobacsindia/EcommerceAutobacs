/**
 * Stock per godown — pure arithmetic over a listing (no database).
 *
 * A listing keeps its TOTAL in qty / variants[].qty, as before godowns existed,
 * plus `godownStock` rows for the supplier's OTHER godowns. The main godown
 * holds the rest. So stock counted before godowns needs no migration (it is
 * all in the main godown), and the total — what reports, alerts and the reorder
 * list read — never depends on this file.
 *
 * In the API the main godown's id is the string 'main'; in the database it is null.
 */
export const MAIN = 'main';

const same = (a, b) => String(a ?? '') === String(b ?? '');

/** Units of the product (or of one variant) across all godowns. */
export function unitTotal(listing, variantId) {
  if (variantId) return (listing.variants || []).find((v) => same(v._id, variantId))?.qty || 0;
  return listing.qty || 0;
}

/** Rows of the other godowns for this product/variant. */
const rowsOf = (listing, variantId) => (listing.godownStock || []).filter((r) => same(r.variantId, variantId || null));

/** Units at one godown (null = main). */
export function qtyAt(listing, variantId, godown) {
  if (!godown) return unitTotal(listing, variantId) - rowsOf(listing, variantId).reduce((n, r) => n + r.qty, 0);
  return rowsOf(listing, variantId).find((r) => same(r.godown, godown))?.qty || 0;
}

/**
 * New godownStock after `d` units arrive at (d > 0) or leave (d < 0) `godown`
 * for this product/variant. The main godown (null) has no row: its share moves
 * with the total. Zero rows are dropped. Throws if a row would go below 0
 * (callers check first; this is the last line of defence).
 */
export function shift(rows, variantId, godown, d) {
  const out = (rows || []).map((r) => ({ godown: r.godown, variantId: r.variantId ?? null, qty: r.qty }));
  if (!godown || d === 0) return out;
  const i = out.findIndex((r) => same(r.godown, godown) && same(r.variantId, variantId || null));
  const next = (i >= 0 ? out[i].qty : 0) + d;
  if (next < 0) throw new Error('godown stock below zero');
  if (i >= 0) {
    if (next === 0) out.splice(i, 1);
    else out[i].qty = next;
  } else if (next > 0) {
    out.push({ godown, variantId: variantId || null, qty: next });
  }
  return out;
}

/**
 * Every place that holds stock, as the app shows it: one row per
 * (godown, variant) with units, the main godown included. Rows for a variant
 * that no longer exists are left out.
 */
export function byGodown(listing) {
  const variants = listing.variants || [];
  const units = variants.length ? variants.map((v) => String(v._id)) : [null];
  const out = [];
  for (const v of units) {
    const main = qtyAt(listing, v, null);
    if (main) out.push({ godownId: MAIN, variantId: v, qty: main });
    for (const r of rowsOf(listing, v)) out.push({ godownId: String(r.godown), variantId: v, qty: r.qty });
  }
  return out;
}
