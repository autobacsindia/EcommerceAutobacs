import ProductViewers, { PRODUCT_VIEWERS_ID } from '../models/ProductViewers.js';

/** The 28-day figures of every product: { throughDay, people: { [productId]: number } }, or null. */
export const readProductViewers = () =>
  ProductViewers.findById(PRODUCT_VIEWERS_ID).select('throughDay people').lean().maxTimeMS(3000);
