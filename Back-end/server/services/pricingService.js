/**
 * Pricing service — the single source of truth for an order's money breakdown.
 *
 * Runs in two places with identical logic:
 *   1. POST /checkout/quote  → read-only preview so the UI can show discounts live.
 *   2. orderService.createOrder → authoritative recompute; client values are ignored.
 *
 * Stacking (locked product decision): at most ONE coupon, then karma points on top
 * of the remaining goods amount. All arithmetic is done in integer paise (see
 * utils/money.js) and converted back to rupees only at the edges, so the persisted
 * totalAmount reconciles exactly with the paise figure Razorpay charges.
 *
 * Coupon eligibility is REPORTED, not thrown: computeQuote returns `couponError`
 * (a buyer-facing reason) and applies no discount when a coupon is invalid. The
 * checkout path turns that into a hard 400 via assertCouponApplied(); the quote
 * path shows the reason inline. Karma never errors — it silently clamps to what the
 * balance, threshold and cap allow, and reports `karmaPointsUsed`.
 */

import productRepository from '../repositories/productRepository.js';
import couponRepository from '../repositories/couponRepository.js';
import couponUserUsageRepository from '../repositories/couponUserUsageRepository.js';
import campaignRepository from '../repositories/campaignRepository.js';
import campaignProductTierRepository from '../repositories/campaignProductTierRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import campaignService from './campaignService.js';
import { affiliateCouponGate } from './affiliateAttributionService.js';
import AppError from '../utils/AppError.js';
import { resolveVariantImage } from '../utils/variantImage.js';
import { STOCK_STATUS, isPurchasable } from '../utils/stockStatus.js';
import { getLoyaltyConfig } from './loyaltyConfigService.js';
import { toPaise, fromPaise, subtotalBeforeTax } from '../utils/money.js';
import { effectivePrice } from '../utils/productPrice.js';
import { CAMPAIGN_REASON } from '../config/campaign.js';
import { QR_REASON, QR_RULES, QR_STATUS, qrLadder } from '../config/qrCoupon.js';
import qrCouponRepository from '../repositories/qrCouponRepository.js';
import { resolveTier } from '../utils/campaignTiers.js';
import { resolveLinePercent, lineDiscountPaise, apportionCap } from '../utils/productTiers.js';
import { applyFestivalOffer, resolveFestivalSetting } from '../utils/festivalOffer.js';
import { isOfferLiveForPricing } from './festivalOfferService.js';
import { loadAccountType, B2B_NO_OFFERS_MESSAGE, B2B_OFFER_ERROR_CODE } from './customerTypeService.js';
import { BUYER_TYPES } from '../config/buyer.js';
import { canSell } from '../config/staff.js';
import { normalizeEmail, normalizePhone } from '../utils/identity.js';
import deliveryFeeService, { OFFER_ERROR } from './deliveryFeeService.js';

/** Shown when a delivery-dependent saving (free-delivery coupon) is tried before a PIN. */
export const PIN_REQUIRED_MESSAGE = 'Enter your delivery PIN code first to use this free-delivery coupon';

// Buyer-facing rejection reasons (the minimum is couponMinimumMessage: it names an amount).
const REASON = {
  INVALID: 'Invalid coupon code',
  INACTIVE: 'This coupon is no longer available',
  NOT_STARTED: 'This coupon is not yet active',
  EXPIRED: 'This coupon has expired',
  LIMIT: 'This coupon has reached its usage limit',
  PER_USER: 'You have already used this coupon',
  FIRST_ORDER: 'This coupon is valid on your first order only',
  LOGIN: 'Please log in to use this coupon',
  SCOPE: 'This coupon does not apply to the items in your cart',
  MAX: 'Your cart exceeds this coupon’s maximum value',
  WRONG_CUSTOMER: 'This coupon was made for a different mobile number',
};

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * The below-minimum refusal, naming THIS coupon's own minimum (owner's
 * wording, 2026-12-24). A coupon limited to some products measures only those, so it
 * says so: a ₹40,000 cart holding ₹10,000 of them would otherwise be told a falsehood.
 */
export const couponMinimumMessage = (minCartValue, limitedToSomeProducts = false) => (limitedToSomeProducts
  ? `This coupon is only for some products. You need to add at least ${rupees(minCartValue)} worth of those products to your cart to apply it.`
  : `You need to add items worth at least ${rupees(minCartValue)} to your cart to apply a coupon.`);

/** True when the coupon covers only certain products/categories/brands/vehicles. */
const isScoped = (appliesTo) => ['products', 'categories', 'brandSlugs', 'vehicles']
  .some((key) => appliesTo?.[key]?.length > 0);

class CouponRejected extends Error {
  /**
   * @param reason buyer-facing sentence, shown as-is
   * @param code   optional machine key for the CLASS of refusal. Only 'campaign' is
   *               emitted today, and it exists for one job: telling the cart that the
   *               applied code belongs to a campaign this customer cannot use, so the
   *               cart can quietly drop it instead of parking a red error under the
   *               promo box forever. That distinction cannot be recovered from `reason`
   *               — it is prose, and matching on prose breaks the day someone improves
   *               the wording.
   */
  constructor(reason, code = null) { super(reason); this.reason = reason; this.code = code; }
}

/** Refusals a campaign coupon can raise; see CouponRejected's `code`. */
const REJECTED_CAMPAIGN = 'campaign';

/**
 * The buyer typed a valid AFFILIATE code, but they have already had their one discount
 * from it. The discount is refused; the affiliate is still credited.
 *
 * ⚠️ This code is what makes the refusal SOFT. `assertCouponApplied` lets the order
 * through on it, and affiliateAttributionService still credits the affiliate at their
 * repeat rate. Every other refusal stays a hard 400 — a typo must never be silently
 * swallowed, or the buyer completes checkout believing they got money off.
 *
 * Emitted for the per-user cap (the live rule) and for `firstOrderOnly` (the rule
 * affiliate coupons used before the one-per-person migration; a coupon still carrying
 * it between deploy and migration must behave the same way).
 */
export const REJECTED_AFFILIATE_NO_DISCOUNT = 'affiliate_no_discount';

