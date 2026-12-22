import PartnerCart, { MAX_CART_LINES } from '../models/PartnerCart.js';

/** Carkart carts (models/PartnerCart.js). Data access only; rules live in services/supplierPortal/shop/cart.js. */
export { MAX_CART_LINES };

const partnerCartRepository = {
  find: async (accountId) => (await PartnerCart.findById(accountId).lean()) || { _id: accountId, rev: 0, items: [] },

  /** Replace the lines if nobody changed the cart since `rev`. @returns {Promise<object|null>} null = it changed */
  async replaceItems(accountId, rev, items) {
    try {
      return await PartnerCart.findOneAndUpdate(
        { _id: accountId, rev },
        { $set: { items }, $inc: { rev: 1 } },
        // Only a cart that does not exist yet (rev 0) may be created here.
        { new: true, runValidators: true, upsert: rev === 0 },
      ).lean();
    } catch (err) {
      if (err?.code === 11000) return null; // the first two adds raced: the loser re-reads
      throw err;
    }
  },
};

export default partnerCartRepository;
