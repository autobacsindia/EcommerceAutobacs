import mongoose from 'mongoose';

/**
 * QrRegistration — one person who filled a QR campaign's form, and the coupon they got.
 *
 * The unique indexes ARE the rules: one coupon per email, ever, across all campaigns
 * (emailKey), and the phone rule from config/qrCoupon.js (phoneKey). Two simultaneous
 * submits both pass any read check, and only an index stops the second.
 * Production has autoIndex off, so they are built by scripts/create-qr-coupon-indexes.js,
 * and a campaign cannot go live until they exist (qrCouponService.assertCanGoLive).
 */
const QrRegistrationSchema = new mongoose.Schema({
  campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'QrCampaign', required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  phone: { type: String, required: true },  // 10 digits
  phoneKey: { type: String, required: true }, // config/qrCoupon.js phoneKeyOf()
  email: { type: String, required: true },  // lower-case, exactly as typed: the login must match it
  // The same inbox written differently (a.b+x@gmail.com = ab@gmail.com). Duplicate check only.
  emailKey: { type: String, required: true },
  source: { type: String, required: true },
  // Ticked the separate, optional "send me offers" box. The coupon never depends on it.
  promoOptIn: { type: Boolean, default: false },
  // Random id made by the form. A re-sent submit (lost reply, double tap) gets its own coupon back.
  requestId: { type: String, required: true },

  code: { type: String, required: true },
  coupon: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', required: true },
  expiresAt: { type: Date, required: true },

  // The latest order placed with the coupon, written inside the order's transaction. Kept
  // when a cancelled order hands the coupon back, so the history still shows it.
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  discount: { type: Number, default: null }, // rupees taken off that order
}, { timestamps: true });

QrRegistrationSchema.index({ emailKey: 1 }, { unique: true, name: 'qrreg_email_unique' });
QrRegistrationSchema.index({ phoneKey: 1 }, { unique: true, name: 'qrreg_phone_unique' });
QrRegistrationSchema.index({ campaign: 1, _id: -1 }, { name: 'qrreg_campaign_recent' });
QrRegistrationSchema.index({ coupon: 1 }, { unique: true, name: 'qrreg_coupon_unique' });

export default mongoose.model('QrRegistration', QrRegistrationSchema);
