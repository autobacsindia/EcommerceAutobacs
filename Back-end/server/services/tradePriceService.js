/**
 * Carkart trade prices: the only read and write path for Product.tradePricing in the
 * admin editor. Admin only (routes/products.js); the marketing team edits products but
 * does not see trade prices. Rules and validation: utils/tradePrice.js.
 */
import productRepository from '../repositories/productRepository.js';
import { invalidateCache } from '../middleware/cacheMiddleware.js';
import { revalidateFrontendTags } from './frontendRevalidator.js';
import auditLogger from './auditLogger.js';
import { productBulkTags } from '../utils/nextTags.js';
import AppError from '../utils/AppError.js';
import { shapeTradePricing, toStoredTradePricing, TradePriceError } from '../utils/tradePrice.js';

const fail = (message, status) => new AppError(message, status, { expose: true });

export async function getTradePrice(productId) {
  const product = await productRepository.findForTradePrice(productId);
  if (!product) throw fail('Product not found', 404);
  return shapeTradePricing(product);
}

export async function setTradePrice(req, productId, input) {
  const product = await productRepository.findForTradePrice(productId);
  if (!product) throw fail('Product not found', 404);

  let stored;
  try {
    stored = toStoredTradePricing(input, product);
  } catch (err) {
    if (err instanceof TradePriceError) throw fail(err.message, 400);
    throw err;
  }

  const before = shapeTradePricing(product);
  const after = shapeTradePricing({ ...product, tradePricing: stored });
  if (JSON.stringify(before) === JSON.stringify(after)) return { updated: false, tradePrice: after };

  const matched = await productRepository.setTradePricing(product, stored);
  if (!matched) throw fail('This product was changed just now. Reload the page and try again.', 409);

  // Nothing public carries a trade price, but this is a product write: purge like one.
  invalidateCache('products');
  revalidateFrontendTags(productBulkTags([product]));
  await auditLogger.logAction(req, 'TRADE_PRICE', 'Product', product._id, { name: product.name, from: before, to: after });

  return { updated: true, tradePrice: after };
}

export default { getTradePrice, setTradePrice };
