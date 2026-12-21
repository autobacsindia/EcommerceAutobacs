/**
 * Every "Pay" / "Retry" opens a new Razorpay order, and a payment on an EARLIER one can
 * still complete (a slow UPI collect, a bank page left open). `razorpayOrderId` is only the
 * current attempt; `razorpayOrderIds` remembers them all, so an earlier payment is found.
 */

// How many attempts one check asks Razorpay about (newest first). Every id is stored;
// this only bounds the calls an order with endless retries can cause.
export const MAX_ATTEMPTS_CHECKED = 20;

/** All known Razorpay order ids of an order, newest first. Orders from before the list have one. */
export function razorpayAttemptIds(order) {
  const newestFirst = [...(order?.razorpayOrderIds || [])].reverse();
  return [...new Set([order?.razorpayOrderId, ...newestFirst].filter(Boolean))];
}

/**
 * Make `gatewayOrderId` the current attempt and remember it. The caller saves the order.
 * Also adds the attempt it replaces, which an older order holds only in razorpayOrderId.
 * addToSet saves as an atomic $addToSet, so two tabs retrying at once both keep theirs.
 */
export function rememberRazorpayAttempt(order, gatewayOrderId) {
  order.razorpayOrderIds.addToSet(...[order.razorpayOrderId, gatewayOrderId].filter(Boolean));
  order.razorpayOrderId = gatewayOrderId;
}