/*
  effectivePrice now lives in utils/productPrice.js and is re-exported here.

  campaignService needs it to advertise a product's campaign rate on the product page,
  and this module already imports campaignService — so keeping the definition here would
  have made a cycle. Re-exported so every existing import of it from this module keeps
  working untouched.
*/
export { effectivePrice };

/**
 * A quote as the browser may see it: without the priced `orderItems` (internal
 * scoping/pricing fields) and the raw delivery-fee block kept for the order snapshot.
 */
export function toPublicQuote(quote) {
  const { orderItems: _orderItems, deliveryFeeBlock: _block, salesSeller: _seller, ...publicQuote } = quote;
  return publicQuote;
}

/**
 * Resolve a variable product's selected variant. The single implementation of
 * "find the variant by id, ensure it exists and is purchasable" — shared by the
 * checkout recompute (priceItems) and add-to-cart (routes/cart.js) so the two can
 * never drift. Returns `{ variant }` on success, or `{ reason }` describing the
 * failure ('unselected' | 'missing' | 'out' | 'backorder'); callers format their
 * own buyer-facing message. `variant` is included on 'out'/'backorder' for labels.
 */
export function resolveVariant(product, rawVariantId) {
  const selectedId = rawVariantId != null ? String(rawVariantId) : '';
  if (!selectedId) return { reason: 'unselected' };
  const variant = (product.variants || []).find(v => String(v._id) === selectedId);
  if (!variant) return { reason: 'missing' };
  if (!isPurchasable(variant.stock)) {
    return { reason: variant.stock === STOCK_STATUS.BACKORDER ? 'backorder' : 'out', variant };
  }
  return { variant };
}

class PricingService {
  /**
   * Validate each item against the catalogue and re-price from the DB.
   * Returns priced line items (incl. categories/brandSlug for coupon scoping) and
   * the integer-paise subtotal. Pure read — pass a session to join a transaction.
   *
   * `options.festivalOffer` — apply the festival (Diwali) price offer when it is live.
   * OPT-IN on purpose: only the storefront path (computeQuote → /checkout/quote and
   * order creation) asks for it. The staff sales panel (salesOrderService) also calls
   * priceItems to read the CATALOGUE list price, and quotations / staff orders must not
   * change, so the default leaves every price exactly as it was before the offer existed.
   */
  async priceItems(items, session = null, { festivalOffer = false, preOrder = false, now = new Date() } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError('No order items provided', 400);
    }

    // Read the switch ONCE per cart, uncached (see festivalOfferService): an admin who
    // turns the offer off stops it being charged on the very next quote.
    const offerLive = festivalOffer ? await isOfferLiveForPricing(now, session) : false;
    // Σ (pre-offer unit price − offer unit price) × qty. Reported in `savings.festival`.
    let festivalSavingsPaise = 0;

    const orderItems = [];
    let subtotalPaise = 0;
    // What the buyer is ALREADY saving against MRP, before any coupon. Accumulated here
    // rather than stored per line: `Order.items[].listPrice` already exists and means
    // something else entirely (an offline sales-rep markdown), so reusing that name
    // would silently corrupt rep-discount reporting.
    let catalogSavingsPaise = 0;

    for (const item of items) {
      const product = await productRepository.findActiveById(item.product, session);
      if (!product) throw new AppError(`Product ${item.product} not found or not available`, 400);

      // Variable products: the price + stock come from the SELECTED variant, never
      // the parent. The client only sends a variantId; we resolve it against the DB
      // so a tampered/stale price can never be charged. A variable line with no or
      // an unknown variant is a hard error (the UI blocks add-to-cart until picked).
      let priceSource = product;              // what effectivePrice() reads
      let variantId = null;
      let variantLabel = null;
      let variantDoc = null;                  // for the image snapshot below
      if (product.productType === 'variable') {
        const { variant, reason } = resolveVariant(product, item.variantId);
        // `expose`: each of these names only the product the shopper is already looking
        // at, and each tells them the one thing that fixes it. Without it they reach the
        // buyer as "Something went wrong" — an actionable cart problem dressed as an outage.
        if (reason === 'unselected') throw new AppError(`Please select a variant for ${product.name}`, 400, { expose: true });
        if (reason === 'missing') throw new AppError(`Selected variant is no longer available for ${product.name}`, 400, { expose: true });
        // A pre-order (preOrderService) is the one sale of a model that is on backorder.
        if (reason && !(preOrder && reason === 'backorder')) throw new AppError(`${product.name} (${variant.label}) is out of stock`, 400, { expose: true });
        priceSource = variant;
        variantId = variant._id;
        variantLabel = variant.label;
        variantDoc = variant;
      } else if (product.stock === STOCK_STATUS.OUT) {
        throw new AppError(`${product.name} is out of stock`, 400, { expose: true });
      }

      const quantity = Math.max(1, parseInt(item.quantity, 10) || 1);
      // What the buyer would pay WITHOUT the festival offer — honours an expired sale
      // window (product or variant). Everything that existed before the offer reads this.
      const preOfferPrice = effectivePrice(priceSource);

      /*
        Is this line ALREADY discounted right now?

        Derived from `unitPrice`, which is effectivePrice() — NOT from a stored flag and
        not from the raw `price` field. A sale window that has closed reverts the charged
        price UP to originalPrice at the expiry instant, ahead of the cron sweep that
        normalizes the stored fields; reading a flag would keep calling that line "on
        sale" for as long as the sweep lagged, and cap its discount at 2% when it should
        have earned its full tier rate.

        Consumed by the product-tier ladder below. Deliberately not persisted onto the
        order: it is an input to the discount, and the discount itself is what gets
        snapshotted.
      */
      const listPrice = typeof priceSource.originalPrice === 'number' ? priceSource.originalPrice : null;
      // Existing catalogue sale only — computed from the PRE-offer price so the festival
      // offer does not change what campaign product tiers treat as "already on sale".
      const onSale = listPrice != null && listPrice > preOfferPrice;

      /*
        Festival (Diwali) price offer — an EXTRA discount on top of the current selling
        price (after any existing sale), tiered by that selling price. See
        utils/festivalOffer.js. When it applies, the LINE PRICE itself drops: coupons,
        karma, GST, refunds and the Razorpay amount all flow from `price` exactly as
        before, so no downstream maths has to learn about the offer. The offer is
        snapshotted on the line (`festivalOffer`) because orders are immutable records.
      */
      const offer = offerLive
        ? applyFestivalOffer({ unitPrice: preOfferPrice, setting: resolveFestivalSetting(product, variantId) })
        : null;
      const unitPrice = offer ? offer.finalPrice : preOfferPrice;

      orderItems.push({
        product: product._id,
        variantId,                       // null for simple products
        variantLabel,                    // e.g. "COROLLA ALTIS 1.8 P" — snapshotted for history
        quantity,
        price: unitPrice,                // always DB price, never client price
        name: product.name,
        /*
          The image is part of the snapshot, exactly like `name` and `price`.

          It used to be `images[0]` — the parent's first photo — so a shopper who
          bought the amber filter saw the black one in their cart, their
          confirmation email, their order history, their invoice, and on the pick
          slip the warehouse packs from. Every one of those is a place the order
          looks wrong to someone.

          Resolved once, here, at purchase time and then frozen: an order is an
          immutable financial record, so it must never be re-rendered from a live
          product whose photos may since have changed. A model with no photo of
          its own resolves to the product image, which is what its PDP shows.
        */
        image: resolveVariantImage(product, variantDoc)?.url,
        // Box inputs for the delivery-fee maths (services/deliveryFeeService.js).
        // Internal only: createOrder maps explicit fields, the quote strips orderItems.
        shipping: {
          shippingSize: product.shippingSize || null,
          listedSize: product.listedSize || null,
          shippingClass: product.shippingClass || null,
          packingFee: product.packingFee ?? null,
        },
        categories: product.categories || [],
        brandSlug: product.brandSlug || null,
        // For vehicle-scoped coupons only; orderService picks persisted fields, so
        // this never lands on the order.
        compatibleVehicles: product.compatibleVehicles || [],
        onSale,
        // Filled in by the product-tier ladder when one applies; 0 otherwise. This is
        // the figure refundMathService reads to refund a returned line at ITS OWN rate.
        discountPaise: 0,
        // M.R.P. while the line is on a catalogue sale, for the quote's "You save" display
        // only. Not persisted (orderService picks fields) and not named `listPrice`, which
        // already means a sales-rep markdown on Order.items.
        catalogMrp: onSale ? listPrice : null,
        // Festival offer snapshot, or null. Per unit, rupees. `basePrice` is the price
        // the % was taken from (= `priceBeforeOffer`, the selling price before Diwali).
        festivalOffer: offer
          ? {
            code: offer.code,
            percent: offer.percent,
            basePrice: offer.basePrice,
            priceBeforeOffer: preOfferPrice,
            discount: offer.discount,
          }
          : null,
      });
      subtotalPaise += toPaise(unitPrice) * quantity;
      if (onSale) catalogSavingsPaise += (toPaise(listPrice) - toPaise(preOfferPrice)) * quantity;
      if (offer) festivalSavingsPaise += (toPaise(preOfferPrice) - toPaise(unitPrice)) * quantity;
    }

