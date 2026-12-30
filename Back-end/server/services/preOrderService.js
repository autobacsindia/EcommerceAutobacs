/**
 * Pre-order bookings (Pre-Order Terms v1.0, owner approved 2026-12-30).
 *
 * ── BOOKING ─────────────────────────────────────────────────────────────────────
 *   1. The customer picks a product whose editor says it can be pre-ordered, gives the
 *      vehicle and address, and ticks the consent box.
 *   2. createBooking prices it HERE from the catalogue, snapshots everything they agreed
 *      to on a new order, and opens a Razorpay link for exactly 50%.
 *   3. The VERIFIED payment_link.paid webhook (or the reconciliation sweep replaying it)
 *      confirms the booking inside razorpayService.processPaymentPart. Nothing here, and
 *      nothing the browser says, ever confirms one.
 *
 * One product and one unit per booking, never through the cart; coupons do not apply.
 * The `advance-booking` switch gates new bookings only: turning it off never affects a
 * customer who has already paid.
 */
import AppError from '../utils/AppError.js';
import orderRepository from '../repositories/orderRepository.js';
import productRepository from '../repositories/productRepository.js';
import pricingService from './pricingService.js';
import razorpayService from './razorpayService.js';
import { retireAllParts } from './salesPaymentService.js';
import { isFeatureOn } from './featureFlagService.js';
import { buyerInputForAccount, isBusinessAccount } from './customerTypeService.js';
import { resolveBuyerAndAcceptance } from './buyerService.js';
import { BUYER_TYPES } from '../config/buyer.js';
import { PRE_ORDER, PRE_ORDER_FLAG, WEBSITE_BOOKING } from '../config/preOrder.js';
import { CURRENT_PREORDER_TERMS_VERSION } from '../config/legalDocuments.js';
import { bookingIdFor, cleanVehicle, customerPreOrder, splitPrice } from '../utils/preOrder.js';
import { isPreOrderable } from '../utils/preOrderProduct.js';
import { orderUpdatesEmailFields } from '../utils/orderUpdatesEmail.js';
import { whatsappConsentFields } from '../utils/whatsappConsent.js';
import { publicEmail } from '../utils/customerContact.js';
import { storefrontOrigin } from '../utils/storefrontUrl.js';
import { cleanStreetFields } from '../utils/deliveryAddress.js';
import { fromPaise, toPaise } from '../utils/money.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const isPreOrderOpen = () => isFeatureOn(PRE_ORDER_FLAG.app, PRE_ORDER_FLAG.key);

async function assertOpen() {
  if (!WEBSITE_BOOKING.open || !(await isPreOrderOpen())) throw fail('Pre-orders are not open right now.', 404);
}

/** Price one unit from the catalogue, exactly as the product page shows it to this buyer. */
async function priceLine(productId, variantId, { business }) {
  const product = await productRepository.findActiveById(productId);
  if (!product) throw fail('This product is not available.', 404);
  const variant = product.productType === 'variable'
    ? (product.variants || []).find((v) => String(v._id) === String(variantId ?? ''))
    : null;
  if (product.productType === 'variable' && !variant) throw fail(`Please choose a model of ${product.name}.`);
  if (!isPreOrderable(product, variant)) throw fail('This product cannot be pre-ordered right now.', 409);

  const { orderItems: [line] } = await pricingService.priceItems(
    [{ product: productId, variantId, quantity: 1 }], null, { festivalOffer: !business, preOrder: true },
  );
  if (!(line.price > 0)) throw fail('This product has no price yet, so it cannot be pre-ordered.', 409);
  return line;
}

/** What the booking page shows. The token shown is the token charged: same function. */
export async function getPreOrderQuote(user, { productId, variantId }) {
  await assertOpen();
  const line = await priceLine(productId, variantId, { business: isBusinessAccount(user) });
  return {
    product: { id: String(line.product), name: line.name, image: line.image || null },
    variant: line.variantId ? { id: String(line.variantId), label: line.variantLabel } : null,
    ...splitPrice(line.price),
    tokenPercent: PRE_ORDER.TOKEN_PERCENT,
    termsVersion: CURRENT_PREORDER_TERMS_VERSION,
  };
}

