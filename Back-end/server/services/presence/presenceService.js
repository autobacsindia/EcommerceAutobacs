/**
 * Live visitor counts: the rules around the Redis store (presenceStore.js) —
 * who may be counted, for which product, and which numbers may be shown.
 */
import mongoose from 'mongoose';
import productRepository from '../../repositories/productRepository.js';
import { isFeatureOn } from '../featureFlagService.js';
import { BEAT_SECONDS, LIVE_FLAG_KEY, minimumsToShow } from '../../config/livePresence.js';
import { recordBeat, recordLeave } from './presenceStore.js';
import { forgetViewers, viewersOf } from './productViewers.js';
import { forgetWeekly, weeklyFigure } from './weeklyVisitors.js';

/** Remember an async answer per key for a while; bounded, oldest entry dropped first. */
function memoize(load, { ttlMs, max }) {
  const entries = new Map();
  const cached = (key, now = Date.now()) => {
    const hit = entries.get(key);
    if (hit && hit.until > now) return hit.value;
    const value = load(key);
    entries.delete(key);
    if (entries.size >= max) entries.delete(entries.keys().next().value);
    entries.set(key, { value, until: now + ttlMs });
    // A failed look-up is not an answer: ask again next time.
    value.catch(() => { if (entries.get(key)?.value === value) entries.delete(key); });
    return value;
  };
  cached.clear = () => entries.clear();
  return cached;
}

// A flipped switch reaches every replica within 10 s, without a Redis read per beat.
const switchedOn = memoize(() => isFeatureOn('storefront', LIVE_FLAG_KEY), { ttlMs: 10_000, max: 1 });
// One indexed _id look-up per product per replica every 10 minutes, not one per beat.
const isLiveProduct = memoize((id) => productRepository.isPublicProduct(id), { ttlMs: 600_000, max: 5000 });

export const isLiveCountOn = () => switchedOn('flag');

/** For tests. */
export const forgetCached = () => { switchedOn.clear(); isLiveProduct.clear(); forgetViewers(); forgetWeekly(); };

const isId = (value) => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value) && mongoose.isValidObjectId(value);

/** The product id when it is a product on sale on the website, else null. */
async function publicProductId(value) {
  if (!isId(value)) return null;
  const id = value.toLowerCase();
  return (await isLiveProduct(id)) ? id : null;
}

const shown = (count, minimum) => (count !== null && count >= minimum ? count : null);

/**
 * @param {{ id: string, replacesId?: string|null, productId?: unknown, leftProductId?: unknown }} visit
 * @returns {Promise<{ site: number|null, product: number|null, week: number|null, viewers: number|null, every: number }>}
 *   null = nothing to show (not on a product page, or fewer than the minimum).
 */
export async function beat({ id, replacesId = null, productId, leftProductId }) {
  const product = await publicProductId(productId);
  const counts = await recordBeat({
    id,
    replacesId,
    productId: product,
    // Only ever shortens an existing stay (XX), so it needs no product look-up.
    leftProductId: isId(leftProductId) ? leftProductId.toLowerCase() : null,
  });
  const minimum = minimumsToShow();
  const [week, viewers] = await Promise.all([weeklyFigure(), viewersOf(product)]);
  return {
    site: shown(counts.site, minimum.site),
    product: shown(counts.product, minimum.product),
    week,
    viewers,
    every: BEAT_SECONDS,
  };
}

export async function leave({ id, productId }) {
  await recordLeave({ id, productId: isId(productId) ? productId.toLowerCase() : null });
}
