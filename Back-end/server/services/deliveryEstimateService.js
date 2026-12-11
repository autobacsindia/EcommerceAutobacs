/**
 * Delivery estimate per product, for the product page and the listing cards
 * ("Nothing Extra", 2026-11-23). The rule lives in utils/deliveryWindow.js; this
 * only loads what it needs. Display only: nothing here prices or commits anything.
 */
import productRepository from '../repositories/productRepository.js';
import { getCategoryIndex } from './deliveryFeeService.js';
import { classFromCategorySlugs, slugsWithAncestors } from '../utils/categoryShippingClass.js';
import { deliveryWindowFor, DELIVERY_WINDOWS } from '../utils/deliveryWindow.js';
import { customerOrderProgress } from '../utils/customerOrderProgress.js';

/** Mirrors MAX_DELIVERY_ESTIMATE_IDS in Front-end/web/src/hooks/queries/useDeliveryEstimates.ts. */
export const MAX_DELIVERY_ESTIMATE_IDS = 60;

/**
 * @param {string[]} ids product ids (deduped, capped)
 * @returns {Promise<{ general: {minDays,maxDays}, products: Record<string, {minDays,maxDays,heavy}> }>}
 *   Unknown / inactive ids are simply absent; the caller shows nothing for them.
 */
export async function deliveryEstimates(ids) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).map((s) => String(s).trim()).filter(Boolean))]
    .slice(0, MAX_DELIVERY_ESTIMATE_IDS);
  const general = { ...DELIVERY_WINDOWS.general };
  if (!unique.length) return { general, products: {} };
  const [products, categoryIndex] = await Promise.all([
    productRepository.findDeliveryEstimateInputs(unique),
    getCategoryIndex(),
  ]);
  const out = {};
  for (const p of products) {
    out[String(p._id)] = deliveryWindowFor({
      shippingSize: p.shippingSize || null,
      listedSize: p.listedSize || null,
      shippingClass: p.shippingClass || null,
      categoryClass: classFromCategorySlugs(slugsWithAncestors(p.categories || [], categoryIndex)),
    });
  }
  return { general, products: out };
}

const PIN_RE = /^[1-9]\d{5}$/;

/**
 * The delivery estimate for one order, for the customer emails (pilot order #C969B00F
 * review, 2026-12-11). Same estimate the order page shows (utils/customerOrderProgress.js):
 * the courier's date once a parcel is on its way, else the delivery window counted from
 * the day the order was placed. The window's speed (general / heavy) comes from
 * deliveryEstimates() above — the one estimator — with the slowest item setting the pace.
 *
 * Honest by construction: returns null — and the email shows no date — when the order
 * has no valid delivery PIN, is already delivered, or any item cannot be timed (a
 * removed or unpublished product could be heavy, so guessing "general" could promise
 * too early). Never throws: an estimate is decoration and must not block an email.
 *
 * @param {object} order - the order (items[].product may be an id or a populated doc)
 * @returns {Promise<null | { kind: 'courier', day: string }
 *   | { kind: 'window', from: string, minDays: number, maxDays: number, heavy: boolean }>}
 */
export async function orderDeliveryEstimate(order) {
  try {
    if (!order || !PIN_RE.test(String(order.shippingAddress?.postalCode || '').trim())) return null;
    const estimate = customerOrderProgress(order)?.estimate || null;
    if (!estimate) return null;
    if (estimate.kind === 'courier') return estimate;

    const ids = [...new Set((order.items || [])
      .map((i) => String(i?.product?._id || i?.product || ''))
      .filter(Boolean))];
    if (!ids.length) return null;
    const { products } = await deliveryEstimates(ids);
    if (ids.some((id) => !products[id])) return null;
    const heavy = ids.some((id) => products[id].heavy);
    const w = heavy ? DELIVERY_WINDOWS.heavy : DELIVERY_WINDOWS.general;
    return { kind: 'window', from: estimate.from, minDays: w.minDays, maxDays: w.maxDays, heavy };
  } catch (err) {
    console.warn(`[DeliveryEstimate] order ${order?._id}: ${err?.message}`);
    return null;
  }
}

export default { deliveryEstimates, orderDeliveryEstimate, MAX_DELIVERY_ESTIMATE_IDS };
