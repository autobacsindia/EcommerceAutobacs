/**
 * Price + availability quick edit — the narrow write behind the RV Workspace
 * phone app's product screen (GET|PATCH /products/:id/price-stock).
 *
 * Why this exists beside PUT /products/:id: that route takes the WHOLE editor
 * form (multipart, gallery recompose, SEO, variants) and carries no version, so
 * it is last-write-wins. A phone that only wants to change a price must not be
 * able to clobber a description someone is editing on the web, and must not
 * silently overwrite a price a colleague changed a minute ago. So this write:
 *
 *   • touches ONLY price / originalPrice / stock (per model for a variable product);
 *   • is guarded by the `updatedAt` the caller read — a stale copy gets a 409;
 *   • is idempotent — a retry whose values are already stored is a 200 no-op,
 *     whatever `updatedAt` it carries (a lost response must not become a 409);
 *   • derives the variable-product aggregates (price/priceMin/priceMax/stock)
 *     with the same helper the editor uses, never from the client;
 *   • purges Redis + the Next.js data cache in the same operation, and audits
 *     every changed field with its before/after value.
 *
 * Availability stays the coarse admin-set status (utils/stockStatus.js). No
 * quantity is read or written here.
 */

import productRepository from '../repositories/productRepository.js';
import auditLogger from './auditLogger.js';
import AppError from '../utils/AppError.js';
import { STOCK_VALUES } from '../utils/stockStatus.js';
import { aggregateFromVariants } from '../utils/wcVariants.js';
import { invalidateCache } from '../middleware/cacheMiddleware.js';
import { revalidateFrontendTags } from './frontendRevalidator.js';
import { productTags } from '../utils/nextTags.js';

/** Upper bound on a single price — a typo guard (an extra zero or two), not a business rule. */
export const MAX_PRICE = 50_000_000;
/** A variable product carries ~15 models; this bounds the request, not the catalogue. */
export const MAX_VARIANT_PATCHES = 100;

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const numOrNull = (v) => (typeof v === 'number' ? v : null);

/** What the phone shows and edits. Money is exactly what is stored — nothing computed for display. */
function toView(p) {
  const variable = p.productType === 'variable';
  return {
    id: String(p._id),
    name: p.name,
    slug: p.slug,
    sku: p.sku ?? null,
    brand: p.brand ?? null,
    isActive: p.isActive === true,
    image: (p.images || []).find((i) => i.isPrimary)?.url ?? p.images?.[0]?.url ?? null,
    productType: variable ? 'variable' : 'simple',
    price: p.price,
    originalPrice: numOrNull(p.originalPrice),
    saleEndsAt: p.saleEndsAt ?? null,
    stock: p.stock,
    priceMin: numOrNull(p.priceMin),
    priceMax: numOrNull(p.priceMax),
    variants: variable
      ? (p.variants || []).map((v) => ({
          id: String(v._id),
          label: v.label,
          sku: v.sku ?? null,
          price: v.price,
          originalPrice: numOrNull(v.originalPrice),
          saleEndsAt: v.saleEndsAt ?? null,
          stock: v.stock,
        }))
      : [],
    stockOptions: STOCK_VALUES,
    updatedAt: p.updatedAt,
  };
}

function parsePrice(value, what) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw fail(`${what} must be a number, 0 or more`);
  }
  if (value > MAX_PRICE) throw fail(`${what} is too large`);
  // Paise precision at most; anything finer is a typo (float noise is tolerated).
  if (Math.abs(Math.round(value * 100) - value * 100) > 1e-6) {
    throw fail(`${what} can have at most two decimal places`);
  }
  return Math.round(value * 100) / 100;
}

/**
 * Validate one patch against the row it edits (a simple product, or one model)
 * and return the row's next money/stock values plus what changed.
 * Pure — no I/O.
 */
export function applyPatch(current, patch, { what }) {
  const next = {
    price: current.price,
    originalPrice: numOrNull(current.originalPrice),
    saleEndsAt: current.saleEndsAt ?? null,
    stock: current.stock,
  };

  if (has(patch, 'price')) next.price = parsePrice(patch.price, `${what} price`);

  if (has(patch, 'originalPrice')) {
    if (patch.originalPrice === null) {
      next.originalPrice = null;
      // A sale window with no markdown is meaningless (same rule as the editor).
      next.saleEndsAt = null;
    } else {
      next.originalPrice = parsePrice(patch.originalPrice, `${what} original price`);
      if (!(next.originalPrice > next.price)) {
        throw fail(`${what} original price must be higher than the price. Clear it if there is no discount.`);
      }
    }
  } else if (
    has(patch, 'price')
    && next.originalPrice !== null
    && next.originalPrice > current.price      // it is a real markdown today…
    && !(next.originalPrice > next.price)      // …and this price would erase it
  ) {
    throw fail(
      `${what} price is not below the original price (${next.originalPrice}). Change the original price too, or clear it.`,
    );
  }

  if (has(patch, 'stock')) {
    if (!STOCK_VALUES.includes(patch.stock)) throw fail(`${what} stock must be one of: ${STOCK_VALUES.join(', ')}`);
    next.stock = patch.stock;
  }

  const changes = [];
  for (const field of ['price', 'originalPrice', 'stock']) {
    const from = field === 'originalPrice' ? numOrNull(current.originalPrice) : current[field];
    if (from !== next[field]) changes.push({ field, from, to: next[field] });
  }
  const hadWindow = current.saleEndsAt != null;
  if (hadWindow && next.saleEndsAt === null) changes.push({ field: 'saleEndsAt', from: current.saleEndsAt, to: null });
  return { next, changes };
}

