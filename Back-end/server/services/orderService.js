import mongoose from 'mongoose';
import orderRepository from '../repositories/orderRepository.js';
import cartRepository from '../repositories/cartRepository.js';
import couponRepository from '../repositories/couponRepository.js';
import couponRedemptionRepository from '../repositories/couponRedemptionRepository.js';
import qrCouponRepository from '../repositories/qrCouponRepository.js';
import couponUserUsageRepository from '../repositories/couponUserUsageRepository.js';
import campaignRepository from '../repositories/campaignRepository.js';
import campaignMemberRepository from '../repositories/campaignMemberRepository.js';
import karmaLedgerRepository from '../repositories/karmaLedgerRepository.js';
import userRepository from '../repositories/userRepository.js';
import pricingService from './pricingService.js';
import deliveryFeeService, { OFFER_ERROR, offerChoice } from './deliveryFeeService.js';
import { toPaise } from '../utils/money.js';
import { resolveAttribution } from './affiliateAttributionService.js';
import AppError from '../utils/AppError.js';
import { getOrderQueue } from '../queue/queues.js';
import { whatsappConsentFields } from '../utils/whatsappConsent.js';
import orderStatusService from './orderStatusService.js';
import razorpayService from './razorpayService.js';
import { claimFreeOrder, releaseFreeOrder, FREE_ORDER_CLAIM_SEC } from './freeOrderClaim.js';

// Same cart = same products, variants and quantities (the double-click test).
const cartKey = (items) => (items || [])
  .map((i) => `${String(i.product?._id ?? i.product)}|${i.variantId ? String(i.variantId) : ''}|${i.quantity}`)
  .sort()
  .join(',');

class OrderService {
  /**
   * Validate + re-price items from the DB. Thin wrapper kept for callers that only
   * need pricing; the authoritative discount maths lives in pricingService.
   */
  async validateAndPriceItems(items) {
    const { orderItems, subtotalPaise } = await pricingService.priceItems(items);
    return { orderItems, subtotal: Math.round(subtotalPaise) / 100 };
  }

  /**
   * Atomically apply a coupon to an order inside the caller's transaction.
   * Increments the global counter with a guarded $inc, enforces the per-user limit
   * via a guarded upsert, and writes the audit redemption. Throws (aborting the
   * transaction) if any limit was reached between quote time and commit.
   */
  async _applyCoupon(code, userId, order, couponDiscount, session, now = new Date()) {
    // Guarded global counter: only increments while under the limit (or unlimited).
    const coupon = await couponRepository.incrementUsageGuarded(code, now, session);
    if (!coupon) throw new AppError('This coupon has reached its usage limit', 400);

    // Per-user cap: guarded upsert; a duplicate-key from the unique {coupon,user}
    // index means the user is already at the cap.
    //
    // firstOrderOnly implies a cap of 1. _evaluateCoupon's prior-order count runs on a
    // snapshot read and so cannot serialize two concurrent checkouts by the same user —
    // neither transaction sees the other's uncommitted order, and they conflict on no
    // shared document. Routing firstOrderOnly through this counter gives them one, so
    // the loser aborts instead of both earning the discount.
    const perUserCap = coupon.usageLimitPerUser ?? (coupon.firstOrderOnly ? 1 : null);
    if (perUserCap != null) {
      try {
        await couponUserUsageRepository.incrementGuarded(coupon._id, userId, perUserCap, session);
      } catch (err) {
        if (err?.code === 11000) throw new AppError('You have already used this coupon', 400);
        throw err;
      }
    }

    await couponRedemptionRepository.create({
      coupon: coupon._id,
      user: userId,
      order: order._id,
      code: coupon.code,
      discountAmount: couponDiscount
    }, session);

    // A QR coupon's registration remembers its order, for the staff panels.
    if (coupon.qrCampaign) await qrCouponRepository.linkOrder(coupon._id, order._id, couponDiscount, session);
  }

