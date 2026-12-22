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
  /**
   * Set when Razorpay reported the payment as made but the server has not yet
   * confirmed it (verify-payment failed, e.g. no signal). The money has left
   * the customer, so the next tap must CONFIRM this order, never pay again.
   */
  paidResponse?: Record<string, string>;
}

/** Stable key for "this exact cart to this exact address". Order of lines is irrelevant. */
export function checkoutFingerprint(
  items: PendingLine[],
  address: Record<string, string>,
  /** What changes the PRICE besides the cart: the coupon and the points asked for. */
  pricing: { couponCode?: string | null; redeemKarmaPoints?: number } = {},
): string {
  const lines = items
    .map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`)
    .sort()
    .join('|');
  const addr = Object.keys(address)
    .sort()
    .map((k) => `${k}=${(address[k] ?? '').trim().toLowerCase()}`)
    .join('|');
  // A coupon added or removed, or points switched on or off, means the unpaid order
  // from an earlier tap was priced differently, so it must not be paid as it stands.
  const coupon = (pricing.couponCode ?? '').trim().toUpperCase();
  const points = Math.max(0, Math.floor(pricing.redeemKarmaPoints || 0));
  const extra = coupon || points ? `#c=${coupon}#k=${points}` : '';
  return `${lines}#${addr}${extra}`;
}

/** The pending order to reuse, or null when a new order must be created. */
export function reusableOrderId(pending: PendingOrder | null, fingerprint: string): string | null {
  return pending && pending.fingerprint === fingerprint ? pending.orderId : null;
}

export type PayAction =
  | { kind: 'confirm'; orderId: string; response: Record<string, string> }
  | { kind: 'reuse'; orderId: string }
  | { kind: 'check'; orderId: string }
  | { kind: 'create' };

/**
 * What "Place order and pay" must do now (2026-12-18 double-charge fix).
 *
 * A payment that went through but is unconfirmed always wins, even if the cart
 * or address changed since: creating or paying another order there would
 * charge the customer twice. Otherwise reuse the unpaid order when nothing
 * changed, else check the earlier order and create a fresh one.
 */
export function nextPayAction(pending: PendingOrder | null, fingerprint: string): PayAction {
  if (pending?.paidResponse) return { kind: 'confirm', orderId: pending.orderId, response: pending.paidResponse };
  const reuse = reusableOrderId(pending, fingerprint);
  if (reuse) return { kind: 'reuse', orderId: reuse };
  // Changed since. The payment page may have closed after Razorpay took the money
  // without telling the app, so the server is asked about the earlier order first
  // (afterCheck); only then may a new one be created.
  return pending ? { kind: 'check', orderId: pending.orderId } : { kind: 'create' };
}

/** Remember that Razorpay took the money for this order, before asking the server to confirm. */
export function markPaid(pending: PendingOrder | null, orderId: string, response: Record<string, string>): PendingOrder {
  return { orderId, fingerprint: pending?.orderId === orderId ? pending.fingerprint : '', paidResponse: response };
}

export type CreatePaymentOutcome = 'already-paid' | 'confirming' | 'expired' | 'other';

/** How to react when the server refuses to open payment for an order. */
export function classifyCreatePaymentError(err: { status?: number; code?: string } | null | undefined): CreatePaymentOutcome {
  if (!err || err.status !== 409) return 'other';
  if (err.code === 'ORDER_ALREADY_PAID') return 'already-paid';
  // Razorpay already took a payment for this order and the server is confirming it:
  // keep this order (never start a new one) and show the server's words.
  if (err.code === 'PAYMENT_CONFIRMING') return 'confirming';
  return 'expired';
}

/**
 * May a new order be created, after asking the server to open payment for the
 * earlier one ('check')? `err` is null when the server agreed to take payment
 * for it, which means no money has arrived.
 *   create        nothing was paid on it (or it can no longer be paid)
 *   already-paid  it is paid: tell the customer, never carry on by itself
 *   stop          a payment is being confirmed, or we could not find out
 */
export function afterCheck(err: { status?: number; code?: string } | null): 'create' | 'already-paid' | 'stop' {
  if (!err) return 'create';
  const outcome = classifyCreatePaymentError(err);
  if (outcome === 'already-paid') return 'already-paid';
  if (outcome === 'expired') return 'create';
  // 404: not this customer's order any more. 400: it cannot take a payment at all.
  return err.status === 404 || err.status === 400 ? 'create' : 'stop';
}

/**
 * The earlier order, kept while the app is open: changing the cart means leaving
 * checkout, which would otherwise forget it. Kept per customer. Without the
 * payment response, so a reopened checkout asks the server instead.
 */
let remembered: { owner: string; pending: PendingOrder } | null = null;

export function rememberPending(owner: string, pending: PendingOrder | null): void {
  remembered = pending ? { owner, pending: { orderId: pending.orderId, fingerprint: pending.fingerprint } } : null;
}

export function recallPending(owner: string): PendingOrder | null {
  return remembered?.owner === owner ? remembered.pending : null;
}

/**
 * The Idempotency-Key for creating the order of this checkout attempt
 * (2026-12-18). The same cart to the same address keeps the same key until an
 * order exists, so a "Place order" retry after a timeout gets back the order
 * the first tap made instead of a second one. A changed cart/address is a new
 * attempt with a new key. `makeKey` is injected so tests are deterministic.
 */
export interface AttemptKey {
  fingerprint: string;
  key: string;
}

export function attemptKeyFor(prev: AttemptKey | null, fingerprint: string, makeKey: () => string): AttemptKey {
  return prev && prev.fingerprint === fingerprint ? prev : { fingerprint, key: makeKey() };
}

/**
 * The key after the server refused to open payment. An expired order can never be
 * paid, but its key would keep fetching that same order back (the server remembers
 * keys for 24 hours), so only then is it dropped. In every other case it stays: the
 * order may still be paid, or be paid already.
 */
export function keyAfterRefusal(prev: AttemptKey | null, outcome: CreatePaymentOutcome): AttemptKey | null {
  return outcome === 'expired' ? null : prev;
}