    return { orderItems, subtotalPaise, catalogSavingsPaise, festivalSavingsPaise };
  }

  /** Does a priced line item fall within a coupon's appliesTo scope? */
  _itemInScope(item, appliesTo) {
    const products   = (appliesTo?.products   || []).map(String);
    const categories = (appliesTo?.categories || []).map(String);
    const brandSlugs = (appliesTo?.brandSlugs || []);
    const vehicles   = (appliesTo?.vehicles   || []).map(String);
    if (!products.length && !categories.length && !brandSlugs.length && !vehicles.length) return true; // whole-cart
    if (products.includes(String(item.product))) return true;
    if (item.brandSlug && brandSlugs.includes(item.brandSlug)) return true;
    if ((item.categories || []).some(c => categories.includes(String(c)))) return true;
    if ((item.compatibleVehicles || []).some(v => vehicles.includes(String(v?._id ?? v)))) return true;
    return false;
  }

  /**
   * Price a cart against a campaign's PER-PRODUCT tier ladder.
   *
   * The structural difference from the cart-value ladder: that one picks ONE rate for
   * the whole cart, this one picks a rate PER LINE, so a single cart can hold 3%, 5%,
   * 8%, 4% and 2% lines at once. Every figure is integer paise and the per-line parts
   * are returned alongside the total, because those parts are what gets persisted onto
   * the order — refundMathService needs to refund a returned line at ITS OWN rate, and
   * cannot re-derive it from a blended order-level total.
   *
   * Membership comes from materialized CampaignProductTier rows scoped to this campaign.
   * A line with no row is not an error: it means "everything else" and takes the default
   * tier. The sale ceiling is applied per line from the LIVE `onSale` computed in
   * priceItems, never from a stored flag.
   *
   * @returns {{ totalPaise: number, lines: Array }}
   */
  async _priceProductTiers(campaign, eligibleItems, session = null) {
    const assignments = await campaignProductTierRepository.findForProducts(
      campaign._id,
      eligibleItems.map(i => i.product),
      session,
    );

    const resolved = eligibleItems.map((item) => {
      const linePaise = toPaise(item.price) * item.quantity;
      const assigned = assignments.get(String(item.product))?.tierCode || null;
      const { percent, tierCode, label, onSaleCapped } =
        resolveLinePercent(campaign.productTiers, assigned, item.onSale);
      return {
        product: String(item.product),
        variantId: item.variantId ? String(item.variantId) : null,
        name: item.name,
        quantity: item.quantity,
        linePaise,
        tierCode,
        tierLabel: label,
        percent,
        alreadyOnSale: Boolean(item.onSale),
        onSaleCapped,
        discountPaise: lineDiscountPaise(linePaise, percent),
      };
    });

    /*
      The order-wide ceiling has to land on the LINES, not just on the total.

      Capping only the sum would leave the per-line figures adding up to more than the
      order's actual discount, and refundMathService would then refund each returned line
      at its uncapped rate — quietly refunding more than was ever charged once several
      lines came back. apportionCap distributes it proportionally to what each line
      earned, with the leftover paise handed out by largest remainder so the parts sum to
      the cap EXACTLY.
    */
    const capPaise = campaign.maxDiscountPerOrder ? toPaise(campaign.maxDiscountPerOrder) : null;
    if (capPaise != null) {
      const capped = apportionCap(resolved.map(l => l.discountPaise), capPaise);
      resolved.forEach((line, i) => { line.discountPaise = capped[i]; });
    }

    return {
      totalPaise: resolved.reduce((sum, l) => sum + l.discountPaise, 0),
      lines: resolved,
    };
  }

  /**
   * Resolve + validate a coupon against the cart. Returns the integer-paise GOODS
   * discount (percentage/fixed) and whether free shipping is granted. Throws
   * CouponRejected with a buyer-facing reason on any eligibility failure.
   */
  /**
   * @param {object} [buyer] - { email, phone } for the self-referral check on an
   *   affiliate coupon. Guests have no userId, so email/phone are the only keys that
   *   work for them; passing them here is what makes the guest path safe too.
   */
  async _evaluateCoupon(code, orderItems, userId, session, now = new Date(), buyer = null) {
    const coupon = await couponRepository.findByCode(String(code).trim().toUpperCase(), session);
    if (!coupon) throw new CouponRejected(REASON.INVALID);
    if (!coupon.isActive) throw new CouponRejected(REASON.INACTIVE);
    if (coupon.startsAt && now < coupon.startsAt) throw new CouponRejected(REASON.NOT_STARTED);
    if (coupon.expiresAt && now > coupon.expiresAt) throw new CouponRejected(REASON.EXPIRED);
    if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) throw new CouponRejected(REASON.LIMIT);

    /*
      ── QR coupon gate ─────────────────────────────────────────────────────────
      The code is guessable (name + phone digits + 3 digits), so the protection is the
      person: signed in, email CONFIRMED (anyone can register someone else's address;
      login does not check it), and exactly the email the coupon was made for.

      Order of messages (owner, 2026-12-24): a guest or an unconfirmed account on a
      cart below the minimum hears about the MINIMUM first, so "log in" / "confirm your
      email" is held in `qrHold` and raised right after that check. It tells a guesser
      nothing new: those refusals already set a real code apart from "Invalid coupon
      code". The wrong account is still refused at once: adding items cannot help it.
    */
    let qrHold = null;
    if (coupon.qrCampaign) {
      const campaign = await qrCouponRepository.campaignStatus(coupon.qrCampaign, session);
      if (!campaign || campaign.status === QR_STATUS.OFF) throw new CouponRejected(REASON.INACTIVE);
      const account = userId ? await userRepository.getCampaignIdentity(userId, session) : null;
      if (!account) {
        qrHold = QR_REASON.LOGIN;
      } else {
        if (!coupon.qrEmail || normalizeEmail(account.email) !== coupon.qrEmail) throw new CouponRejected(QR_REASON.WRONG_EMAIL);
        if (!account.isVerified) qrHold = QR_REASON.UNVERIFIED;
      }
    }

    // Eligible subset (for scoped coupons the discount + cart thresholds use only matching lines).
    const eligible = orderItems.filter(i => this._itemInScope(i, coupon.appliesTo));
    if (eligible.length === 0) throw new CouponRejected(REASON.SCOPE);
    const eligiblePaise = eligible.reduce((sum, i) => sum + toPaise(i.price) * i.quantity, 0);

    if (coupon.minCartValue && eligiblePaise < toPaise(coupon.minCartValue)) {
      throw new CouponRejected(couponMinimumMessage(coupon.minCartValue, isScoped(coupon.appliesTo)));
    }
    if (qrHold) throw new CouponRejected(qrHold);
    if (coupon.maxCartValue != null && eligiblePaise > toPaise(coupon.maxCartValue)) throw new CouponRejected(REASON.MAX);

    // ── Campaign gate (only for campaign-managed coupons) ──────────────────────
    // A campaign coupon carries an extra eligibility test (allowlist / verified email
    // / campaign window / redemption cap) AND takes its percentage from the campaign's
    // tier ladder for this cart value rather than the coupon's static `value`. Ordinary
    // coupons skip this entirely — `coupon.campaign` is null and nothing below changes.
    //
    // Runs BEFORE the generic per-user/first-order gates on purpose: a campaign coupon
    // sets usageLimitPerUser, so the generic gate below would otherwise answer a
    // logged-out visitor with "Please log in to use this coupon" — useless copy for
    // someone who has just scanned a QR code and needs telling WHICH email to use.
    let campaign = null;
    let campaignTier = null;
    let productTierPricing = null;
    if (coupon.campaign) {
      campaign = await campaignRepository.findById(coupon.campaign, session);
      const evaluated = await campaignService.evaluate(campaign, userId, eligiblePaise, session, now);
      if (evaluated.reason) throw new CouponRejected(evaluated.reason, REJECTED_CAMPAIGN);

      /*
        Two ladders, and a campaign carries exactly one (campaignService.assertValidConfig
        refuses both together — they price the same goods on different axes, so running
        them at once would stack two discounts).

        The presence of a product-tier ladder IS the switch. Nothing changes for any
        existing campaign: `productTiers` is undefined on every one of them, so this
        branch is unreachable until an operator configures a ladder and assigns products.
        That is a better gate than an env flag, which would have to be remembered,
        deployed, and eventually removed.
      */
      if (campaign.productTiers?.length) {
        productTierPricing = await this._priceProductTiers(campaign, eligible, session);
      } else {
        // Eligible, but this cart has not reached any tier yet — a distinct case from
        // being ineligible, and the only place it is a hard rejection is here, where we
        // are being asked to price an actual discount.
        /*
          Deliberately NOT tagged as a campaign refusal, unlike every other rejection in
          this block. The customer IS eligible — their cart simply has not reached a
          rung yet — so tagging it would have the cart drop the coupon while the
          auto-apply, which keys on eligibility, immediately put it back: an apply/remove
          loop for as long as the cart sat below the threshold.

          Leaving it untagged keeps the coupon applied and the honest, actionable message
          on screen ("add more to your cart to unlock this offer"), which is what this
          refusal is for.
        */
        if (!evaluated.tier) throw new CouponRejected(CAMPAIGN_REASON.NO_TIER);
        campaignTier = evaluated.tier;
      }
    }

    /*
      ── Affiliate gate (only for affiliate-managed coupons) ────────────────────
      An affiliate coupon carries two extra tests: the owning affiliate must still be
      ACTIVE, and the buyer must not be the affiliate themselves.

      ⚠️ Self-referral is blocked HERE, on the pricing path, not only when commission is
      computed. Blocking just the commission would still leave the affiliate a permanent
      private discount on their own account — the larger loss, and the one nobody
      notices. Rejecting the coupon closes both at once.

      Raised as an ordinary CouponRejected so it flows through the single money pipeline:
      computeQuote reports it inline on the cart and assertCouponApplied turns it into a
      hard 400 at checkout. Ordinary coupons skip this entirely — `coupon.affiliate` is
      null and nothing below changes.
    */
    /*
      ── Salesman coupon gate (only for coupons a GTM salesperson made) ─────────
      The seller must still be an active GTM seller: a resigned or moved salesperson's
      unused coupons stop working, the same way suspending an affiliate stops theirs.
      The seller is reported back so the order can snapshot who sold it.
    */
    let seller = null;
    if (coupon.salesUser) {
      seller = await userRepository.getSellerIdentity(coupon.salesUser, session);
      if (!seller || !canSell(seller)) throw new CouponRejected(REASON.INACTIVE);
    }

    /*
      ── One customer only (salesman coupon tied to a phone) ─────────────────────
      The order's phone OR the signed-in account's phone must be the number the
      salesperson made it for. While the cart is being priced we may know neither
      yet (a guest before the address step) — then it passes for now; when the
      ORDER is placed (buyer.placingOrder) a match is required, so "no phone to
      compare" can never slip through.
    */
    if (coupon.salesCustomer?.phone) {
      const known = [normalizePhone(buyer?.phone ? String(buyer.phone) : null)];
      if (userId) {
        const account = await userRepository.getPhone(userId, session);
        known.push(normalizePhone(account?.phone ? String(account.phone) : null));
      }
      const have = known.filter(Boolean);
      if (!have.includes(coupon.salesCustomer.phone) && (have.length > 0 || buyer?.placingOrder)) {
        throw new CouponRejected(REASON.WRONG_CUSTOMER);
      }
    }

    if (coupon.affiliate) {
      const veto = await affiliateCouponGate(
        coupon,
        { userId, email: buyer?.email, phone: buyer?.phone },
        session,
      );
      if (veto) throw new CouponRejected(veto);
    }

    // First-order-only and per-user limits require an identified user.
    if (coupon.firstOrderOnly || coupon.usageLimitPerUser != null) {
      if (!userId) throw new CouponRejected(REASON.LOGIN);
    }
    if (coupon.firstOrderOnly) {
      const hasPriorOrder = await orderRepository.hasActiveOrder(userId, session);
      if (hasPriorOrder) {
        // An affiliate coupon still carrying the legacy flag refuses SOFTLY — see
        // REJECTED_AFFILIATE_NO_DISCOUNT. Ordinary coupons keep the hard refusal.
        throw new CouponRejected(
          REASON.FIRST_ORDER,
          coupon.affiliate ? REJECTED_AFFILIATE_NO_DISCOUNT : null,
        );
      }
    }
    if (coupon.usageLimitPerUser != null) {
      const usage = await couponUserUsageRepository.findByCouponUser(coupon._id, userId, session);
      if (usage && usage.count >= coupon.usageLimitPerUser) {
        /*
          Three different refusals share this branch, and the machine code is what tells
          them apart downstream:
            - a campaign coupon  → 'campaign', so the cart quietly drops it
            - an affiliate coupon → 'affiliate_no_discount', SOFT: the order proceeds
              without the discount and the affiliate is still credited
            - anything else      → no code, hard 400 as before
          Campaign wording says "offer", not "coupon", since the buyer never typed a
          code; it was applied for them.
        */
        if (coupon.campaign) {
          throw new CouponRejected(CAMPAIGN_REASON.ALREADY_USED, REJECTED_CAMPAIGN);
        }
        throw new CouponRejected(
          REASON.PER_USER,
          coupon.affiliate ? REJECTED_AFFILIATE_NO_DISCOUNT : null,
        );
      }
    }

    // ── Compute the discount in paise ──────────────────────────────────────────
    let goodsDiscountPaise = 0;
    let freeShipping = false;
    if (productTierPricing) {
      // Already capped and apportioned per line inside _priceProductTiers.
      goodsDiscountPaise = Math.min(productTierPricing.totalPaise, eligiblePaise);
    } else if (campaignTier) {
      // Already capped by the tier's own limit and the campaign ceiling, and clamped
      // to the eligible subtotal, inside resolveTier().
      goodsDiscountPaise = campaignTier.discountPaise;
    } else if (coupon.qrCampaign) {
      goodsDiscountPaise = resolveTier(qrLadder(), eligiblePaise)?.discountPaise || 0;
    } else if (coupon.type === 'percentage') {
      goodsDiscountPaise = Math.floor((eligiblePaise * coupon.value) / 100);
      if (coupon.maxDiscountAmount) goodsDiscountPaise = Math.min(goodsDiscountPaise, toPaise(coupon.maxDiscountAmount));
    } else if (coupon.type === 'fixed') {
      goodsDiscountPaise = Math.min(toPaise(coupon.value), eligiblePaise); // never exceed eligible subtotal
    } else if (coupon.type === 'free_shipping') {
      freeShipping = true;
    }

    return { coupon, goodsDiscountPaise, freeShipping, campaign, campaignTier, productTierPricing, seller };
  }

  /**
   * Full breakdown for a cart + optional coupon + requested karma points.
   *
   * @param {Object}  args
   * @param {Array}   args.items                [{ product, quantity }]
   * @param {string}  [args.couponCode]
   * @param {number}  [args.redeemKarmaPoints]  points the buyer wants to spend
   * @param {string}  [args.userId]
   * @param {string}  [args.deliveryPin]        delivery PIN (remote-area fee); absent on the cart
   * @param {boolean} [args.applyDeliveryFeeOffer] customer tapped "Apply Black Friday offer".
   *   Shipping is NEVER taken from the client: the fee block is computed here from the
   *   rate card (services/deliveryFeeService.js), or is 0 while fees are switched off.
   * @param {Object}  [args.session]            mongoose session (checkout path)
   * @param {Object}  [args.buyer]              { email, phone } — the self-referral keys
   *   for an affiliate coupon. Guests have no userId, so these are the only keys that
   *   identify them; passing them is what makes the guest path safe.
   * @param {string}  [args.referralCode]       the `ab_ref` cookie value, if any. Used
   *   ONLY to compute an advisory `suggestedCoupon`; it never prices anything by itself.
   * @returns full breakdown incl. priced `orderItems` for persistence.
   */
  async computeQuote({
    items, couponCode, redeemKarmaPoints = 0, userId = null,
    deliveryPin = null, applyDeliveryFeeOffer = false,
    session = null, buyer = null, referralCode = null, now = new Date(),
    orderBuyerType = null,
  }) {
    /*
      Business (B2B) buyers get no website offers — owner, 2026-11-30.
      Decided HERE, the one function every quote and every order goes through, so
      the cart, the checkout quote and the order recompute cannot disagree.

      The ACCOUNT type is read from the database, never from the request: a
      business account whose browser says "personal" is still business.
      `orderBuyerType` (the per-order "buying for a business" choice, or the
      resolved order buyer) can only make a buyer MORE restricted — it is OR'd in,
      so no client value can switch offers back on.

      What a business buyer still gets: the catalogue sale price (the price on the
      product page — everyone sees the same price). What they lose: coupons and
      campaigns, the referral suggestion, the festival (Diwali) extra discount,
      karma redemption, and the ₹0-delivery offer.
    */
    const accountType = userId ? await loadAccountType(userId, session) : BUYER_TYPES.INDIVIDUAL;
    const businessBuyer = accountType === BUYER_TYPES.ENTERPRISE || orderBuyerType === BUYER_TYPES.ENTERPRISE;
    if (businessBuyer) {
      redeemKarmaPoints = 0;
      applyDeliveryFeeOffer = false;
      referralCode = null;
    }

    const { orderItems, subtotalPaise, catalogSavingsPaise, festivalSavingsPaise } =
      await this.priceItems(items, session, { festivalOffer: !businessBuyer, now });

    // ── Coupon (reported, not thrown) ──────────────────────────────────────────
    let goodsCouponPaise = 0;
    let couponFreeShipping = false;
    let appliedCoupon = null;
    let salesSeller = null;
    let couponError = null;
    let couponErrorCode = null;
    let appliedCampaign = null;
    let allowKarma = true;
    let discountLines = null;
    if (couponCode && String(couponCode).trim() && businessBuyer) {
      // Reported like any refusal: shown inline on the quote, and a hard 400 at
      // order creation through assertCouponApplied (not the soft affiliate code).
      couponError = B2B_NO_OFFERS_MESSAGE;
      couponErrorCode = B2B_OFFER_ERROR_CODE;
    } else if (couponCode && String(couponCode).trim()) {
      try {
        const { coupon, goodsDiscountPaise, freeShipping, campaign, campaignTier, productTierPricing, seller } =
          await this._evaluateCoupon(couponCode, orderItems, userId, session, new Date(), buyer);
        goodsCouponPaise = goodsDiscountPaise;
        // Resolved against the delivery fees once they are known (below).
        couponFreeShipping = Boolean(freeShipping);
        // A QR coupon reports only the rupees: its rate is never shown to a customer.
        appliedCoupon = coupon.qrCampaign
          ? { code: coupon.code, type: 'fixed', value: fromPaise(goodsDiscountPaise) }
          : { code: coupon.code, type: coupon.type, value: coupon.value };
        if (coupon.qrCampaign && !QR_RULES.allowPoints) allowKarma = false;
        // A salesman coupon names its seller (attribution only — orderService snapshots it;
        // toPublicQuote keeps it off the browser).
        if (seller) salesSeller = { coupon: coupon._id, code: coupon.code, id: seller._id, name: seller.name || '' };
        /*
          Reported for EITHER ladder. This field is not merely display: orderService
          keys `_applyCampaign` off it, and that is what consumes the campaign's
          redemption slot and enforces `maxRedemptions`.

          Gating it on `campaignTier` alone therefore left a per-product campaign with
          no budget stop at all — redeemedCount stayed at 0 for ever, the cap never
          bound, and karma stacked on top of the offer because `allowKarma` was never
          cleared. For a PUBLIC campaign that cap is the only bound on the discount
          liability, which is exactly why assertPublishable refuses to launch an
          'everyone' campaign without one.

          The tier fields describe a rung of the CART-VALUE ladder and have no meaning
          under the per-product one, where each line carries its own rate — they are
          null there, and the per-line detail lives in `discountLines`.
        */
        if (campaign && (campaignTier || productTierPricing)) {
          appliedCampaign = {
            id: String(campaign._id),
            slug: campaign.slug,
            name: campaign.name,
            tierId: campaignTier?.tierId ?? null,
            tierLabel: campaignTier?.label ?? null,
            percent: campaignTier?.percent ?? null,
          };
          // A campaign percentage is not compounded with loyalty points unless the
          // campaign explicitly opts in — 20% off plus karma is a margin decision,
          // not a default.
          if (!campaign.allowKarmaStacking) allowKarma = false;
        }

        if (productTierPricing) {
          /*
            Stamp each line's OWN discount onto the item that gets persisted.

            This is the load-bearing half of the per-product scheme. refundMathService
            prorates Order.discount by line gross value, which is exact while every line
            shares one percentage and WRONG the moment they do not: return the 2% item
            from a cart that also held an 8% item and the refund comes back at the cart's
            blended rate. That is the same class of defect as the list-price over-refund
            fixed on 2026-08-03, and the only way to avoid re-deriving it later is to
            write down what each line was actually given, at the moment it was given.
          */
          const byKey = new Map(
            productTierPricing.lines.map(l => [`${l.product}|${l.variantId || ''}`, l])
          );
          for (const item of orderItems) {
            const line = byKey.get(`${String(item.product)}|${item.variantId ? String(item.variantId) : ''}`);
            item.discountPaise = line?.discountPaise || 0;
          }
          discountLines = productTierPricing.lines;
        }
      } catch (err) {
        if (err instanceof CouponRejected) { couponError = err.reason; couponErrorCode = err.code; }
        else throw err;
      }
    }

    /*
      ── Advisory referral suggestion ──────────────────────────────────────────
      When the buyer arrived on an affiliate's link but has typed no code, offer theirs.

      Three deliberate constraints:

        1. It NEVER auto-applies. A discount the customer did not ask for is still a
           coupon slot spent, and this cart may hold a better code they were about to
           type. The UI offers one tap; the buyer decides.
        2. The estimate is produced by _evaluateCoupon — the SAME function that would
           price it for real — so the number offered is the number they would get. A
           separate "roughly 8% of the subtotal" calculation would be a second money
           path, and would drift the first time a cap or a scope rule was added.
        3. Any rejection is swallowed. This is a suggestion: if their code would not
           apply to this cart, we simply do not suggest it. Surfacing an error for a
           code the buyer never entered would be noise they cannot act on.

      Skipped entirely when a coupon is already applied — there is only one slot, and
      nagging someone to swap the code they chose is not help.
    */
    let suggestedCoupon = null;
    if (!appliedCoupon && referralCode) {
      try {
        const { coupon, goodsDiscountPaise, freeShipping } =
          await this._evaluateCoupon(referralCode, orderItems, userId, session, new Date(), buyer);
        if (coupon.affiliate && (goodsDiscountPaise > 0 || freeShipping)) {
          suggestedCoupon = {
            code: coupon.code,
            estimatedDiscount: fromPaise(goodsDiscountPaise),
            freeShipping,
          };
        }
      } catch {
        // Not applicable to this cart. Say nothing.
      }
    }

    const amountAfterCouponPaise = subtotalPaise - goodsCouponPaise;

    // ── Karma (clamped, never errors) ──────────────────────────────────────────
    const cfg = await getLoyaltyConfig();
    const pointValuePaise = toPaise(cfg.pointValueInRupees);
    let karmaPointsUsed = 0;
    let karmaDiscountPaise = 0;
    let maxRedeemablePoints = 0;

    if (cfg.enabled && pointValuePaise > 0 && allowKarma && !businessBuyer) {
      const capByPercentPaise = Math.floor((amountAfterCouponPaise * cfg.redeemMaxPercent) / 100);
      const maxPointsByCap = Math.floor(capByPercentPaise / pointValuePaise);
      let balance = 0;
      if (userId) {
        const u = await userRepository.getKarma(userId, session);
        balance = u?.karmaPoints || 0;
      }
      maxRedeemablePoints = Math.max(0, Math.min(balance, maxPointsByCap));

      const requested = Math.max(0, parseInt(redeemKarmaPoints, 10) || 0);
      let used = Math.min(requested, maxRedeemablePoints);
      if (used < cfg.minRedeemPoints) used = 0;              // below threshold → no redemption
      karmaPointsUsed = used;
      karmaDiscountPaise = used * pointValuePaise;
    }

    // ── Delivery fees (server-computed; null while switched off) ───────────────
    // Insurance and the payment fee are a % of what the customer pays for the goods,
    // so this runs after coupon + karma. The Black Friday offer and a free-shipping
    // coupon each set the CHARGED fees to 0; the itemised lines stay for display.
    const deliveryFees = await deliveryFeeService.quoteDeliveryFees({
      orderItems,
      goodsPaise: amountAfterCouponPaise - karmaDiscountPaise,
      pin: deliveryPin,
      applyOffer: applyDeliveryFeeOffer,
      now,
      session,
    });
    /*
      PIN first (Sachin, 2026-11-20). A free-delivery coupon's whole value IS the
      delivery fees, and those are unknown until a PIN prices them — so, like the Black
      Friday offer, it is refused (reported here, a hard 400 at checkout through
      assertCouponApplied) rather than shown as "applied, ₹0 saved". ₹/% coupons do not
      depend on delivery and stay usable without a PIN. Only while fees are charged:
      with fees switched off there is nothing for the coupon to waive either way.
    */
    // A business buyer is not offered the ₹0-delivery offer at all, so no client
    // shows an "Apply" button the server would only ignore.
    if (businessBuyer && deliveryFees?.offer) {
      deliveryFees.offer = { ...deliveryFees.offer, available: false, applied: false };
    }
    if (couponFreeShipping && deliveryFees?.needsPin) {
      couponFreeShipping = false;
      appliedCoupon = null;
      couponError = PIN_REQUIRED_MESSAGE;
      couponErrorCode = OFFER_ERROR.PIN_REQUIRED;
    }
    const shippingPaise = deliveryFees ? deliveryFees.totalPaise : 0;
    const offerWaives = Boolean(deliveryFees?.offer.applied);
    const shippingWaivePaise = offerWaives || couponFreeShipping ? shippingPaise : 0;
    const effectiveShippingPaise = shippingPaise - shippingWaivePaise;

    // ── Totals ─────────────────────────────────────────────────────────────────
    let totalPaise = subtotalPaise - goodsCouponPaise - karmaDiscountPaise + effectiveShippingPaise;
    if (totalPaise <= 0) {
      // Pathological (e.g. 100% redeem cap, no shipping): trim karma so a positive total remains.
      const deficit = 1 - totalPaise; // paise needed to reach +1
      const trimmedPoints = Math.min(karmaPointsUsed, Math.ceil(deficit / pointValuePaise));
      karmaPointsUsed -= trimmedPoints;
      karmaDiscountPaise = karmaPointsUsed * pointValuePaise;
      totalPaise = subtotalPaise - goodsCouponPaise - karmaDiscountPaise + effectiveShippingPaise;
    }

    // Order.discount convention: goods-level discount only; shipping waiver is reflected in shippingCost.
    const discountPaise = goodsCouponPaise + karmaDiscountPaise;
    // GST is embedded in prices; tax is the portion of the net GOODS amount, for display only.
    const goodsNetPaise = subtotalPaise - goodsCouponPaise - karmaDiscountPaise;
    const taxPaise = Math.round(goodsNetPaise - goodsNetPaise / 1.18);

    return {
      subtotal: fromPaise(subtotalPaise),
      // What the summary's "Subtotal" row prints, so Subtotal − discounts + GST +
      // shipping = total. See utils/money.js subtotalBeforeTax.
      subtotalBeforeTax: subtotalBeforeTax(fromPaise(subtotalPaise), fromPaise(taxPaise)),
      couponDiscount: fromPaise(goodsCouponPaise),
      // A free-shipping COUPON waived the fees (the Black Friday offer is reported
      // in deliveryFees.offer instead, so the two are never confused on the order).
      freeShippingApplied: !offerWaives && shippingWaivePaise > 0,
      karmaDiscount: fromPaise(karmaDiscountPaise),
      discount: fromPaise(discountPaise),
      shippingCost: fromPaise(effectiveShippingPaise),
      // Itemised fees + Black Friday offer state; null while fees are switched off.
      deliveryFees: deliveryFees
        ? (({ totalPaise: _t, offer: { savingPaise: _s, ...offer }, ...rest }) => ({ ...rest, offer }))(deliveryFees)
        : null,
      // Internal: the raw block for the order snapshot (stripped from public quotes).
      deliveryFeeBlock: deliveryFees,
      tax: fromPaise(taxPaise),
      totalAmount: fromPaise(totalPaise),
      appliedCoupon,
      // Internal: the salesman coupon's seller, only while that coupon actually priced
      // this cart (stripped from public quotes by toPublicQuote).
      salesSeller: appliedCoupon ? salesSeller : null,
      appliedCampaign,
      /*
        Per-line breakdown — present only for a product-tier campaign, null otherwise.
        The cart renders it (which line earned what rate, which was capped because it was
        already on offer) and the savings popup reads its totals. The BROWSER never
        computes any of it: money is server-confirmed before the UI commits to it.
      */
      discountLines,
      /*
        What to celebrate, computed on the SERVER.

        `catalog` is what the buyer already saves against MRP before any code is typed;
        `coupon` and `karma` are what the code and their points added. The popup shows
        `total`, because that is the honest number — quoting only the coupon would
        under-sell a cart full of already-discounted goods, and quoting the catalogue
        saving as if the coupon caused it would be a lie.

        Sent as a resolved block rather than left to the browser to add up: the browser
        renders money, it never derives it.
      */
      savings: {
        catalog: fromPaise(catalogSavingsPaise),
        // The festival offer's extra saving beyond the existing sale price (0 when off).
        festival: fromPaise(festivalSavingsPaise),
        coupon: fromPaise(goodsCouponPaise),
        karma: fromPaise(karmaDiscountPaise),
        // Sachin's breakdown (2026-11-20): "Discount" = every goods saving above
        // (MRP − price, festival, coupon, karma); "Additional savings (delivery fees
        // waived)" = the fees the Black Friday offer or a free-delivery coupon zeroed.
        // 0 until a PIN prices the fees — nothing is shown that was not computed.
        discount: fromPaise(catalogSavingsPaise + festivalSavingsPaise + goodsCouponPaise + karmaDiscountPaise),
        deliveryFees: fromPaise(shippingWaivePaise),
        total: fromPaise(catalogSavingsPaise + festivalSavingsPaise + goodsCouponPaise + karmaDiscountPaise + shippingWaivePaise),
      },
      /*
        Every line as the server priced it: the unit price and the line total that
        `subtotal` is the sum of. The cart and checkout print THESE, not the price a
        line was stored with when it was added — that stored figure goes stale the
        moment the catalogue price is edited, which left lines that did not add up to
        the total. Display only; `orderItems` remains what an order is built from.
      */
      lines: orderItems.map((i) => ({
        product: String(i.product),
        variantId: i.variantId ? String(i.variantId) : null,
        quantity: i.quantity,
        unitPrice: i.price,
        lineTotal: fromPaise(toPaise(i.price) * i.quantity),
      })),
      /*
        Per-line festival offer, for the cart/checkout to render (original price, %,
        saving, offer price) — server-computed, never derived in the browser. Empty when
        the offer is off or no line qualified.
      */
      festivalOfferLines: orderItems
        .filter((i) => i.festivalOffer)
        .map((i) => ({
          product: String(i.product),
          variantId: i.variantId ? String(i.variantId) : null,
          quantity: i.quantity,
          percent: i.festivalOffer.percent,
          basePrice: i.festivalOffer.basePrice,
          priceBeforeOffer: i.festivalOffer.priceBeforeOffer,
          discount: i.festivalOffer.discount,
          finalPrice: i.price,
          mrp: i.catalogMrp,
        })),
      couponError,
      /*
        The machine key for that refusal, when there is one. Present so the cart can tell
        "this campaign coupon is no longer yours" — which it should silently drop — from
        "your cart fell below the minimum", which the customer can fix and must be told
        about. Null for every ordinary coupon rejection.
      */
      couponErrorCode,
      /*
        The affiliate discount available to this buyer but NOT applied — server-computed,
        offered, never imposed. Null unless they arrived on a referral link, typed no
        code, and that affiliate's coupon would actually discount this cart. The browser
        renders it and posts the code back through the ordinary apply path; it never
        derives the figure and never applies it silently.
      */
      suggestedCoupon,
      // The account type this quote was priced for, and whether offers applied —
      // so the checkout shows "Business account: offers are for personal customers"
      // from the SERVER's answer, never from what the browser believes.
      accountType,
      offersAllowed: !businessBuyer,
      karmaPointsUsed,
      karmaPointValue: cfg.pointValueInRupees,
      maxRedeemablePoints,
      orderItems
    };
  }

  /**
   * Checkout guard: turn a reported coupon rejection into a hard 400.
   *
   * ⚠️ ONE EXEMPTION, and it must stay exactly one.
   *
   * `affiliate_no_discount` means the buyer typed a real affiliate code and had already
   * spent their one discount from it. Blocking the sale there helps nobody: the customer
   * cannot fix it by editing their cart, and before this exemption existed they got an
   * error, had to delete the code, and retry — while the very same buyer arriving on the
   * affiliate's LINK sailed through and earned that affiliate full commission. The order
   * proceeds at full price and affiliateAttributionService still credits the affiliate.
   *
   * Everything else — invalid, expired, out of scope, below minimum — stays a hard 400.
   * A mistyped code that silently did nothing would let someone complete checkout
   * believing they had a discount they never got.
   */
  assertCouponApplied(quote, couponCode) {
    if (!couponCode || !String(couponCode).trim() || !quote.couponError) return;
    if (quote.couponErrorCode === REJECTED_AFFILIATE_NO_DISCOUNT) return;
    // Exposed: the quote already showed the buyer this same sentence, and the minimum
    // names an amount, so the exact-match whitelist in errorMiddleware cannot cover it.
    throw new AppError(quote.couponError, 400, { expose: true });
  }
}

const pricingService = new PricingService();
export default pricingService;
export { PricingService, REASON };
