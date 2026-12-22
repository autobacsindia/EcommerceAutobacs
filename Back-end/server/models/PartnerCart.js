import mongoose from 'mongoose';

/**
 * A Carkart buyer's cart: a DRAFT of what they want, one per supplier account
 * (`_id` is the SupplierAccount id). It holds no price on purpose: every figure the
 * app shows is worked out by the server from today's trade price when it is read, and
 * again when the order is sent (services/supplierPortal/shop).
 *
 * `rev` goes up with every change. Writes are compare-and-set on it, and a sent order
 * empties the cart only at the `rev` it was made from.
 */
export const MAX_CART_LINES = 30; // the most lines a quotation holds (validators/staff.validator.js)

const PartnerCartSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount' },
    rev: { type: Number, default: 0 },
    items: {
      type: [new mongoose.Schema({
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
        // Name when added, so a product that later leaves the catalogue can still be named.
        name: { type: String, default: '', maxlength: 300 },
        quantity: { type: Number, required: true, min: 1 },
      }, { _id: false })],
      default: [],
      validate: (v) => v.length <= MAX_CART_LINES,
    },
  },
  { timestamps: true }
);

export default mongoose.models.PartnerCart || mongoose.model('PartnerCart', PartnerCartSchema);
