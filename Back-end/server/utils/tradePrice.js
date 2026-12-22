/**
 * Carkart trade prices — our wholesale brand (owner, 2026-12-19): one trade price
 * per product, plus optional quantity breaks ("10 or more: ₹900 each"), set by an
 * admin. A product with models has one per model instead.
 *
 * Stored on Product.tradePricing, which is `select: false`: it is in no query result
 * unless a caller names it. Only two may: the admin editor (tradePriceService) and
 * the Carkart buyer API. It must never reach the website, a cache, search or a
 * warehouse-only partner (tests/tradePriceLeak.test.js).
 *
 * Pure: no database. Money comparisons are in integer paise.
 */
import { toPaise, fromPaise } from './money.js';

export const MAX_TRADE_BREAKS = 5;
export const MAX_BREAK_QTY = 10000;
const MAX_PRICE = 10000000;

export class TradePriceError extends Error {}
const refuse = (message) => { throw new TradePriceError(message); };

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const blank = (v) => v === undefined || v === null || v === '';

/** A rupee price from the editor: a number (or numeric text) with at most 2 decimals. */
function readPrice(raw, label) {
  const n = typeof raw === 'string' ? Number(raw.trim()) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 1 || n > MAX_PRICE) refuse(`${label}: enter a price of ₹1 or more.`);
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) refuse(`${label}: use at most two decimals.`);
  return fromPaise(toPaise(n));
}

/** The regular website price: what a trade price may never be above. */
const regularPrice = (source) => Math.max(Number(source?.price) || 0, Number(source?.originalPrice) || 0);

/**
 * One price + its breaks, checked. null = no trade price ("ask for price").
 * Breaks must go up in quantity and strictly down in price.
 */
function readEntry(input, source, label) {
  const rawBreaks = input?.breaks ?? [];
  if (!Array.isArray(rawBreaks)) refuse(`${label}: the quantity prices are not valid.`);
  if (blank(input?.price)) {
    if (rawBreaks.length) refuse(`${label}: set the trade price before adding quantity prices.`);
    return null;
  }
  const price = readPrice(input.price, label);
  const limit = regularPrice(source);
  if (toPaise(price) > toPaise(limit)) refuse(`${label}: the trade price can't be above the website price (₹${limit}).`);
  if (rawBreaks.length > MAX_TRADE_BREAKS) refuse(`${label}: at most ${MAX_TRADE_BREAKS} quantity prices.`);

  let lastQty = 1;
  let lastPrice = price;
  const breaks = rawBreaks.map((b) => {
    const minQty = Number(b?.minQty);
    if (!Number.isInteger(minQty) || minQty < 2 || minQty > MAX_BREAK_QTY) refuse(`${label}: a quantity must be a whole number from 2 to ${MAX_BREAK_QTY}.`);
    if (minQty <= lastQty) refuse(`${label}: list the quantities from low to high, each one once.`);
    const p = readPrice(b?.price, label);
    if (toPaise(p) >= toPaise(lastPrice)) refuse(`${label}: a bigger quantity must have a lower price.`);
    lastQty = minQty;
    lastPrice = p;
    return { minQty, price: p };
  });
  return { price, breaks };
}

/**
 * The editor's input → what is stored, or null to clear. Throws TradePriceError with
 * a sentence the admin can act on.
 * @param {{ price?, breaks?, variants?: Array<{ variantId, price?, breaks? }> }} input
 * @param {{ productType, price, originalPrice, variants }} product
 */
export function toStoredTradePricing(input, product) {
  const rows = input?.variants ?? [];
  if (!Array.isArray(rows)) refuse('The model list is not valid.');
  if (product.productType !== 'variable') {
    if (rows.length) refuse('This product has no models.');
    return readEntry(input, product, 'Trade price');
  }
  // A single price across models that sell at different prices would be wrong for some
  // of them, so a product with models is priced per model only.
  if (!blank(input?.price) || (input?.breaks || []).length) refuse('This product has models: set the trade price on each model.');
  const models = new Map((product.variants || []).map((v) => [idOf(v), v]));
  const seen = new Set();
  const variants = [];
  for (const row of rows) {
    const id = idOf(row?.variantId);
    const model = models.get(id);
    if (!model) refuse('A model was changed or removed. Reload the page and try again.');
    if (seen.has(id)) refuse('Each model can only be set once.');
    seen.add(id);
    const entry = readEntry(row, model, model.label || 'Model');
    if (entry) variants.push({ variantId: id, ...entry });
  }
  return variants.length ? { variants } : null;
}

const shapeEntry = (e) => ({ price: e.price, breaks: (e.breaks || []).map((b) => ({ minQty: b.minQty, price: b.price })) });

/** What the editor shows. Entries of deleted models are left out. */
export function shapeTradePricing(product) {
  const t = product?.tradePricing;
  if (product?.productType !== 'variable') {
    return { price: t?.price ?? null, breaks: t?.price != null ? shapeEntry(t).breaks : [], variants: [] };
  }
  const models = new Set((product.variants || []).map(idOf));
  return {
    price: null,
    breaks: [],
    variants: (t?.variants || []).filter((v) => models.has(idOf(v.variantId))).map((v) => ({ variantId: idOf(v.variantId), ...shapeEntry(v) })),
  };
}

/** The stored { price, breaks } for this product or model, or null = "ask for price". */
export function tradeEntryFor(product, variantId = null) {
  const t = product?.tradePricing;
  if (!t) return null;
  const entry = product.productType === 'variable'
    ? (t.variants || []).find((v) => variantId != null && idOf(v.variantId) === idOf(variantId))
    : t;
  return entry && Number(entry.price) >= 1 ? shapeEntry(entry) : null;
}

/**
 * What a Carkart buyer pays for one line's product or model, in paise. The website
 * price is the ceiling: if a sale takes it below the trade price, the buyer pays the
 * lower one, and quantity prices that no longer save anything are dropped.
 * @param {{ price, breaks }|null} entry  from tradeEntryFor
 * @param {number} websitePrice  today's website price in rupees (effectivePrice)
 * @returns {{ pricePaise: number, breaks: Array<{ minQty, pricePaise }> }|null}
 */
export function buyerTradePrice(entry, websitePrice) {
  const ceiling = toPaise(websitePrice);
  if (!entry || ceiling < 100) return null;
  const pricePaise = Math.min(toPaise(entry.price), ceiling);
  let last = pricePaise;
  const breaks = [];
  for (const b of entry.breaks) {
    const p = toPaise(b.price);
    if (p < last) { breaks.push({ minQty: b.minQty, pricePaise: p }); last = p; }
  }
  return { pricePaise, breaks };
}

/** The price of each unit when `quantity` are bought together. */
export function unitPriceFor(trade, quantity) {
  return trade.breaks.reduce((p, b) => (quantity >= b.minQty ? b.pricePaise : p), trade.pricePaise);
}
