/**
 * Paying for an order that already exists: open Razorpay for it, then have the
 * server confirm what Razorpay reported. Shared by the order screen ("Pay now")
 * and meant for checkout too.
 *
 * THE MONEY RULE: the server charges the order's own stored total
 * (POST /razorpay/create-order) and verifies Razorpay's signature
 * (POST /razorpay/verify-payment). Fulfilment is driven by Razorpay's webhook,
 * never by the phone. Double-charge rules live in ./pendingOrder.ts.
 */
import { api, ApiError } from '../api/client';
import { fetchOrder } from '../api/account';
import { classifyCreatePaymentError } from './pendingOrder';
import { razorpayPage } from './razorpayPage';

export type OpenPaymentResult =
  | { kind: 'open'; html: string }
  /** Paid in an earlier attempt (409 ORDER_ALREADY_PAID): never pay twice. */
  | { kind: 'already-paid' }
  /** The checkout expired (409): the server's own words, to show as they are. */
  | { kind: 'expired'; message: string };

export async function openOrderPayment(
  orderId: string,
  prefill: { name: string; email: string; phone: string },
): Promise<OpenPaymentResult> {
  let rp: { data?: { orderId?: string; amount?: number; keyId?: string } };
  try {
    rp = await api.post('/razorpay/create-order', { orderId, currency: 'INR' });
  } catch (err) {
    const outcome = classifyCreatePaymentError(err instanceof ApiError ? err : null);
    if (outcome === 'already-paid') return { kind: 'already-paid' };
    if (outcome === 'expired') return { kind: 'expired', message: (err as Error).message };
    throw err;
  }
  const d = rp.data;
  if (!d?.orderId || !d?.keyId || typeof d.amount !== 'number') throw new Error('Payment could not be started. Please try again.');
  return {
    kind: 'open',
    html: razorpayPage({ key: d.keyId, orderId: d.orderId, amount: d.amount, ...prefill }),
  };
}

/**
 * Ask the server to confirm a payment Razorpay already took. If that call fails,
 * the order itself may already show as paid (the webhook got there first).
 * `confirmed: false` means: the money may have left, do NOT offer to pay again.
 */
export async function confirmOrderPayment(orderId: string, response: Record<string, string>): Promise<{ confirmed: boolean; reason: string }> {
  try {
    await api.post('/razorpay/verify-payment', { ...response, orderId });
    return { confirmed: true, reason: '' };
  } catch (err) {
    const reason = (err as Error).message;
    try {
      return { confirmed: (await fetchOrder(orderId)).paymentStatus === 'paid', reason };
    } catch {
      return { confirmed: false, reason };
    }
  }
}
