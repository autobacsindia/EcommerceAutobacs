/**
 * Which products can be pre-ordered. Pure helpers.
 *
 * `Product.preOrder.enabled` is a deliberate, per-product choice made in the product
 * editor. Being "On Backorder" is necessary but never enough: hundreds of products are
 * backorder and must keep their waiting list, not start taking 40% tokens.
 *
 * Whether customers may book at all is a separate switch (the storefront
 * `advance-booking` feature flag), checked by the booking API.
 */
import AppError from './AppError.js';
import { STOCK_STATUS } from './stockStatus.js';

const isOn = (v) => v === true || v === 'true';

/** Is any model of this product (or the product itself) on backorder? */
export function hasBackorderStock({ productType, stock, variants } = {}) {
  if (productType === 'variable') return (variants || []).some((v) => v.stock === STOCK_STATUS.BACKORDER);
  return stock === STOCK_STATUS.BACKORDER;
}

/**
 * Can this product (and, for a product sold in models, this model) be pre-ordered now?
 * A model that is back in stock is sold through the cart, never as a pre-order.
 */
export function isPreOrderable(product, variant = null) {
  if (!product || product.isActive !== true || product.preOrder?.enabled !== true) return false;
  if (product.productType === 'variable') return variant?.stock === STOCK_STATUS.BACKORDER;
  return product.stock === STOCK_STATUS.BACKORDER;
}

/**
 * Normalise `fields.preOrder` of a product save, in place. Absent = left as stored.
 * `current` is the stored product on an update, null on a create.
 * Switching it on is refused unless something is on backorder at a real price, so the
 * setting cannot sit unnoticed on an in-stock product and wake up later.
 */
export function applyPreOrderSetting(fields, current = null) {
  // The update goes to findByIdAndUpdate, where a dotted key is a path.
  for (const key of Object.keys(fields)) if (key.startsWith('preOrder.')) delete fields[key];
  if (!('preOrder' in fields)) return;

  const enabled = isOn(fields.preOrder?.enabled);
  fields.preOrder = { enabled };
  if (!enabled) return;

  const after = {
    productType: fields.productType ?? current?.productType,
    stock: fields.stock ?? current?.stock,
    variants: fields.variants ?? current?.variants,
    price: fields.price ?? current?.price,
  };
  if (!hasBackorderStock(after)) {
    throw new AppError('Pre-order can only be switched on for a product (or model) that is On Backorder.', 400, { expose: true });
  }
  if (!(Number(after.price) > 0)) {
    throw new AppError('Set a price before switching on pre-order: the 40% token is worked out from it.', 400, { expose: true });
  }
}
