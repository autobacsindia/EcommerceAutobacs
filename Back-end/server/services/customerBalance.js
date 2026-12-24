/**
 * Does the customer still owe US money on this order? True for a "ship before payment"
 * order not yet paid, and for an extra charge that is not paid (or not yet approved).
 * Anything but a clear "paid" counts as owing: a message must never read as "all settled"
 * by mistake.
 */
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';

export async function customerOwesUs(order) {
  if (order.paymentStatus !== 'paid') return true;
  return orderExtraChargeRepository.hasUnpaid(order._id);
}
