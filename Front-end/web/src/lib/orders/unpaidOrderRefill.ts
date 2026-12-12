/**
 * An unpaid order whose cart can be put back.
 *
 * The server empties the cart when an order is created (before payment), so a
 * shopper whose payment never went through has an order and no cart. While the
 * order can still be paid, "Retry Payment" is the way forward. Once it can't —
 * the checkout's money holds lapsed (`holdsReleasedAt`, ~2 h) or it was cancelled — the only way forward was re-adding each item with "Buy Again".
 *
 * Display only: the refill goes through the normal add-to-cart API, which prices
 * every line from the live catalogue. Nothing here touches an amount or the order.
 */
export interface RefillableOrder {
  status: string;
  paymentStatus?: string;
  holdsReleasedAt?: string | null;
  items: Array<{
    product?: { _id: string } | null;
    quantity: number;
    variantId?: string | null;
    custom?: boolean;
  }>;
}

const NEVER_PAID_PAYMENT_STATUSES = new Set(['', 'pending', 'failed', 'cancelled', 'expired']);

const wasNeverPaid = (order: RefillableOrder) =>
  NEVER_PAID_PAYMENT_STATUSES.has((order.paymentStatus ?? '').toLowerCase());

/** The server refuses to take payment for this order any more (see razorpay create-order). */
export function isUnpaidCheckoutExpired(order: RefillableOrder): boolean {
  return wasNeverPaid(order) && !!order.holdsReleasedAt;
}

export function refillLines(order: RefillableOrder) {
  return order.items
    .filter((item) => item.custom !== true && !!item.product?._id && (item.quantity ?? 0) > 0)
    .map((item) => ({
      productId: item.product!._id,
      quantity: item.quantity,
      variantId: item.variantId ?? null,
    }));
}

export function canRefillCartFromOrder(order: RefillableOrder): boolean {
  if (!wasNeverPaid(order)) return false;
  // Only what create-order actually refuses counts as closed. A `failed` or `expired`
  // paymentStatus is NOT: Retry Payment re-issues the Razorpay order for those, and
  // offering both ways forward invites a second, duplicate order.
  const closed = isUnpaidCheckoutExpired(order) || order.status.toLowerCase() === 'cancelled';
  return closed && refillLines(order).length > 0;
}
