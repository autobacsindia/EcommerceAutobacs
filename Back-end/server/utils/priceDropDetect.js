import { effectivePrice } from './productPrice.js';
import { isPurchasable } from './stockStatus.js';

/**
 * Pure price-change detection for "a saved item got cheaper" (services/priceDropService.js).
 * No models or queues, so the product hooks can import it without a cycle.
 *
 * A snapshot is { targetId: price }: '' for a simple product, else each model's _id.
 * The price is the one a buyer is charged (effectivePrice), never the stored field,
 * so an ended sale does not count as a price.
 */
export const SIMPLE = '';

/** Below this the alert is noise. */
export const MIN_DROP_PERCENT = 1;
/** Above this it is almost always a typing mistake being corrected, not an offer. */
export const MAX_DROP_PERCENT = 70;

/** The product fields a snapshot needs. */
export const PRICE_FIELDS = 'price originalPrice saleEndsAt variants._id variants.price variants.originalPrice variants.saleEndsAt';

export function snapshotPrices(product, now = new Date()) {
  if (!product) return null;
  const variants = product.variants || [];
  if (!variants.length) return { [SIMPLE]: effectivePrice(product, now) };
  const out = {};
  for (const v of variants) if (v?._id) out[String(v._id)] = effectivePrice(v, now);
  return out;
}

/** Did any price that existed before change? (New and removed models are not a change.) */
export function pricesChanged(before, after) {
  if (!before || !after) return false;
  return Object.keys(before).some((id) => id in after && before[id] !== after[id]);
}

/**
 * The biggest real drop between the earlier snapshot and the product as it is now,
 * or null. Only something that can be bought right now counts.
 * @returns {{ targetId: string, label: string, was: number, now: number } | null}
 */
export function biggestDrop(before, product, now = new Date()) {
  const after = snapshotPrices(product, now);
  if (!before || !after) return null;
  let best = null;
  for (const [targetId, price] of Object.entries(after)) {
    const was = before[targetId];
    if (!(was > 0) || !(price > 0) || price >= was) continue;
    const percent = ((was - price) / was) * 100;
    if (percent < MIN_DROP_PERCENT || percent > MAX_DROP_PERCENT) continue;
    const variant = targetId === SIMPLE ? null : product.variants.find((v) => String(v._id) === targetId);
    if (!isPurchasable(variant ? variant.stock : product.stock)) continue;
    if (!best || percent > best.percent) best = { targetId, label: variant?.label || '', was, now: price, percent };
  }
  if (!best) return null;
  const { percent: _percent, ...drop } = best;
  return drop;
}
