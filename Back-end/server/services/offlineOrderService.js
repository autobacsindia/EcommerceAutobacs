/**
 * Offline order creation — the ONE implementation shared by the admin
 * "offline order" form (orderController.createOfflineOrder) and the sales team's
 * panel (salesOrderService). Callers validate their own HTTP input and build the
 * priced line items; everything from "find or create the buyer" to "settle or
 * send the payment link" lives here so the two entry points cannot drift.
 *
 * Moved verbatim out of the controller; behaviour is unchanged for the admin path.
 */

import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import razorpayService from './razorpayService.js';
import orderStatusService from './orderStatusService.js';
import leadSyncService from './leadSyncService.js';
import AppError from '../utils/AppError.js';
import { firstAddressProblem, cleanStreetFields } from '../utils/deliveryAddress.js';
import { resolveBuyerAndAcceptance } from './buyerService.js';
import { BUYER_TYPES } from '../config/buyer.js';
import { ACCEPTANCE_CHANNELS } from '../config/legalDocuments.js';
import { hashToken } from '../utils/tokenUtils.js';
import { getNotificationsQueue } from '../queue/queues.js';
import { isInternalEmail } from '../utils/customerContact.js';
import { enqueueOrderWhatsApp } from './whatsapp/orderWhatsAppService.js';
import { fromPaise, toPaise } from '../utils/money.js';
import { whatsappConsentFields } from '../utils/whatsappConsent.js';

/** Payment links expire after this long (matches razorpayService.createPaymentLink). */
export const PAYMENT_LINK_TTL_MS = 48 * 60 * 60 * 1000;

/** Persist an enterprise buyer's details for reuse (convenience copy, fire-and-forget). */
const saveBusinessProfile = (userId, buyer) =>
  userRepository.setBusinessProfile(userId, {
    legalName: buyer.legalName,
    gstin: buyer.gstin,
    stateCode: buyer.stateCode,
    billingAddress: buyer.billingAddress,
  });

/**
 * @param {Object} p
 * @param {Object} p.body          raw request body — buyer/GSTIN fields are read from it
 * @param {string} p.email
 * @param {string} p.phone
 * @param {string} [p.alternatePhone]  optional second number to call (contact only,
 *   never used to find or match the customer); ignored when equal to the main one
 * @param {string} [p.name]
 * @param {Array}  p.lineItems     priced order lines (rupees), already validated by the caller
 * @param {Object} p.shippingAddress  validated address (addressLine1/city/state/postalCode present)
 * @param {number} [p.shippingCost]
 * @param {number} [p.discount]
 * @param {Object} [p.salesDiscount]  an accepted quotation's % discount snapshot
 * @param {Object} [p.discountApproval]  its above-10% approval (Order.discountApproval)
 *   { percent, amount, reason, by, byName, at } — `amount` must equal `discount`
 * @param {'processing'|'delivered'} [p.status]  final state for paymentMode 'paid'
 * @param {string} [p.notes]
 * @param {string} [p.leadId]
 * @param {string|null} [p.salesRepId]   name-only SalesRep credited with the deal
 * @param {string|null} [p.salesUserId]  staff User who created the order (sales panel)
 * @param {'paid'|'link'|'later'} p.paymentMode  'later': no link yet — payment is requested
 *   afterwards in parts (salesPaymentService); nothing is sent until it is paid.
 * @param {string} p.actorId       User id recorded in status history
 * @param {string} [p.defaultNote]
 * @param {Object} [p.buyerTypeCheck]  GTM order: accounts' B2B/B2C check, created `pending`
 *   (utils/salesType.js pendingCheckFor)
 * @param {string|null} [p.customerUserId]  the customer the order belongs to, when the
 *   caller already knows it (a Carkart buyer): no lookup by email, nothing backfilled
 * @param {string} [p.updatesEmail]  where order updates go when that customer has no mailbox
 * @param {{ orderId, acceptedAt, ipHash, details }} [p.preOrder]  an on-order booking the CUSTOMER
 *   accepted on their own link (services/onOrderService.js): a fixed order id, so a retry can
 *   never make a second order, and their own acceptance instead of a staff-recorded one
 * @param {boolean} [p.whatsappOptIn]  staff confirmed the customer wants WhatsApp order
 *   updates (defaults to body.whatsappOptIn); not a boolean → nothing stored, no messages
 * @returns {Promise<{order: Object, customer: {id, email, isNewUser}, paymentLink: {id, shortUrl}|null}>}
 */
