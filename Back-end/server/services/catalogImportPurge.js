/**
 * Cache purge after a bulk product import (audit 2026-12-21).
 *
 * Every admin product write purges Redis + Cloudflare (invalidateCache) and the
 * Next.js tags (revalidateFrontendTags). The WooCommerce brand import and the
 * WordPress→Mongo sync wrote products with neither, so an imported price or stock
 * label sat behind the caches until their TTL. Both now call this once at the end
 * of a run — one purge per run, not one per product.
 *
 * Best effort by design, like every other purge here: invalidateCache logs and
 * reports its own failures, and the revalidator is a no-op when unconfigured.
 */
import { invalidateCache } from '../middleware/cacheMiddleware.js';
import { productBulkTags, categoryTags } from '../utils/nextTags.js';
import { revalidateFrontendTags } from './frontendRevalidator.js';

/**
 * @param {{ products?: Array<{slug?: string}>, categoriesChanged?: boolean, brandsChanged?: boolean }} changes
 * @returns {boolean} whether anything was purged
 */
export function purgeAfterProductImport({ products = [], categoriesChanged = false, brandsChanged = false } = {}) {
  if (!products.length && !categoriesChanged && !brandsChanged) return false;
  const patterns = ['products'];
  if (categoriesChanged) patterns.push('categories');
  if (brandsChanged) patterns.push('brands');
  invalidateCache(...patterns);
  const tags = productBulkTags(products);
  if (categoriesChanged) tags.push(...categoryTags(null));
  const warn = (err) => console.warn('[ImportPurge] frontend revalidation failed:', err?.message);
  try {
    const pending = revalidateFrontendTags(tags);
    if (pending && typeof pending.catch === 'function') pending.catch(warn);
  } catch (err) {
    warn(err);
  }
  return true;
}

export default { purgeAfterProductImport };
