/**
 * Post-delivery review-request email service.
 *
 * A day after an order is delivered, ask the customer to review the products they
 * bought. Enqueued (with a delay) from orderStatusService._enqueueStatusNotification
 * and processed by the notification worker (send-review-request job).
 *
 * Mirrors orderStatusEmailService: DB access + idempotency live here, the actual
 * send is provider-only in emailHandler.sendReviewRequest.
 */

import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { orderUpdatesEmailTo, emailUpdatesOptedOut } from '../utils/orderUpdatesEmail.js';
import { ratingLinkForOrder } from './orderRatingService.js';
import { isInternalEmail } from '../utils/customerContact.js';
import { mintReviewToken, reviewLinkUrl } from './reviewLinkService.js';

/**
 * A signed "review this product" link that works WITHOUT logging in (see
 * reviewLinkService). The plain product-page link sends a signed-out customer to
 * the login page first, and in the first month of these emails not one review came
 * back. Null when no signing secret is set: the email then falls back to the
 * product-page link, exactly as before.
 */
const signedReviewUrl = (orderId, productId) => {
  try {
    return reviewLinkUrl(mintReviewToken(orderId, productId).token);
  } catch {
    return null;
  }
};

/**
 * Mark the order as handled without sending, so neither the queue nor the
 * catch-up script keeps coming back to it. `outcome` records WHY nothing was sent.
 */
const markHandled = async (order, outcome) => {
  order.reviewRequestedAt = new Date();
  order.reviewRequestOutcome = outcome;
  await orderRepository.save(order);
};

/**
 * Review-request emails are OFF unless REVIEW_REQUEST_EMAILS=on. The owner cut
 * customer email down to the order/return/support essentials (2026-11), and ZeptoMail
 * is transactional-only, which a "please review us" email sits awkwardly with.
 * Checked at SEND time, not enqueue time, so delayed jobs already sitting in the
 * queue from before the switch also stay silent.
 */
export const reviewRequestsEnabled = () =>
  String(process.env.REVIEW_REQUEST_EMAILS || '').trim().toLowerCase() === 'on';

/**
 * Send the review-request email for a delivered order, once per order.
 * Idempotent via Order.reviewRequestedAt so BullMQ retries never double-send.
 *
 * Skips (without error) when the order is no longer delivered (e.g. refunded within
 * the delay window). Marks the order handled, without sending, when the customer has
 * no real email address (none, or a phone-only placeholder), opted out of email, or
 * bought nothing reviewable (all line items reference deleted/slug-less products).
 *
 * @param {string} orderId
 * @returns {Promise<{status: 'sent'|'skipped'|'disabled'|'not-found'|'not-delivered'|'no-email'|'opted-out'}>}
 */
export const emailReviewRequest = async (orderId) => {
  const order = await orderRepository.findById(orderId, [
    { path: 'user', select: 'name email' },
    { path: 'items.product', select: 'name slug images' },
  ]);
  if (!order) return { status: 'not-found' };

  if (!reviewRequestsEnabled()) return { status: 'disabled' };

  // Idempotency: only ever request a review once per order.
  if (order.reviewRequestedAt) return { status: 'skipped' };

  // The customer may have refunded/returned within the delay window — don't beg for
  // a review on an order that's no longer in good standing.
  if (order.status !== 'delivered') return { status: 'not-delivered' };

  // Who to write to. A guest order with a real address is asked too: the signed
  // review links below need no account.
  const user = order.user && typeof order.user === 'object' ? order.user : null;

  // The customer chose WhatsApp only for this order's updates: no email, and mark it
  // done so it is not picked up again.
  if (emailUpdatesOptedOut(order)) {
    await markHandled(order, 'opted-out');
    return { status: 'opted-out' };
  }

  // No address at all, or the internal `<mobile>@phone.autobacs.invalid` placeholder a
  // phone-only customer gets from the sales panel. emailHandler refuses `.invalid`,
  // so trying would only fail, retry and fail again until BullMQ gave up, leaving the
  // order unmarked (18 Dec 2026: 10 of 13 "missed" review emails were exactly this).
  const to = orderUpdatesEmailTo(order, user);
  if (!to || isInternalEmail(to)) {
    await markHandled(order, 'no-email');
    return { status: 'no-email' };
  }

  // Build the reviewable-product list from the populated line items: dedup by product
  // id, and drop items whose product was deleted or has no slug (no review page to link).
  const seen = new Set();
  const products = [];
  for (const item of order.items || []) {
    const product = item.product && typeof item.product === 'object' ? item.product : null;
    if (!product?.slug) continue;
    const id = product._id.toString();
    if (seen.has(id)) continue;
    seen.add(id);
    products.push({
      name: product.name || item.name || 'your purchase',
      slug: product.slug,
      image: product.images?.[0]?.url || product.images?.[0] || item.image || '',
      reviewUrl: signedReviewUrl(order._id, product._id),
    });
  }

  // Nothing reviewable — mark done so we don't keep retrying this order forever.
  if (products.length === 0) {
    await markHandled(order, 'nothing-to-review');
    return { status: 'skipped' };
  }

  // "How was our team?" star links (OrderRating, for sales incentives). Null when
  // no signing secret is set, and the email then reads exactly as before.
  const ratingUrl = ratingLinkForOrder(order._id);
  const result = await emailHandler.sendReviewRequest({ to, order, user, products, ratingUrl });

  // Only mark as requested when the provider actually accepted it, so a transient
  // failure lets BullMQ retry rather than silently dropping the notification.
  if (result?.success) {
    await markHandled(order, 'sent');
    return { status: 'sent' };
  }

  throw new Error(
    `Review-request email failed for order ${orderId}: ${result?.error || 'unknown error'}`
  );
};

export default { emailReviewRequest };
