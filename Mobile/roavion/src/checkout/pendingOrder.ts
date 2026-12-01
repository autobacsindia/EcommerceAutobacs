/**
 * Retrying a payment must not create a second order.
 *
 * Before this, "Place order and pay" → cancel Razorpay → tap again created a
 * brand-new unpaid order every time, so one shopper could leave three pending
 * orders in the panel. Now the first order is remembered together with a
 * fingerprint of exactly what it was created from (items + delivery address).
 * The next tap re-opens payment for THAT order as long as nothing changed;
 * change the cart or the address and a fresh order is created instead.
 *
 * Nothing about money is decided here. The server priced the order when it was
 * created and `/razorpay/create-order` charges the order's stored total; it also
 * refuses (409) an order that is already paid or whose checkout expired.
 */

export interface PendingLine {
  productId: string;
  variantId?: string | null;
  quantity: number;
}

export interface PendingOrder {
  orderId: string;
  fingerprint: string;
}

/** Stable key for "this exact cart to this exact address". Order of lines is irrelevant. */
export function checkoutFingerprint(items: PendingLine[], address: Record<string, string>): string {
  const lines = items
    .map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`)
    .sort()
    .join('|');
  const addr = Object.keys(address)
    .sort()
    .map((k) => `${k}=${(address[k] ?? '').trim().toLowerCase()}`)
    .join('|');
  return `${lines}#${addr}`;
}

/** The pending order to reuse, or null when a new order must be created. */
export function reusableOrderId(pending: PendingOrder | null, fingerprint: string): string | null {
  return pending && pending.fingerprint === fingerprint ? pending.orderId : null;
}

export type CreatePaymentOutcome = 'already-paid' | 'expired' | 'other';

/** How to react when the server refuses to open payment for an order. */
export function classifyCreatePaymentError(err: { status?: number; code?: string } | null | undefined): CreatePaymentOutcome {
  if (!err || err.status !== 409) return 'other';
  return err.code === 'ORDER_ALREADY_PAID' ? 'already-paid' : 'expired';
}
