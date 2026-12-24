import mongoose from 'mongoose';
import { QR_RULES, QR_STATUS, QR_STATUSES } from '../config/qrCoupon.js';

/**
 * QrCampaign — one QR coupon campaign ("New Year Instagram QR").
 *
 * Separate from models/Campaign.js on purpose: every public Campaign endpoint publishes
 * its percentages, and QR percentages must never reach a customer. The discount maths is
 * shared (utils/campaignTiers.js) and the money path is the ordinary coupon.
 *
 * The printed QR holds only /q/<slug>. `destination` is where that sends people, so it
 * can change without reprinting; `slug` therefore never changes after creation.
 */
const QrCampaignSchema = new mongoose.Schema({
  slug: { type: String, required: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },   // staff-facing
  headline: { type: String, trim: true, maxlength: 90, default: '' },  // on the page
  status: { type: String, enum: QR_STATUSES, default: QR_STATUS.DRAFT },
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  // Budget stop: no more coupons after this many (a soft cap under a simultaneous burst).
  maxCoupons: { type: Number, min: 1, max: QR_RULES.highestMaxCoupons, default: QR_RULES.defaultMaxCoupons },
  // A path on our own site; null = the campaign's own page, /gift/<slug>.
  destination: { type: String, trim: true, maxlength: 200, default: null },
  // The "Generate coupon" button in the home page banner. Missing (older rows) means yes.
  showOnHome: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

QrCampaignSchema.index({ slug: 1 }, { unique: true, name: 'qrcampaign_slug_unique' });

export default mongoose.model('QrCampaign', QrCampaignSchema);