/**
 * The customer started this booking before and did not pay. Kill that link first, so two
 * links for one kit are never payable. If Razorpay will not cancel it, it has probably
 * just been paid: stop rather than take a second token.
 */
async function closeUnpaidBookings(userId, productId) {
  const old = await orderRepository.find({
    user: userId,
    'preOrder.bookingId': { $type: 'string' },
    'preOrder.confirmedAt': null,
    'items.product': productId,
    status: 'awaiting_payment',
    'paymentParts.status': 'pending',
  }, { limit: 10, sort: { _id: -1 } });
  for (const order of old) {
    try {
      await retireAllParts(order);
    } catch {
      throw fail('Your earlier booking for this product may have just been paid. Please check My Orders in a minute before booking again.', 409);
    }
    await orderRepository.model.updateOne(
      { _id: order._id, status: 'awaiting_payment', 'paymentParts.status': 'pending' },
      {
        $set: { paymentStatus: 'expired', 'paymentParts.$[p].status': 'cancelled', 'paymentParts.$[p].cancelledAt': new Date() },
        $push: { statusHistory: { status: 'awaiting_payment', timestamp: new Date(), reason: 'payment_abandoned', notes: 'Replaced by a newer booking before the token was paid.' } },
      },
      { arrayFilters: [{ 'p.status': 'pending' }] },
    );
  }
}

/**
 * Create the booking and its token link.
 *
 * @param {object} user  the signed-in customer
 * @param {object} body  productId, variantId, vehicle, shippingAddress (validated by the
 *   route), buyer, acceptPreOrderTerms, termsVersion, shownPrice, order-update choices.
 *   A price, token or total in it is never used, only compared with ours.
 * @param {{ ipHash?: string, tracking?: object, sessionId?: string }} ctx
 */