  /**
   * Atomically consume a campaign redemption inside the caller's transaction.
   *
   * Two writes, in this order for a reason:
   *   1. the GUARDED global counter — the campaign's budget stop. A guarded $inc is the
   *      only thing that holds when two carts race for the last remaining slot; reading
   *      redeemedCount and comparing it would let both through. Failing here aborts the
   *      whole transaction, so no order exists for a redemption we could not reserve.
   *   2. the member's redemption record — reporting for the admin dashboard.
   *
   * "Once per customer" is NOT enforced here: that is the managed coupon's per-user
   * counter in _applyCoupon, which already runs in this same transaction against a
   * unique index. Duplicating the rule in two places would let the two disagree.
   */
  async _applyCampaign(appliedCampaign, userId, order, discountRupees, session) {
    const reserved = await campaignRepository.incrementRedemptionGuarded(
      appliedCampaign.id, discountRupees, session
    );
    if (!reserved) throw new AppError('This offer has been fully claimed', 400);

    // Email is passed so the member row can be found even when this buyer never hit
    // the eligibility endpoint (which is what normally links the account to the invite).
    const identity = await userRepository.getCampaignIdentity(userId, session);
    await campaignMemberRepository.markRedeemed(
      appliedCampaign.id, userId,
      { orderId: order._id, discountRupees, email: identity?.email },
      session
    );
  }

  /**
   * Atomically debit redeemed karma points inside the caller's transaction.
   * The guarded $gte filter prevents overdraw under concurrent checkouts.
   */
  async _redeemKarma(userId, points, order, session) {
    const updated = await userRepository.debitKarmaGuarded(userId, points, session);
    if (!updated) throw new AppError('Insufficient karma points', 400);

    await karmaLedgerRepository.create({
      user: userId,
      type: 'redeem',
      points: -points,
      balanceAfter: updated.karmaPoints,
      order: order._id,
      description: `Redeemed on order ${order._id}`
    }, session);
  }