const ALLOWED_TOP = new Set(['updatedAt', 'price', 'originalPrice', 'stock', 'variants']);
const ALLOWED_VARIANT = new Set(['id', 'price', 'originalPrice', 'stock']);

function assertShape(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('Send the changes as an object');
  for (const key of Object.keys(body)) {
    // Loud, not ignored: a silently dropped field reads as "saved" on the phone.
    if (!ALLOWED_TOP.has(key)) throw fail(`"${key}" cannot be changed here`);
  }
  const at = new Date(body.updatedAt);
  if (typeof body.updatedAt !== 'string' || Number.isNaN(at.getTime())) {
    throw fail('updatedAt (the version you loaded) is required');
  }
  return at;
}

/** One product's price + availability, drafts included (staff working view). */
export async function getPriceStock(productId) {
  const product = await productRepository.findForPriceStock(productId);
  if (!product) throw fail('Product not found', 404);
  return { product: toView(product) };
}

/**
 * Apply a price/stock change.
 * @returns {{ product, changed: boolean }}
 */
export async function updatePriceStock(req, productId, body) {
  const expectedAt = assertShape(body);
  const product = await productRepository.findForPriceStock(productId);
  if (!product) throw fail('Product not found', 404);

  const variable = product.productType === 'variable';
  const changes = [];
  let set;

  if (variable) {
    if (has(body, 'price') || has(body, 'originalPrice') || has(body, 'stock')) {
      throw fail('This product has models. Change the price and stock on each model.');
    }
    const patches = body.variants;
    if (!Array.isArray(patches) || patches.length === 0) throw fail('Choose at least one model to change');
    if (patches.length > MAX_VARIANT_PATCHES) throw fail('Too many models in one request');

    const byId = new Map((product.variants || []).map((v) => [String(v._id), v]));
    const seen = new Set();
    const nextById = new Map();
    for (const patch of patches) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fail('Each model change must be an object');
      for (const key of Object.keys(patch)) {
        if (!ALLOWED_VARIANT.has(key)) throw fail(`"${key}" cannot be changed here`);
      }
      const id = String(patch.id ?? '');
      const current = byId.get(id);
      if (!current) throw fail('One of these models is no longer on the product. Reload and try again.', 409);
      if (seen.has(id)) throw fail('The same model was sent twice');
      seen.add(id);
      const { next, changes: rowChanges } = applyPatch(current, patch, { what: `"${current.label}"` });
      nextById.set(id, next);
      for (const c of rowChanges) changes.push({ variantId: id, label: current.label, ...c });
    }

    // The whole array is written (under the updatedAt guard below) rather than
    // positional `variants.$[x]` sets: the model's back-in-stock hook only looks
    // for a `variants` key in the update, so dotted paths would skip the emails.
    const variants = (product.variants || []).map((v) => {
      const next = nextById.get(String(v._id));
      return next ? { ...v, ...next } : v;
    });
    set = { variants, ...aggregateFromVariants(variants) };
  } else {
    if (has(body, 'variants')) throw fail('This product has no models');
    if (!has(body, 'price') && !has(body, 'originalPrice') && !has(body, 'stock')) {
      throw fail('Nothing to change');
    }
    const { next, changes: rowChanges } = applyPatch(product, body, { what: 'The' });
    changes.push(...rowChanges);
    set = {
      price: next.price,
      priceMin: next.price,
      priceMax: next.price,
      originalPrice: next.originalPrice,
      saleEndsAt: next.saleEndsAt,
      stock: next.stock,
    };
  }

  // Idempotent retry / "saved the same thing": nothing to write, nothing to audit,
  // and no 409 even if the product moved on for unrelated reasons.
  if (changes.length === 0) return { product: toView(product), changed: false };

  const stale = () => fail('Someone else changed this product. Reload it and make your change again.', 409);
  if (new Date(product.updatedAt).getTime() !== expectedAt.getTime()) throw stale();

  // Atomic: the filter carries the version we validated against, so a write that
  // lands between the read above and this update loses cleanly instead of merging.
  const updated = await productRepository.applyPriceStock(productId, product.updatedAt, set);
  if (!updated) throw stale();

  // Price and availability are the two fields that must never be left to TTL.
  invalidateCache('products');
  revalidateFrontendTags(productTags(updated));

  await auditLogger.logAction(req, 'UPDATE', 'Product', String(productId), { change: 'price_stock', changes });

  return { product: toView(updated), changed: true };
}
