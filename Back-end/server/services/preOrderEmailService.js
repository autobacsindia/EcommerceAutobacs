/**
 * The Pre-Order Confirmation (terms clause 3): sent once, after the verified token
 * payment. It carries the Booking ID, price, token, vehicle and terms version, and
 * clause 3.1 makes it part of what confirms a booking, so a failure is retried.
 *
 * At most once: the send is claimed on the order first. A refused or failed send gives
 * the claim back; a claim left by a worker that died mid-send is not retried.
 */
import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { orderUpdatesEmailTo } from '../utils/orderUpdatesEmail.js';
import { isInternalEmail } from '../utils/customerContact.js';

/** @returns {Promise<{ status: string }>} throws only on a failure worth retrying */
export async function emailPreOrderConfirmation(orderId) {
  const Order = orderRepository.model;
  const order = await Order.findById(orderId).populate('user', 'name email').lean();
  const p = order?.preOrder;
  if (!p?.confirmedAt || order.status === 'cancelled') return { status: 'not-current' };
  if (p.confirmationSentAt || p.confirmationClaimedAt) return { status: 'already-sent' };
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  // The contract document itself, so an "order updates: WhatsApp only" choice does not
  // stop it: it goes to the account email instead.
  const to = String(orderUpdatesEmailTo(order, user) ?? user?.email ?? '').trim();
  if (!to || isInternalEmail(to)) {
    console.error(`[PreOrder] ${p.bookingId} has no email address for its confirmation — tell the customer another way`);
    return { status: 'no-recipient' };
  }

  const claimed = await Order.updateOne(
    { _id: order._id, 'preOrder.confirmationClaimedAt': null, 'preOrder.confirmationSentAt': null },
    { $set: { 'preOrder.confirmationClaimedAt': new Date() } },
  );
  if (!claimed.modifiedCount) return { status: 'already-sent' };
  const release = () => Order.updateOne({ _id: order._id }, { $unset: { 'preOrder.confirmationClaimedAt': '' } });

  let result;
  try {
    result = await emailHandler.sendPreOrderConfirmation({ to, order, user });
  } catch (err) {
    await release();
    throw err;
  }
  if (result?.success) {
    await Order.updateOne({ _id: order._id }, { $set: { 'preOrder.confirmationSentAt': new Date() } });
    return { status: 'sent' };
  }
  await release();
  if (result?.retryable === false || result?.skipped) return { status: 'not-sent' };
  throw new Error(`Pre-order confirmation failed for order ${orderId}: ${result?.error || 'unknown error'}`);
}

export default { emailPreOrderConfirmation };