  /**
   * Full order creation flow.
   *
   * Pricing + coupon/karma validation run OUTSIDE the transaction (pure reads).
   * The transaction then holds locks only for the writes: order insert, coupon
   * counter + audit, karma debit + ledger, and cart clear — all-or-nothing.
   *
   * @param {string|ObjectId} userId
   * @param {Array}  items            [{product, quantity}]
   * @param {Object} shippingAddress
   * @param {Object} orderData        raw request body (shippingCost, couponCode, redeemKarmaPoints)
   *                                  plus `buyer` / `legalAcceptance`, already
   *                                  validated by services/buyerService.js —
   *                                  this method does NOT re-derive them
   * @param {string} [paymentMethod]
   */
  async createOrder(userId, items, shippingAddress, orderData, paymentMethod) {
    // Delivery fees are computed by the server from the rate card — never from a
    // client-sent `shippingCost` (that field is ignored). The PIN comes from the
    // shipping address being saved on this order, so the remote-area fee always
    // matches where the parcel actually goes.
    const deliveryPin = shippingAddress?.postalCode ? String(shippingAddress.postalCode) : null;
    // true = customer applied it, false = removed it, absent = a live offer applies
    // by itself ("₹0 delivery means ₹0" for every client, not just the web checkout).
    const applyDeliveryFeeOffer = offerChoice(orderData.applyDeliveryFeeOffer);
    const couponCode = orderData.couponCode ? String(orderData.couponCode).trim().toUpperCase() : null;
    const redeemKarmaPoints = Math.max(0, parseInt(orderData.redeemKarmaPoints, 10) || 0);

    // Authoritative price breakdown — client-sent amounts are ignored entirely.
    const quote = await pricingService.computeQuote({
      items, couponCode, redeemKarmaPoints, userId, deliveryPin, applyDeliveryFeeOffer,
      // Self-referral keys for an affiliate coupon. A guest has no userId, so the
      // email/phone on the order are the only things that identify them.
      buyer: {
        email: orderData.guestEmail || orderData.email,
        phone: orderData.phone || shippingAddress?.phone || null,
        // The order itself: a salesman coupon tied to a customer's phone must match
        // a KNOWN phone here (pricingService), not merely "none to compare".
        placingOrder: true,
      },
      // The resolved order buyer (controllers/orderController.js — a business
      // account's order is always enterprise). Enterprise → no offers.
      orderBuyerType: orderData.buyer?.type || null,
    });
    /*
      Switched mid-checkout (owner 2026-11-30): accounts turned this customer into a
      business (or back) after the checkout page priced the cart. The checkout
      sends the account type it priced for; if the server now disagrees, refuse
      with 409 so the page re-quotes and shows the new total BEFORE any payment,
      instead of charging a total the customer was never shown. Absent (older
      clients: the phone app) → no check; the server's price still stands.
    */
    const seenType = typeof orderData.pricedAccountType === 'string' ? orderData.pricedAccountType : null;
    if (seenType && seenType !== quote.accountType) {
      throw new AppError(
        quote.accountType === 'enterprise'
          ? 'Your account is now a business account, so offers no longer apply. Please review your new total.'
          : 'Your account type changed. Please review your new total.',
        409,
        { expose: true },
      );
    }
    // An explicitly-supplied coupon that turned out invalid is a hard failure here.
    pricingService.assertCouponApplied(quote, couponCode);

    /*
      ₹0 orders (owner, pilot order 2026-12-17). Allowed ONLY when the server's own
      total is exactly ₹0 AND a coupon (or campaign) the server validated priced it —
      never a client number. No Razorpay: the order is confirmed below, inside the
      same transaction. The checkout must say it showed the customer ₹0
      (`confirmFreeOrder`); older clients (the phone app) keep the old refusal, since
      they would otherwise try to open a ₹0 payment.
    */
    const totalPaise = toPaise(quote.totalAmount);
    const freeWithCoupon = totalPaise === 0 && Boolean(quote.appliedCoupon || quote.appliedCampaign);
    if (totalPaise < 0 || (totalPaise === 0 && !freeWithCoupon)) {
      throw new AppError('Order total must be greater than zero', 400);
    }
    if (freeWithCoupon && orderData.confirmFreeOrder !== true) {
      throw new AppError('Your total is now ₹0. Please review your order and place it again.', 409, { expose: true });
    }

    /*
      The customer tapped "Apply Black Friday offer" but it is no longer live (the event
      ended or was switched off while they were checking out). Never silently charge
      the fees they were told were waived: refuse with 409 and the new total, so the
      checkout re-quotes and shows them the change before they pay.
    */
    if (quote.deliveryFeeBlock?.offer.error === OFFER_ERROR.ENDED) {
      throw new AppError(
        `The ₹0 delivery fees offer has ended. Delivery fees of ₹${quote.deliveryFeeBlock.total} now apply — please review your new total.`,
        409,
        { expose: true },
      );
    }
    // A fee block computed without a PIN would miss the remote-area fee.
    if (quote.deliveryFeeBlock && !quote.deliveryFeeBlock.pin) {
      throw new AppError('Please enter a valid 6-digit PIN code for delivery', 400, { expose: true });
    }

    const appliedCode = quote.appliedCoupon?.code || null;

    /*
      ── Affiliate attribution ───────────────────────────────────────────────────
      Resolved AFTER assertCouponApplied, so `appliedCode` is the code that genuinely
      priced this cart and is distinguishable from the code the buyer merely typed.
      Both are passed: they mean different things and earn different rates.

      The raw typed code is NOT trusted on its own — resolveAttribution re-reads the
      coupon server-side and re-runs the active-affiliate and self-referral guards, so
      naming an affiliate in the request body can never by itself credit one.

      Resolved BEFORE the transaction opens: it reads Affiliate/Coupon and COUNTS this
      buyer's prior orders, but writes nothing, so it has no business holding the money
      transaction open — a slow read inside `withTransaction` is how a write set stays
      locked longer than it needs to. Counting here also means the order being created
      is not yet counted, so a genuine first order correctly reads as a new customer.
    */
    const affiliateAttribution = await resolveAttribution({
      cookieCode: orderData.affiliateRefCookie || null,
      appliedCouponCode: appliedCode,
      /*
        The code the buyer TYPED, whether or not it priced the cart. Needed because a
        returning buyer has already spent their one discount from an affiliate's code,
        so it refuses softly (see pricingService.assertCouponApplied) and `appliedCode`
        is null — but they still deliberately named that affiliate, who is still paid.
        Safe to pass raw: resolveAttribution re-reads the coupon and re-runs the active
        and self-referral guards, so the body can name an affiliate but never credit one.
      */
      requestedCouponCode: couponCode,
      buyer: {
        userId,
        email: orderData.guestEmail || orderData.email,
        phone: orderData.phone,
      },
    });

    // ── ₹0 double-click guard ────────────────────────────────────────────────
    // One request per customer gets through; a second click gets the same order back.
    if (freeWithCoupon && !(await claimFreeOrder(userId))) {
      const since = new Date(Date.now() - 2 * FREE_ORDER_CLAIM_SEC * 1000);
      const recent = await orderRepository.findRecentFreeOrder(userId, since);
      if (recent && cartKey(recent.items) === cartKey(quote.orderItems)) return recent;
      throw new AppError('Your order is already being placed. Please wait a moment and check My Orders.', 409, { expose: true });
    }

    // ── Atomic transaction ───────────────────────────────────────────────────
    const session = await mongoose.startSession();
    let order;
    try {
      await session.withTransaction(async () => {
        order = await orderRepository.create(
          {
            user: userId,
            items: quote.orderItems.map(({ product, variantId, variantLabel, quantity, price, name, image, discountPaise, festivalOffer }) =>
              // `discountPaise` carries the line's OWN share of a per-product tier
              // discount, so a returned line can be refunded at its own rate rather than
              // the cart's blended average. 0 for every other pricing path.
              // `festivalOffer` snapshots the Diwali price offer the line was sold at
              // (already inside `price`); undefined when none applied.
              ({
                product, variantId, variantLabel, quantity, price, name, image,
                discountPaise: discountPaise || 0,
                ...(festivalOffer ? { festivalOffer } : {}),
              })),
            shippingAddress,
            subtotal: quote.subtotal,
            shippingCost: quote.shippingCost,
            ...(quote.deliveryFeeBlock && {
              deliveryFees: deliveryFeeService.toOrderSnapshot(quote.deliveryFeeBlock, toPaise(quote.shippingCost)),
            }),
            tax: quote.tax,
            ...(quote.savings && {
              savings: {
                discount: quote.savings.discount,
                deliveryFees: quote.savings.deliveryFees,
                total: quote.savings.total,
              },
            }),
            discount: quote.discount,
            couponCode: appliedCode,
            couponDiscount: quote.couponDiscount,
            karmaDiscount: quote.karmaDiscount,
            karmaPointsUsed: quote.karmaPointsUsed,
            totalAmount: quote.totalAmount,
            status: 'awaiting_payment',
            ...(paymentMethod && { paymentMethod }),
            ...(orderData.sessionId && { sessionId: orderData.sessionId }),
            ...(orderData.tracking && { tracking: orderData.tracking }),
            /*
              Spread conditionally, like `buyer` below: an unreferred order carries no
              empty subdoc and every pre-existing order stays shape-identical. The
              snapshot includes the commission RATE, which the ledger reads instead of
              the live affiliate — so changing someone's rate never reprices old orders.
            */
            ...(affiliateAttribution && { affiliate: affiliateAttribution }),
            /*
              A GTM salesman coupon priced this cart: snapshot who sold it. No money —
              the discount is already in `discount`. The order is credited to them
              (salesUser) only on the verified payment, in razorpayService.
            */
            ...(quote.salesSeller && {
              salesCoupon: {
                coupon: quote.salesSeller.coupon,
                code: quote.salesSeller.code,
                seller: quote.salesSeller.id,
                sellerName: quote.salesSeller.name,
              },
            }),
            // Buyer identity + legal acceptance are resolved by the CALLER via
            // services/buyerService.js and passed in already validated. They are
            // spread conditionally so an individual order carries no empty
            // subdoc, and so the ~1,500 pre-existing orders stay shape-identical.
            ...(orderData.buyer && { buyer: orderData.buyer }),
            ...(orderData.legalAcceptance && { legalAcceptance: orderData.legalAcceptance }),
            // The checkout's "order updates on WhatsApp" box. Consent, not money: it
            // decides only whether order updates also go by WhatsApp.
            ...whatsappConsentFields(orderData.whatsappOptIn, 'customer'),
            // The checkout's "order updates on email" box + address, validated by
            // the controller (utils/orderUpdatesEmail.js). Never read from the body.
            ...(orderData.orderUpdates || {}),
          },
          session
        );

        if (appliedCode) {
          await this._applyCoupon(appliedCode, userId, order, quote.couponDiscount, session);
        }
        if (quote.appliedCampaign) {
          await this._applyCampaign(quote.appliedCampaign, userId, order, quote.couponDiscount, session);
        }
        if (quote.karmaPointsUsed > 0) {
          await this._redeemKarma(userId, quote.karmaPointsUsed, order, session);
        }

        await cartRepository.clearCart(userId, session);

        // ₹0 with a coupon: nothing to pay, so the order is confirmed now, in this
        // same transaction. `paid` = nothing owed; paymentVerification stays unset
        // because no money arrived (reports and incentives never count it).
        if (freeWithCoupon) {
          order.paymentStatus = 'paid';
          order.freeCheckout = {
            coupon: appliedCode || quote.appliedCampaign?.code || undefined,
            confirmedAt: new Date(),
          };
          await orderRepository.save(order, session);
          const result = await orderStatusService.updateOrderStatus(order._id, 'processing', {
            userId: null,
            isAdmin: true,
            reason: 'free_with_coupon',
            notes: `Order total ₹0${order.freeCheckout.coupon ? ` with coupon ${order.freeCheckout.coupon}` : ''} — no payment needed.`,
            session,
          });
          if (!result.success) throw new Error(`Failed to confirm the ₹0 order: ${result.message}`);
        }
      });
    } catch (err) {
      // No order was made: let the customer try again at once.
      if (freeWithCoupon) await releaseFreeOrder(userId);
      throw err;
    } finally {
      await session.endSession();
    }

    if (freeWithCoupon) {
      // The same once-only follow-ups as a paid order (confirmation email + WhatsApp,
      // admin and team alerts, affiliate, Meta) — run here because no payment webhook
      // will ever arrive for this order. Once only: only this request created it.
      razorpayService._afterOrderPaid(order._id.toString());
      order = (await orderRepository.findById(order._id)) || order;
    }

    // ── Post-order background work (best-effort, transaction already committed) ──
    // The order confirmation + invoice email is NOT sent here — the order is still
    // `pending` until payment. It is enqueued on payment success (see
    // razorpayService.processPaymentSuccess → 'send-order-invoice').
    if (process.env.REDIS_URL) {
      const enqueueErr = (name, err) =>
        console.error(`[Queue] Failed to enqueue ${name}:`, err.message);

      getOrderQueue()
        .add('post-order-created', {
          orderId: order._id.toString(),
          userId:  userId.toString()
        })
        .catch(err => enqueueErr('post-order-created', err));
    }

    return order;
  }
}

export default new OrderService();