export async function createBooking(user, body = {}, ctx = {}) {
  await assertOpen();

  // ── Everything is checked before anything is written ──────────────────────
  if (body.acceptPreOrderTerms !== true) throw fail('Please read and accept the Pre-Order Terms to book.');
  if (body.termsVersion !== CURRENT_PREORDER_TERMS_VERSION) {
    throw fail('The Pre-Order Terms have been updated. Please reload the page and read them again before booking.', 409);
  }
  const now = new Date();
  const vehicle = cleanVehicle(body.vehicle, now);
  const { buyer, legalAcceptance } = resolveBuyerAndAcceptance(
    // The one consent box covers both documents: its text says so.
    { buyer: buyerInputForAccount(body.buyer, user, body.shippingAddress), acceptTerms: true },
    { ipHash: ctx.ipHash, acceptedAt: now },
  );
  const orderUpdates = orderUpdatesEmailFields(body, user.email);
  const business = isBusinessAccount(user) || buyer.type === BUYER_TYPES.ENTERPRISE;
  const line = await priceLine(body.productId, body.variantId, { business });
  const money = splitPrice(line.price);
  if (toPaise(body.shownPrice) !== toPaise(money.price)) {
    throw fail(`The price is now ${inr(money.price)}, so the token is ${inr(money.token)}. Please check it and book again.`, 409);
  }

  await closeUnpaidBookings(user._id, line.product);

  const street = cleanStreetFields(body.shippingAddress);
  const a = body.shippingAddress;
  const draft = new orderRepository.model({
    user: user._id,
    items: [{
      product: line.product, variantId: line.variantId, variantLabel: line.variantLabel,
      quantity: 1, price: line.price, name: line.name, image: line.image,
      ...(line.festivalOffer ? { festivalOffer: line.festivalOffer } : {}),
    }],
    shippingAddress: {
      fullName: String(a.fullName).trim(), phone: String(a.phone).trim(),
      houseNumber: street.houseNumber, addressLine1: street.addressLine1,
      ...(street.landmark && { landmark: street.landmark }),
      ...(a.addressLine2 && { addressLine2: String(a.addressLine2).trim() }),
      city: String(a.city).trim(), state: String(a.state).trim(),
      postalCode: String(a.postalCode).trim(), country: 'India',
    },
    subtotal: money.price,
    // Clause 8.2: freight is billed at actuals with the balance, so none is charged yet.
    shippingCost: 0,
    // GST is inside the price (clause 4.1); this is its share, for display.
    tax: fromPaise(Math.round(toPaise(money.price) - toPaise(money.price) / 1.18)),
    totalAmount: money.price,
    status: 'awaiting_payment',
    paymentStatus: 'pending',
    ...(buyer.type === BUYER_TYPES.ENTERPRISE && { buyer }),
    legalAcceptance,
    ...orderUpdates,
    ...whatsappConsentFields(body.whatsappOptIn, 'customer'),
    ...(ctx.sessionId && { sessionId: ctx.sessionId }),
    ...(ctx.tracking && { tracking: ctx.tracking }),
  });
  draft.preOrder = {
    bookingId: bookingIdFor(draft._id),
    termsVersion: CURRENT_PREORDER_TERMS_VERSION,
    acceptedAt: now,
    ...(ctx.ipHash && { ipHash: ctx.ipHash }),
    vehicle,
    lockedPrice: money.price,
    token: money.token,
    tokenPercent: PRE_ORDER.TOKEN_PERCENT,
  };
  await draft.save();

  // ── The token link ────────────────────────────────────────────────────────
  const origin = storefrontOrigin();
  let link;
  try {
    link = await razorpayService.createPaymentLink(draft, {
      name: draft.shippingAddress.fullName,
      email: publicEmail(user.email) || undefined,
      phone: draft.shippingAddress.phone,
    }, {
      part: { amount: money.token, ref: 1, index: 1, of: 2, label: `pre-order ${draft.preOrder.bookingId}, ${PRE_ORDER.TOKEN_PERCENT}% token` },
      ttlSeconds: PRE_ORDER.TOKEN_LINK_TTL_MS / 1000,
      notify: false, // the customer is on the page and goes straight to it
      callbackUrl: origin ? `${origin}/orders/${draft._id}` : null,
    });
  } catch (err) {
    // Never leave a booking nobody can pay. Nothing has been charged.
    await orderRepository.delete(draft._id).catch(() => {});
    console.error(`[PreOrder] token link failed for ${draft._id}:`, err.message);
    if (/maximum amount/i.test(err.message || '')) {
      throw fail(`${inr(money.token)} is more than we can take in one online payment. Please contact us and we will help you book.`, 422);
    }
    throw fail('We could not open the payment page. Nothing was charged. Please try again.', 502);
  }

  draft.paymentParts = [{
    amount: money.token,
    linkId: link.id,
    linkUrl: link.shortUrl,
    expiresAt: new Date(now.getTime() + PRE_ORDER.TOKEN_LINK_TTL_MS),
    createdBy: user._id,
    createdAt: now,
  }];
  try {
    await draft.save();
  } catch (err) {
    // The link exists but we could not record it: kill it, or a payment would match nothing.
    await razorpayService.cancelPaymentLink(link.id).catch(() => {});
    await orderRepository.delete(draft._id).catch(() => {});
    throw err;
  }
  return shapeBooking(draft, now);
}

/** What the browser gets back: where to pay, and what was booked. */
export function shapeBooking(order, now = new Date()) {
  const preOrder = customerPreOrder(order, now);
  return { orderId: String(order._id), payUrl: preOrder.payUrl, preOrder };
}

export default { getPreOrderQuote, createBooking, shapeBooking, isPreOrderOpen };
