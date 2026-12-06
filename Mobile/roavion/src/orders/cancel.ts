/**
 * Customer order cancellation, display side.
 *
 * The SERVER decides whether an order can be cancelled and what is refunded
 * (services/orderStatusService.js canCustomerCancel, PUT /orders/:id/cancel).
 * These helpers only decide whether to SHOW the button and how to word the
 * server's answer, so the app never offers a cancel the server would refuse.
 */

/** The same reasons the website offers (Front-end lib/constants CANCELLATION_REASONS). */
export const CANCEL_REASONS = [
  { value: 'changed_mind', label: 'Changed my mind' },
  { value: 'better_price', label: 'Found a better price elsewhere' },
  { value: 'ordered_by_mistake', label: 'Ordered by mistake' },
  { value: 'payment_issue', label: 'Payment issues' },
  { value: 'other', label: 'Other' },
] as const;

export type CancelReason = (typeof CANCEL_REASONS)[number]['value'];

export const CANCEL_NOTES_MAX = 500;

/**
 * Show "Cancel order"? Only before anything has shipped. Once a parcel is on its
 * way the website can cancel the remaining items; the app sends the customer to
 * a return or to support instead, so it never offers a half-right cancel.
 */
export function canCancelOrder(status: string | null | undefined): boolean {
  const s = (status ?? '').toLowerCase();
  return s === 'awaiting_payment' || s === 'processing';
}

/** What to tell the customer once the server has cancelled the order. */
export function cancelResultText(res: {
  refundInitiated?: boolean;
  refundAmount?: number;
  refundTimeline?: string | null;
  message?: string;
}): string {
  if (res.refundInitiated && (res.refundAmount ?? 0) > 0) {
    const amount = `₹${Number(res.refundAmount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    return `Order cancelled. Your refund of ${amount} will reach you in ${res.refundTimeline || '3-5 business days'}.`;
  }
  return 'Order cancelled. Nothing was charged, so there is nothing to refund.';
}

/** Why the form cannot be sent yet, or '' when it can. */
export function cancelFormProblem(reason: string, notes: string): string {
  if (!CANCEL_REASONS.some((r) => r.value === reason)) return 'Please choose a reason.';
  if (notes.length > CANCEL_NOTES_MAX) return `Notes can be up to ${CANCEL_NOTES_MAX} characters.`;
  return '';
}
