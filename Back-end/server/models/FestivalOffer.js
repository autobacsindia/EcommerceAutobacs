import mongoose from 'mongoose';
import noLegacyWpUrlsPlugin from './plugins/noLegacyWpUrls.js';

/**
 * FestivalOffer — singleton switch for the festival (Diwali) tiered PRICE offer.
 *
 * Deliberately separate from FestivalTheme: that one is decoration and promises never
 * to touch money. This one changes what customers are charged, so it has its own
 * switch — the theme can stay on while the discount is switched off, instantly.
 *
 * Only the switch and the window live here. The tier percentages are code
 * (utils/festivalOffer.js) so a mistyped admin field can never misprice the catalogue.
 * Read by services/festivalOfferService.js.
 */
const FestivalOfferSchema = new mongoose.Schema({
  key: { type: String, default: 'default', unique: true, immutable: true },

  enabled: { type: Boolean, default: false },

  // Black Friday: offer customers a button that sets every delivery fee to ₹0
  // (services/deliveryFeeService.js). Its OWN switch, independent of `enabled` (the
  // % price discount), so the fee offer can run without a price discount and vice
  // versa. Shares the window below: the offer is live only between startsAt/endsAt.
  waiveDeliveryFees: { type: Boolean, default: false },

  // Window (stored UTC; the admin enters IST). Either end may be open.
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },

  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

  // Bumped by every per-product setting change. Part of the shopping-feed cache key,
  // so Google/Meta stop advertising a price the checkout no longer charges.
  productSettingsChangedAt: { type: Date, default: null },
}, { timestamps: true });

FestivalOfferSchema.plugin(noLegacyWpUrlsPlugin);

export default mongoose.model('FestivalOffer', FestivalOfferSchema);
