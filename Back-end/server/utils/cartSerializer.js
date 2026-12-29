/**
 * Cart response serializer.
 *
 * Every cart-returning endpoint sends its cart through here so the shape is
 * decided in ONE place. Two jobs:
 *
 *   1. Attach `metaContentId` per line — the catalogue id shared by the Meta
 *      catalogue and Google Merchant Center (utils/metaCatalogId.js). The order
 *      API has done this for a while (controllers/orderController.js); without
 *      it the cart/checkout ad events can only report an internal Mongo _id,
 *      which matches no catalogue offer while looking like it should.
 *
 *   2. Strip `wpId` from the populated product. It is an internal WooCommerce
 *      migration id that we populate ONLY to derive the content id, and it must
 *      never reach the client — same rule the order serializer follows.
 *
 *   3. Attach `priceChange` per line — `{ from, to }` when the catalogue price has
 *      moved since the line was added, else null (see linePriceChange below).
 *
 *   4. Attach `lineTotal` per line (price x quantity, in paise arithmetic) so no
 *      client multiplies money itself. The lines add up to `totalPrice`.
 *
 * `variants` is deliberately NOT stripped here (unlike the order serializer):
 * cart consumers already receive it and use it to render variant choices, so
 * removing it would be a breaking change for no benefit.
 */

import { contentIdForLineItem } from './metaCatalogId.js';
import { effectivePrice } from './productPrice.js';
import { fromPaise, toPaise } from './money.js';

/**
 * Has this line's catalogue price moved since it was put in the cart?
 *
 * `item.price` is the unit price stored when the line was added (or last had its
 * quantity changed). The cart TOTAL is always re-priced from the live catalogue, so a
 * price edit in between left the line showing the old figure under a total built from
 * the new one — lines that did not add up, and a shopper never told why.
 *
 * Decided HERE, on the server, from the same effectivePrice() the pricing service
 * charges with (variant-aware, honours an expired sale window). The browser only
 * prints `from` / `to`; it never compares or derives prices itself.
 *
 * Compares CATALOGUE price with CATALOGUE price on purpose: a festival offer or a
 * coupon is a discount on top, reported by the quote, and is not a "price change".
 *
 * Display only — nothing here is charged. Returns null when the price is unchanged or
 * cannot be resolved (unpopulated product, variant gone, no stored price): a line that
 * can no longer be bought is reported by the stock checks, not as a price change.
 *
 * @returns {{ from: number, to: number } | null}  rupees per unit
 */
export function linePriceChange(item, now = new Date()) {
  const product = item?.product;
  if (!product || typeof product !== 'object' || typeof item.price !== 'number') return null;

  let source = product;
  if (product.productType === 'variable') {
    source = (product.variants || []).find((v) => String(v._id) === String(item.variantId || ''));
    if (!source) return null;
  }
  if (typeof source.price !== 'number') return null;

  const current = effectivePrice(source, now);
  if (typeof current !== 'number' || toPaise(current) === toPaise(item.price)) return null;
  return { from: item.price, to: current };
}

/** Unit price x quantity for one line, in rupees; null when either is missing. */
function lineTotalOf(item) {
  if (typeof item?.price !== 'number' || typeof item?.quantity !== 'number') return null;
  return fromPaise(toPaise(item.price) * item.quantity);
}

/**
 * @param {object} cart  Mongoose Cart document (populated) or plain object
 * @returns {object}     plain object safe to send to the client
 */
export function serializeCart(cart) {
  if (!cart) return cart;

  const plain = typeof cart.toObject === 'function' ? cart.toObject() : cart;
  if (!Array.isArray(plain.items)) return plain;

  return {
    ...plain,
    items: plain.items.map((item) => {
      // A populated product is a plain object with its own _id; an UNpopulated
      // ref is a bare ObjectId (no `_id` property). Only the former can yield a
      // content id — deriving one from a bare ref would produce `ab_undefined`.
      const isPopulated = !!(item.product && typeof item.product === 'object' && item.product._id);
      if (!isPopulated) return { ...item, metaContentId: null, priceChange: null, lineTotal: lineTotalOf(item) };

      const metaContentId = contentIdForLineItem(item.product, item.variantId);
      const { wpId: _wpId, ...product } = item.product;
      return { ...item, product, metaContentId, priceChange: linePriceChange(item), lineTotal: lineTotalOf(item) };
    }),
  };
}

export default { serializeCart };