export async function createOfflineOrderRecord({
  body,
  email,
  phone,
  alternatePhone = '',
  name,
  lineItems,
  shippingAddress,
  shippingCost = 0,
  discount = 0,
  salesDiscount = null,
  discountApproval = null,
  status = 'processing',
  notes,
  leadId,
  salesRepId = null,
  salesUserId = null,
  paymentMode,
  actorId,
  defaultNote = 'Offline order created by admin',
  whatsappOptIn = body?.whatsappOptIn,
  buyerTypeCheck = null,
  // Quotation accept only: a staff quotation may have no landmark (owner,
  // 2026-12-10). Admin offline / sales-panel orders keep it required.
  landmarkOptional = false,
  customerUserId = null,
  updatesEmail = '',
  preOrder = null,
}) {
  // The one door every staff order goes through (admin offline, sales panel,
  // quotation accept), so the house-number / street rule is enforced here even
  // if a caller's validator is skipped. An old quotation without a house number
  // is stopped here with a message saying what to add.
  const addressProblem = firstAddressProblem(shippingAddress, { landmarkOptional });
  if (addressProblem) throw new AppError(`Delivery address: ${addressProblem}`, 400, { expose: true });
  const street = cleanStreetFields(shippingAddress);

  /*
    Validate the buyer BEFORE creating the customer: a mistyped GSTIN would
    otherwise 400 the request and leave behind a brand-new `mustResetPassword`
    account for a person who has no order.

    `requireAcceptance: false` because the customer is not at a browser to tick a
    box; the GSTIN is still validated identically.
  */
  const { buyer, legalAcceptance } = resolveBuyerAndAcceptance(body, preOrder ? {
    requireAcceptance: false, channel: ACCEPTANCE_CHANNELS.SHOWN,
    ipHash: preOrder.ipHash, acceptedAt: preOrder.shownAt,
  } : {
    requireAcceptance: false,
    // The channel keeps this distinguishable from a real acceptance. No ipHash:
    // the only address available is the STAFF member's, not the customer's.
    channel: ACCEPTANCE_CHANNELS.OFFLINE_ADMIN,
    recordedBy: actorId || null,
  });

  const postalCode = String(shippingAddress.postalCode).trim();
  const deliveryPhone = String(shippingAddress.phone || phone).trim();
  // Contact only. Dropped when it repeats the main number — nothing extra to call.
  let altPhone = String(alternatePhone || '').trim();
  if (altPhone === String(phone || '').trim() || altPhone === deliveryPhone) altPhone = '';

  // ── Find or create the customer ──────────────────────────────────────────
  let user = customerUserId ? await userRepository.findById(customerUserId) : await userRepository.findByEmail(email.toLowerCase());
  if (customerUserId && !user) throw new AppError('The customer record for this order could not be found.', 409, { expose: true });
  const normEmail = customerUserId ? user.email : email.toLowerCase();
  let isNewUser = false;

  if (!user) {
    const randomPassword = crypto.randomBytes(16).toString('hex');
    const passwordHash = await bcrypt.hash(randomPassword, await bcrypt.genSalt(10));
    user = await userRepository.create({
      name: name || shippingAddress.fullName || 'Offline Customer',
      email: normEmail,
      phone,
      ...(altPhone && { alternatePhone: altPhone }),
      passwordHash,
      isVerified: false,
      // First login forces a password set — exactly the guest/WP-claim flow.
      mustResetPassword: true,
    });
    isNewUser = true;
  } else if (!customerUserId) {
    let changed = false;
    if (!user.phone && phone) {
      // Existing customer with no phone on file → backfill (never overwrite).
      user.phone = phone;
      changed = true;
    }
    // The alternative number is just a number to call, so the latest one given
    // replaces the old — unless it is the customer's own main number.
    if (altPhone && altPhone !== user.phone && altPhone !== user.alternatePhone) {
      user.alternatePhone = altPhone;
      changed = true;
    }
    if (changed) await userRepository.save(user);
  }

  const subtotal = lineItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const totalAmount = Math.max(0, subtotal + Number(shippingCost || 0) - Number(discount || 0));

  const address = {
    fullName: (shippingAddress.fullName || name || user.name || '').trim(),
    phone: deliveryPhone,
    ...(altPhone && { alternatePhone: altPhone }),
    houseNumber: street.houseNumber,
    addressLine1: street.addressLine1,
    addressLine2: String(shippingAddress.addressLine2 || '').trim(),
    ...(street.landmark && { landmark: street.landmark }),
    city: String(shippingAddress.city).trim(),
    state: String(shippingAddress.state).trim(),
    postalCode,
    country: String(shippingAddress.country || 'India').trim(),
  };

  let order = await orderRepository.create({
    ...(preOrder && {
      _id: preOrder.orderId,
      preOrder: preOrder.details,
      // GST is inside the price (clause 4.1); this is its share, for display.
      tax: fromPaise(Math.round(toPaise(totalAmount) - toPaise(totalAmount) / 1.18)),
    }),
    user: user._id,
    source: 'offline',
    salesRep: salesRepId,
    ...(salesUserId && { salesUser: salesUserId }),
    ...(salesDiscount && { salesDiscount }),
    ...(buyerTypeCheck && { buyerTypeCheck }),
    ...(discountApproval && { discountApproval }),
    ...(buyer.type === BUYER_TYPES.ENTERPRISE && { buyer }),
    legalAcceptance,
    // Link flow converts the chosen lead on payment (deferred), so remember it.
    crmLeadId: paymentMode === 'link' || paymentMode === 'later' ? (leadId || null) : null,
    items: lineItems,
    shippingAddress: address,
    subtotal,
    shippingCost: Number(shippingCost || 0),
    discount: Number(discount || 0),
    totalAmount,
    status: 'awaiting_payment',
    guestEmail: normEmail,
    ...(updatesEmail && { emailUpdatesOptIn: true, updatesEmail }),
    // Staff ticked "order updates on WhatsApp" after asking the customer.
    ...whatsappConsentFields(whatsappOptIn, 'staff'),
    statusHistory: [
      {
        status: 'awaiting_payment',
        timestamp: new Date(),
        updatedBy: actorId,
        reason: 'manual_confirmation',
        notes: notes || defaultNote,
      },
    ],
  });

  if (buyer.type === BUYER_TYPES.ENTERPRISE) {
    saveBusinessProfile(user._id, buyer).catch((err) =>
      console.error('[Order] offline businessProfile save failed:', err.message)
    );
  }

  // ── Settle the order ──────────────────────────────────────────────────────
  let paymentLink = null;
  if (paymentMode === 'later') {
    // Stays awaiting_payment with no link; payment is requested on it later.
  } else if (paymentMode === 'link') {
    // Collect via Razorpay: the order stays `awaiting_payment`. The
    // `payment_link.paid` webhook drives it paid → processing — no manual mark.
    let link;
    try {
      // A phone-only customer's internal address must never reach Razorpay: the
      // link then goes by SMS only (utils/customerContact.js).
      link = await razorpayService.createPaymentLink(order, { name: address.fullName, email: isInternalEmail(normEmail) ? undefined : normEmail, phone });
    } catch (linkErr) {
      // Roll back so a Razorpay failure doesn't strand an unpayable order — and,
      // for a brand-new buyer, an account they can never claim.
      await orderRepository.delete(order._id).catch(() => {});
      if (isNewUser) await userRepository.delete(user._id).catch(() => {});
      // Over the Razorpay account's per-payment limit: not a server fault, and not
      // something a retry fixes. Say so plainly (422), with what to do instead.
      if (/maximum amount/i.test(linkErr.message || '')) {
        const total = Math.round(order.totalAmount || 0).toLocaleString('en-IN');
        throw new AppError(
          `₹${total} is more than Razorpay allows in one payment on our account, so no payment link could be made. `
          + 'Split it into smaller orders (after creating one, use "Another order for this customer"), '
          + 'or ask Accounts to get the Razorpay limit raised. Nothing was saved.',
          422,
          { expose: true },
        );
      }
      throw new AppError(`Could not create payment link: ${linkErr.message}`, 502, { expose: true });
    }
    order.paymentLinkId = link.id;
    order.paymentLinkUrl = link.shortUrl;
    order.paymentLinkExpiresAt = new Date(Date.now() + PAYMENT_LINK_TTL_MS);
    await orderRepository.save(order);
    order = await orderRepository.findById(order._id);
    paymentLink = link;
  } else {
    // Already paid offline → drive through the normal status machinery so all
    // side-effects fire.
    await orderStatusService.updateOrderStatus(order._id.toString(), 'processing', {
      userId: actorId,
      isAdmin: true,
      reason: 'manual_confirmation',
      notes: 'Offline sale confirmed (paid)',
      // The admin says it was paid at the counter: paid, but NOT a verified payment.
      recordedPayment: true,
    });
    if (status === 'delivered') {
      await orderStatusService.updateOrderStatus(order._id.toString(), 'delivered', {
        userId: actorId,
        isAdmin: true,
        reason: 'customer_received',
        notes: 'Offline sale delivered',
      });
    }
    order = await orderRepository.findById(order._id);

    if (leadId) {
      await leadSyncService.safeSync(() =>
        leadSyncService.applyLeadStatus(leadId, 'won', {
          actorId,
          repId: salesRepId,
          notes: 'Closed via offline order',
          convertedOrder: order._id,
        })
      );
    }
  }

  // New buyer: mint the single-use account-claim (set-password) token NOW, as a
  // DB write independent of the queue. Email the RAW token; store only its hash.
  let magicRawToken = null;
  if (isNewUser) {
    magicRawToken = crypto.randomBytes(32).toString('hex');
    user.magicLinkToken = hashToken(magicRawToken);
    // 7 days: a link-flow order may not be paid for up to 48h.
    user.magicLinkExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await userRepository.save(user);
  }

  // ── Emails (best-effort, idempotent) ─────────────────────────────────────
  if (process.env.REDIS_URL) {
    const queue = getNotificationsQueue();
    // Invoice only for an already-paid order; link/later flows invoice on payment.
    if (paymentMode === 'paid') {
      queue
        .add('send-order-invoice', { orderId: order._id.toString() })
        .catch((err) => console.error('[Queue] Failed to enqueue send-order-invoice:', err.message));
      enqueueOrderWhatsApp(order._id, 'confirmed');
      // Paid now (not via the webhook), so it entered the team workflow here — the
      // teams are told the same way as for a Razorpay payment.
      queue
        .add('send-staff-sales-paid-alert', { orderId: order._id.toString() })
        .catch((err) => console.error('[Queue] Failed to enqueue send-staff-sales-paid-alert:', err.message));
    }
    // No set-password email for a phone-only customer: there is no mailbox.
    if (isNewUser && !isInternalEmail(normEmail)) {
      queue
        .add('send-magic-link-email', {
          email: normEmail,
          token: magicRawToken,
          orderId: order._id.toString(),
        })
        .catch((err) => console.error('[Queue] Failed to enqueue send-magic-link-email:', err.message));
    }
  }

  return {
    order,
    customer: { id: user._id, email: user.email, isNewUser },
    paymentLink,
  };
}
