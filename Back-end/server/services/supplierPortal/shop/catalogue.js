/**
 * Carkart shop: the live Autobacs catalogue as a bulk buyer sees it. Buyer role only
 * (routes/partnerShop.js), never cached.
 *
 * Search is the website's own search (SearchService): this only passes a short,
 * checked list of filters in and dresses the hits with the trade price. It has no
 * query of its own. The search is page based, so the cursor wraps the page number
 * and the filters it was made with.
 *
 * No trade price → `askForPrice: true` and no figure at all. The website price is
 * never sent, so the app cannot show it as a trade price by mistake.
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import SearchService from '../../searchService.js';
import productRepository from '../../../repositories/productRepository.js';
import { effectivePrice } from '../../../utils/productPrice.js';
import { isPurchasable, normalizeStockValue } from '../../../utils/stockStatus.js';
import { buyerTradePrice, tradeEntryFor } from '../../../utils/tradePrice.js';
import { formatFitYears } from '../../../utils/vehicleFitYears.js';
import { resolveVariantImage } from '../../../utils/variantImage.js';
import { fail, notFound } from '../errors.js';

export const PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
const MAX_PAGE = 100;
const SORTS = Object.freeze({ relevance: { sortBy: 'relevance' }, newest: { sortBy: 'createdAt', order: 'desc' }, name: { sortBy: 'name', order: 'asc' } });

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
export const isId = (v) => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v) && mongoose.isValidObjectId(v);

/** Coarse on purpose. "Backorder" cannot be bought here, so a buyer sees it as out. */
export const availabilityOf = (stock) => {
  const s = normalizeStockValue(stock);
  return isPurchasable(s) ? s : 'out';
};
const best = (list) => ['in', 'low'].find((s) => list.includes(s)) || 'out';

/**
 * One sellable thing: the product itself, or one of its models.
 * null when the model is missing or not named.
 */
export function sellable(product, variantId = null) {
  const variable = product.productType === 'variable';
  const model = variable ? (product.variants || []).find((v) => variantId && idOf(v) === idOf(variantId)) : null;
  if (variable ? !model : variantId) return null;
  const source = model || product;
  return {
    productId: idOf(product),
    variantId: model ? idOf(model) : null,
    name: product.name,
    model: model?.label || null,
    image: resolveVariantImage(product, model)?.url || null,
    availability: availabilityOf(source.stock),
    trade: buyerTradePrice(tradeEntryFor(product, variantId), effectivePrice(source)),
  };
}

const priceFields = (trade) => ({ askForPrice: !trade, pricePaise: trade?.pricePaise ?? null, breaks: trade?.breaks ?? [] });

function shapeProduct(p, { detail = false } = {}) {
  const base = { id: idOf(p), name: p.name, brand: p.brand || '', sku: p.sku || '', image: resolveVariantImage(p, null)?.url || null };
  let body;
  if (p.productType === 'variable') {
    const models = (p.variants || []).map((v) => {
      const s = sellable(p, v._id);
      return { id: s.variantId, name: s.model, sku: v.sku || '', image: s.image, availability: s.availability, ...priceFields(s.trade) };
    });
    const prices = models.filter((m) => !m.askForPrice).map((m) => m.pricePaise);
    body = {
      availability: best(models.map((m) => m.availability)),
      // The product line shows "from ₹X"; what is charged is always the model's own price.
      askForPrice: prices.length === 0,
      pricePaise: null,
      fromPricePaise: prices.length ? Math.min(...prices) : null,
      breaks: [],
      models,
    };
  } else {
    const s = sellable(p);
    body = { availability: s.availability, ...priceFields(s.trade), fromPricePaise: s.trade?.pricePaise ?? null, models: [] };
  }
  if (!detail) return { ...base, ...body };
  const years = new Map((p.vehicleFitYears || []).map((r) => [idOf(r.vehicle), formatFitYears(r)]));
  return {
    ...base,
    ...body,
    images: (p.images || []).map((i) => i.url).filter(Boolean).slice(0, 10),
    summary: p.shortDescription || '',
    specifications: (p.specifications || []).filter((s) => s.key && s.value).map((s) => ({ name: s.key, value: s.value })),
    inTheBox: p.packageContents || [],
    fits: (p.compatibleVehicles || []).filter((v) => v?.make).map((v) => ({ id: idOf(v), make: v.make, model: v.model, years: years.get(idOf(v)) || '' })),
  };
}

// ── cursor ───────────────────────────────────────────────────────────────────

const tagOf = (filters) => crypto.createHash('sha256').update(JSON.stringify(filters)).digest('base64url').slice(0, 10);
const encodeCursor = (page, tag) => Buffer.from(`${page}.${tag}`).toString('base64url');
/** A cursor from another search is refused, not reused: its page means nothing here. */
function decodeCursor(cursor, tag) {
  if (cursor === undefined || cursor === '') return 1;
  const m = typeof cursor === 'string' && cursor.length <= 60 ? /^(\d{1,3})\.([\w-]{10})$/.exec(Buffer.from(cursor, 'base64url').toString()) : null;
  const page = m ? Number(m[1]) : 0;
  if (!m || m[2] !== tag || page < 2 || page > MAX_PAGE) throw fail(400, 'BAD_CURSOR', 'Start this list again.');
  return page;
}

const text = (v, field, max) => {
  if (v === undefined) return '';
  if (typeof v !== 'string' || v.length > max) throw fail(400, 'INVALID_FIELD', `Check the ${field} filter.`, { field });
  return v.trim();
};

function readFilters(query) {
  const f = {
    q: text(query.q, 'q', 100),
    category: text(query.category, 'category', 120),
    brand: text(query.brand, 'brand', 200),
    vehicle: text(query.vehicle, 'vehicle', 24),
    inStock: query.inStock === 'true' ? 'true' : '',
    sort: text(query.sort, 'sort', 20) || 'relevance',
  };
  if (f.vehicle && !isId(f.vehicle)) throw fail(400, 'INVALID_FIELD', 'Check the vehicle filter.', { field: 'vehicle' });
  if (!Object.hasOwn(SORTS, f.sort)) throw fail(400, 'INVALID_FIELD', `sort must be one of: ${Object.keys(SORTS).join(', ')}.`, { field: 'sort' });
  return f;
}

/** GET /shop/products */
export async function list(query = {}) {
  const filters = readFilters(query);
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const tag = tagOf({ ...filters, limit });
  const page = decodeCursor(query.cursor, tag);
  const { sort, ...rest } = filters;
  const params = Object.fromEntries(Object.entries(rest).filter(([, v]) => v));
  const found = await SearchService.searchProducts({ ...params, ...SORTS[sort], page, limit });

  // The trade price is read from the products themselves, never from the search result.
  const ids = (found.products || []).map(idOf).filter(Boolean);
  const byId = new Map((ids.length ? await productRepository.findLiveWithTradePrice(ids) : []).map((p) => [idOf(p), p]));
  const more = found.pagination?.hasNext === true && page < MAX_PAGE;
  return {
    products: ids.map((id) => byId.get(id)).filter(Boolean).map((p) => shapeProduct(p)),
    total: found.pagination?.total ?? null,
    // Nothing matched everything typed, so these are close matches.
    closeMatches: found.relaxed === true,
    nextCursor: more ? encodeCursor(page + 1, tag) : null,
  };
}

/** GET /shop/products/:id */
export async function get(id) {
  if (!isId(id)) throw notFound();
  const [p] = await productRepository.findLiveWithTradePrice([id], { detail: true });
  if (!p) throw notFound();
  return shapeProduct(p, { detail: true });
}
