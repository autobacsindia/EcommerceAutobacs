/**
 * The Carkart cart (models/PartnerCart.js). A draft: products, models and quantities.
 * Every price is worked out here on each read; a client never sends one, and what is
 * finally charged comes from the quotation, not from this estimate.
 *
 * Setting a line to a quantity (not "add 1") makes a retried tap harmless.
 */
import carts, { MAX_CART_LINES } from '../../../repositories/partnerCartRepository.js';
import productRepository from '../../../repositories/productRepository.js';
import { MAX_BREAK_QTY, unitPriceFor } from '../../../utils/tradePrice.js';
import * as validate from '../validate.js';
import { isId, sellable } from './catalogue.js';
import { fail, notFound } from '../errors.js';

export const MAX_LINE_QTY = MAX_BREAK_QTY;
const TRIES = 5;

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const keyOf = (productId, variantId) => `${idOf(productId)}:${idOf(variantId)}`;

/** The cart's lines against today's catalogue. `state`: ok | out_of_stock | unavailable | ask_for_price */
export async function priceCart(cart) {
  const ids = [...new Set(cart.items.map((i) => idOf(i.product)))];
  const byId = new Map((ids.length ? await productRepository.findLiveWithTradePrice(ids) : []).map((p) => [idOf(p), p]));
  return cart.items.map((i) => {
    const product = byId.get(idOf(i.product));
    const s = product ? sellable(product, i.variantId) : null;
    const state = !s ? 'unavailable' : s.availability === 'out' ? 'out_of_stock' : !s.trade ? 'ask_for_price' : 'ok';
    const unit = s?.trade ? unitPriceFor(s.trade, i.quantity) : null;
    const next = s?.trade?.breaks.find((b) => b.minQty > i.quantity) || null;
    return {
      productId: idOf(i.product),
      variantId: i.variantId ? idOf(i.variantId) : null,
      name: s?.name || i.name,
      model: s?.model || null,
      image: s?.image || null,
      quantity: i.quantity,
      state,
      availability: s?.availability || 'out',
      unitPricePaise: unit,
      linePaise: unit == null ? null : unit * i.quantity,
      breaks: s?.trade?.breaks || [],
      // "Buy 10 or more for ₹900 each"
      nextBreak: next,
    };
  });
}

async function view(cart) {
  const lines = await priceCart(cart);
  const good = lines.filter((l) => l.state === 'ok');
  return {
    cart: {
      rev: cart.rev,
      lines,
      lineCount: lines.length,
      // An estimate of the lines that can be sent. The quotation has the final prices.
      subtotalPaise: good.reduce((sum, l) => sum + l.linePaise, 0),
      canSend: lines.length > 0 && good.length === lines.length,
    },
  };
}

export const load = (accountId) => carts.find(accountId);
export const get = async (accountId) => view(await load(accountId));

/** Change the lines from the latest cart, trying again if another phone changed it first. */
async function change(accountId, fn) {
  for (let i = 0; i < TRIES; i += 1) {
    const cart = await carts.find(accountId);
    const items = await fn(cart.items);
    if (!items) return cart;
    const saved = await carts.replaceItems(accountId, cart.rev, items);
    if (saved) return saved;
  }
  throw fail(409, 'CART_BUSY', 'Your cart changed at the same time. Try again.');
}

/** PUT /shop/cart/items { productId, variantId?, quantity } — quantity 0 removes the line. */
export async function setItem(accountId, body) {
  validate.onlyKeys(body, ['productId', 'variantId', 'quantity']);
  const { productId } = body;
  const variantId = body.variantId ?? null;
  if (!isId(productId)) throw fail(400, 'INVALID_FIELD', 'Choose a product.', { field: 'productId' });
  if (variantId !== null && !isId(variantId)) throw fail(400, 'INVALID_FIELD', 'Choose a model.', { field: 'variantId' });
  const quantity = validate.int(body.quantity, 'quantity', { min: 0, max: MAX_LINE_QTY });
  const key = keyOf(productId, variantId);
  const same = (i) => keyOf(i.product, i.variantId) === key;

  if (quantity === 0) return view(await change(accountId, (items) => (items.some(same) ? items.filter((i) => !same(i)) : null)));

  const [product] = await productRepository.findLiveWithTradePrice([productId]);
  if (!product) throw notFound();
  const s = sellable(product, variantId);
  if (!s) throw fail(400, 'CHOOSE_MODEL', variantId ? 'That model is no longer sold.' : 'Choose a model first.', { field: 'variantId' });
  if (s.availability === 'out') throw fail(409, 'OUT_OF_STOCK', `${s.name} is out of stock.`);
  if (!s.trade) throw fail(409, 'ASK_FOR_PRICE', `${s.name} has no trade price yet. Ask our sales team for a price.`);

  return view(await change(accountId, (items) => {
    if (items.some(same)) return items.map((i) => (same(i) ? { ...i, quantity, name: s.name } : i));
    if (items.length >= MAX_CART_LINES) throw fail(409, 'CART_FULL', `A cart can hold ${MAX_CART_LINES} products. Send this order first.`);
    return [...items, { product: productId, variantId, name: s.name, quantity }];
  }));
}

/** DELETE /shop/cart. With `rev`: only if the cart is still the one that was sent. */
export async function clear(accountId, { rev = null } = {}) {
  if (rev !== null) return carts.replaceItems(accountId, rev, []);
  return view(await change(accountId, (items) => (items.length ? [] : null)));
}

/**
 * Put past lines back into the cart at their old quantities ("order again"). Prices
 * are today's. Lines that cannot be bought now are left out and named.
 * @param {Array<{ product, variantId, name, quantity }>} wanted
 */
export async function putBack(accountId, wanted) {
  const usable = wanted.filter((w) => w.product);
  const ids = [...new Set(usable.map((w) => idOf(w.product)))];
  const byId = new Map((ids.length ? await productRepository.findLiveWithTradePrice(ids) : []).map((p) => [idOf(p), p]));
  let skipped = [];
  const saved = await change(accountId, (items) => {
    skipped = [];
    const next = new Map(items.map((i) => [keyOf(i.product, i.variantId), i]));
    for (const w of wanted) {
      const p = byId.get(idOf(w.product));
      const s = p ? sellable(p, w.variantId) : null;
      const key = keyOf(w.product, w.variantId);
      const reason = !s ? 'unavailable' : s.availability === 'out' ? 'out_of_stock' : !s.trade ? 'ask_for_price'
        : !next.has(key) && next.size >= MAX_CART_LINES ? 'cart_full' : null;
      if (reason) skipped.push({ name: w.name, reason });
      else next.set(key, { product: w.product, variantId: w.variantId || null, name: s.name, quantity: Math.min(w.quantity, MAX_LINE_QTY) });
    }
    return [...next.values()];
  });
  return { ...(await view(saved)), skipped };
}
