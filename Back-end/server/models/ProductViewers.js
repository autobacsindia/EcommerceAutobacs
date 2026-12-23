import mongoose from 'mongoose';

/**
 * How many people viewed each product over the last 28 days: REAL figures copied from
 * Google Analytics (Active users per product page) once a week by
 * scripts/import-product-viewers.js. Read by services/presence/productViewers.js.
 *
 * One document, replaced whole on every import, so figures of two different periods can
 * never mix. A fixed _id: no index beyond _id is needed.
 */
export const PRODUCT_VIEWERS_ID = 'last-28-days';

const productViewersSchema = new mongoose.Schema(
  {
    _id: { type: String, default: PRODUCT_VIEWERS_ID },
    /** Last day the figures cover, in India: YYYY-MM-DD. */
    throughDay: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    /** Product id → people. */
    people: { type: Map, of: Number, default: {} },
  },
  { timestamps: true, collection: 'productviewers' },
);

export default mongoose.models.ProductViewers || mongoose.model('ProductViewers', productViewersSchema);
