/**
 * "We have changed a product in your order" — one email per change.
 *
 * On by default (wording approved by the owner, 2026-12-28); off switch: features screen →
 * Website → "Product changed email". While it is off the job does nothing and marks
 * nothing, so turning it back on messages nobody about old changes.
 *
 * At most once: the change is claimed on the order before sending. A refused or failed
 * send gives the claim back, so the queue's retry can try again; a claim left by a
 * worker that died mid-send is not retried — a missing email is better than two.
 */
import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { isFeatureOn } from './featureFlagService.js';
import { emailUpdatesOptedOut, orderUpdatesEmailTo } from '../utils/orderUpdatesEmail.js';
import { differenceLine } from '../utils/productChangeEmail.js';
import { isInternalEmail } from '../utils/customerContact.js';

export const PRODUCT_CHANGE_EMAIL_JOB = 'send-product-change-email';

/** @returns {Promise<{ status: string }>} throws only on a failure worth retrying */
export async function emailProductChange(orderId, changeId) {
  if (!(await isFeatureOn('storefront', 'product-change-email'))) return { status: 'off' };
  const Order = orderRepository.model;
  const order = await Order.findById(orderId).populate('user', 'name email').lean();
  const change = (order?.productChanges || []).find((c) => String(c._id) === String(changeId));
  if (!change || change.undoneAt) return { status: 'not-current' };
  if (change.emailedAt || change.emailClaimedAt) return { status: 'already-sent' };
  if (!differenceLine(change)) return { status: 'no-approved-wording' };
  if (emailUpdatesOptedOut(order)) return { status: 'opted-out' };
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const to = String(orderUpdatesEmailTo(order, user) ?? '').trim();
  if (!to || isInternalEmail(to)) return { status: 'no-recipient' };

  const mine = (extra) => ({ _id: order._id, productChanges: { $elemMatch: { _id: change._id, ...extra } } });
  const claimed = await Order.updateOne(
    mine({ emailClaimedAt: null, emailedAt: null, undoneAt: null }),
    { $set: { 'productChanges.$.emailClaimedAt': new Date() } },
  );
  if (!claimed.modifiedCount) return { status: 'already-sent' };
  const release = () => Order.updateOne(mine({}), { $unset: { 'productChanges.$.emailClaimedAt': '' } });

  let result;
  try {
    result = await emailHandler.sendProductChanged({ to, order, user, change });
  } catch (err) {
    await release();
    throw err;
  }
  if (result?.success) {
    await Order.updateOne(mine({}), { $set: { 'productChanges.$.emailedAt': new Date() } });
    return { status: 'sent' };
  }
  await release();
  if (result?.retryable === false || result?.skipped) return { status: 'not-sent' };
  throw new Error(`Product change email failed for order ${orderId}: ${result?.error || 'unknown error'}`);
}
