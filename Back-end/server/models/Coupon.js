import mongoose from "mongoose";

/**
 * Coupon — admin-managed discount code.
 *
 * Pricing authority lives in services/pricingService.js; this model only stores
 * the rule. `usedCount` is a global atomic counter incremented inside the order
 * transaction with a guarded $inc, so a limited coupon can never be oversold under
 * concurrency. Per-user limits are enforced separately via the CouponUserUsage
 * counter (see that model) — counting redemptions is not atomic, a guarded counter is.
 *
 * visibility:
 *   public — listed at checkout (GET /coupons/available) for eligible carts.
 *   hidden — never listed; only applies when the customer types the exact code.
 */
const CouponSchema = new mongoose.Schema({
  // Stored uppercased + trimmed; matching is always case-insensitive on the uppercased form.
  code: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true
  },
  description: { type: String, trim: true },

  type: {
    type: String,
    enum: ["percentage", "fixed", "free_shipping"],
    required: true
  },
  // percentage: 0–100. fixed: rupee amount off. free_shipping: ignored.
  value: { type: Number, default: 0, min: 0 },
  // Caps the rupee discount for `percentage` coupons (e.g. "10% off, up to ₹500"). 0/null = uncapped.
  maxDiscountAmount: { type: Number, min: 0, default: null },

  visibility: {
    type: String,
    enum: ["public", "hidden"],
    default: "hidden"
  },

  // ── Conditions ("valid when…") — all optional, ANDed at apply time ──────────
  minCartValue: { type: Number, min: 0, default: 0 },        // eligible subtotal must be ≥ this
  maxCartValue: { type: Number, min: 0, default: null },     // optional upper bound
  startsAt: { type: Date, default: null },                   // not yet started → rejected
  expiresAt: { type: Date, default: null },                  // expired → rejected
  firstOrderOnly: { type: Boolean, default: false },         // buyer's first paid order only
  // Optional scope. When any array is non-empty the coupon only discounts matching
  // line items, and the min/max cart checks measure the matching subset.
  appliesTo: {
    categories: [{ type: mongoose.Schema.Types.ObjectId, ref: "Category" }],
    brandSlugs: [{ type: String, trim: true }],
    products: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
    // A line is in scope when its product is tagged compatible with ANY of these
    // vehicles (Product.compatibleVehicles). Read live at price time, so a product
    // tagged later is covered without editing the coupon — e.g. the Hilux owners'
    // card coupon targets the Hilux / Hilux Revo / Hilux Travo vehicles.
    vehicles: [{ type: mongoose.Schema.Types.ObjectId, ref: "Vehicle" }]
  },

  /**
   * Set when this coupon is MANAGED BY A CAMPAIGN (models/Campaign.js).
   *
   * Two effects, both in pricingService._evaluateCoupon:
   *   1. an extra eligibility gate — the campaign decides whether this buyer qualifies
   *      (allowlist / verified email / date window / redemption cap);
   *   2. the discount percentage comes from the campaign's TIER LADDER for the current
   *      cart value, not from this document's static `value`.
   *
   * The campaign owns the decisions; the coupon remains the money path, so
   * Order.discount, the invoice, and refundMathService keep reading one set of figures.
   * Do NOT hand-edit a campaign-managed coupon in the coupon admin — change the
   * campaign instead, or the two will disagree about what a buyer is owed.
   */
  campaign: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign", default: null },

  /**
   * Set when this coupon is MANAGED BY AN AFFILIATE (models/Affiliate.js).
   *
   * Same division of labour as `campaign` above: the affiliate owns the decisions
   * (rate, first-order-only, active/suspended), this coupon remains the money path.
   * Two effects, both in pricingService._evaluateCoupon:
   *   1. a self-referral gate — an affiliate may not use their own code, which has to
   *      be enforced HERE rather than only at commission time, or they keep a permanent
   *      private discount on their own account;
   *   2. the coupon is rejected outright unless the owning affiliate is `active`, so
   *      suspending someone stops their discount immediately and visibly.
   *
   * Unlike `campaign`, the discount percentage still comes from this document's `value`
   * — an affiliate has one flat buyer discount, not a cart-value tier ladder. Suspension
   * also flips `isActive`, so the rejection happens on the cheap path first.
   *
   * Do NOT hand-edit an affiliate-managed coupon in the coupon admin — change the
   * affiliate instead, or the two will disagree about what a buyer is owed.
   */
  affiliate: { type: mongoose.Schema.Types.ObjectId, ref: "Affiliate", default: null },

  /**
   * Set when a GTM SALESPERSON made this coupon for one customer
   * (services/salesCouponService.js): one-time, for the products they picked.
   *
   * The coupon is the money path like any other (pricingService validates it at
   * apply and again at checkout; the guarded usageLimit of 1 makes it single-use).
   * This field only says WHO sold it: the order that uses it snapshots the seller
   * (Order.salesCoupon), and on the verified payment the order is credited to them
   * (Order.salesUser) — the same credit admin's "Sold by" gives, so Roav Points and
   * sales counts follow without a second path. A seller who is no longer an active
   * GTM seller makes the coupon refuse (pricingService._evaluateCoupon).
   */
  salesUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  // The friendly name the salesperson typed ("Rahul's Diwali Gift"). Display only.
  salesName: { type: String, trim: true, maxlength: 60, default: null },
  /*
    The ONE customer a salesman coupon is for (owner 2026-12-22: linked by phone).
    pricingService refuses it on any other mobile number: the order's phone or the
    signed-in account's phone must match these last 10 digits.
  */
  salesCustomer: {
    type: new mongoose.Schema({
      phone: { type: String, required: true },
      name: { type: String, trim: true, maxlength: 80, default: '' },
    }, { _id: false }),
    default: undefined,
  },
  // Every time the salesperson shared it (history). Append-only, capped at 20.
  salesShares: {
    type: [new mongoose.Schema({
      channel: { type: String, enum: ['whatsapp', 'email', 'download', 'copy'], required: true },
      at: { type: Date, required: true },
    }, { _id: false })],
    default: undefined,
  },

  /*
    Set when a customer got this coupon from a QR campaign (services/qrCouponService.js).
    The rate comes from config/qrCoupon.js, not `value`, and pricingService accepts it
    only from an account whose VERIFIED email is `qrEmail`.
  */
  qrCampaign: { type: mongoose.Schema.Types.ObjectId, ref: "QrCampaign", default: undefined },
  qrEmail: { type: String, default: undefined },

  // ── Usage limits ────────────────────────────────────────────────────────────
  usageLimit: { type: Number, min: 0, default: null },        // global cap, null = unlimited
  usageLimitPerUser: { type: Number, min: 0, default: null }, // per-user cap, null = unlimited
  usedCount: { type: Number, default: 0, min: 0 },            // atomic global counter

  isActive: { type: Boolean, default: true }
}, { timestamps: true });

// Listing eligible public coupons + admin filtering.
CouponSchema.index({ isActive: 1, visibility: 1, expiresAt: 1 });
// Resolving "which affiliate owns the coupon that just priced this cart?" — read on
// the order-creation path for every affiliate-coded order. Sparse: only the small
// minority of coupons that belong to an affiliate carry the field.
CouponSchema.index({ affiliate: 1 }, { sparse: true });

/** True when the coupon's own active/date/limit gates pass (cart-independent checks). */
CouponSchema.methods.isCurrentlyValid = function (now = new Date()) {
  if (!this.isActive) return false;
  if (this.startsAt && now < this.startsAt) return false;
  if (this.expiresAt && now > this.expiresAt) return false;
  if (this.usageLimit != null && this.usedCount >= this.usageLimit) return false;
  return true;
};

export default mongoose.model("Coupon", CouponSchema);
