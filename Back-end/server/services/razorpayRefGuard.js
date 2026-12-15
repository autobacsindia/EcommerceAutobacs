import paymentRepository from '../repositories/paymentRepository.js';

/**
 * Keeps a payment typed by hand (Accounts' "Add payment") apart from Razorpay.
 *
 * A manual entry records money that moved OUTSIDE Razorpay. If its reference is a
 * Razorpay ID (pay_…, order_…, pout_…) or matches a Razorpay capture we hold, it is
 * either a mistake or the same money recorded twice — so it is refused, never stored.
 *
 * Both lookups are on unique indexes (payments.gatewayPaymentId — partial on
 * $type:string, hence gatewayPaymentIdFilter — and payments.transactionId).
 */

/** The prefixes Razorpay puts on its object IDs: payment, order, payout, refund, link, settlement, transfer. */
const RAZORPAY_ID = /^(pay|order|pout|rfnd|plink|setl|trf|txn)_[A-Za-z0-9]{8,}$/i;

export const looksLikeRazorpayId = (raw) => RAZORPAY_ID.test(String(raw ?? '').trim());

/**
 * @param {string} reference the UTR / cheque number as typed
 * @returns {Promise<string>} why it clashes with Razorpay, '' when it does not
 */
export async function razorpayClash(reference) {
  const ref = String(reference ?? '').trim();
  if (!ref) return '';
  if (looksLikeRazorpayId(ref)) return 'That is a Razorpay ID. Add payment is only for money paid outside Razorpay — Razorpay payments are recorded by themselves.';
  return await paymentRepository.existsByGatewayOrTransactionId(ref) ? 'That reference belongs to a Razorpay payment we already hold — it cannot be added again by hand.' : '';
}
