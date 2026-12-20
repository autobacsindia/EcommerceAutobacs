/**
 * What the customer may do with one order, mirroring the website's order page
 * (Front-end/web/src/app/orders/[id]/page.tsx + lib/orders/unpaidOrderRefill.ts +
 * lib/orderFulfilment.ts). Pure, so it runs under `node --test`.
 *
 * These only decide which BUTTONS show. The server re-checks every one of them:
 * Razorpay create-order refuses a paid or expired order (409), DELETE /orders/:id
 * refuses anything but a cancelled / payment-failed order, add-to-cart prices every
 * line from the live catalogue, and a review is refused for an item not bought.
 */

export interface ActionOrder {
  status: string;
  paymentStatus: string;
  /** Set by the server when the unpaid checkout's holds lapsed (~2 h): it can no longer be paid. */
  holdsReleasedAt: string | null;
  /** The order's payment record, if any: its method and status. */
  payment: { method: string; status: string } | null;
  items: { productId: string | null; variantId: string | null; quantity: number; custom: boolean; itemId: string | null }[];
  shipments: { status: string; lines: { itemId: string; quantity: number }[] }[];
  /** Units cancelled per order line (part-cancelled orders). */
  cancellations: { lines: { itemId: string; quantity: number }[] }[];
}

const NEVER_PAID = new Set(['', 'pending', 'failed', 'cancelled', 'expired']);
const wasNeverPaid = (o: Pick<ActionOrder, 'paymentStatus'>) => NEVER_PAID.has((o.paymentStatus ?? '').toLowerCase());

/** The server refuses to take payment for this order any more. */
export function isUnpaidCheckoutExpired(o: Pick<ActionOrder, 'paymentStatus' | 'holdsReleasedAt'>): boolean {
  return wasNeverPaid(o) && !!o.holdsReleasedAt;
}

/** Same rule as the website's "Retry Payment" button. */
export function canPayNow(o: ActionOrder): boolean {
  if ((o.paymentStatus ?? '').toLowerCase() === 'paid') return false;
  if (isUnpaidCheckoutExpired(o)) return false;
  const status = (o.status ?? '').toLowerCase();
  if (['delivered', 'cancelled', 'returned', 'shipped'].includes(status)) return false;
  if (o.payment) {
    if (o.payment.method === 'cod') return false;
    const ps = (o.payment.status || 'pending').toLowerCase();
    return ps === 'failed' || ps === 'pending';
  }
  return status !== 'processing'; // processing with no payment record = already paid
}

/** The lines that can go back into the cart (never a service line, never a removed product). */
export function refillLines(o: Pick<ActionOrder, 'items'>): { productId: string; quantity: number; variantId: string | null }[] {
  return o.items
    .filter((i) => !i.custom && !!i.productId && (i.quantity ?? 0) > 0)
    .map((i) => ({ productId: i.productId as string, quantity: i.quantity, variantId: i.variantId ?? null }));
}

/**
 * "Put these items back in my cart": only for a never-paid order that can no
 * longer be paid (expired or cancelled). A failed/expired PAYMENT alone is not
 * enough: Pay now still works there, and offering both invites a duplicate order.
 */
export function canRefillCart(o: ActionOrder): boolean {
  if (!wasNeverPaid(o)) return false;
  const closed = isUnpaidCheckoutExpired(o) || (o.status ?? '').toLowerCase() === 'cancelled';
  return closed && refillLines(o).length > 0;
}

/** Same as the website: only a cancelled order offers "Delete order". */
export function canDeleteOrder(status: string): boolean {
  return (status ?? '').toLowerCase() === 'cancelled';
}

/** Wording after a refill: how many lines went in, and how many the server refused. */
export function refillResultText(added: number, failed: number): { message: string; tone: 'success' | 'error' | 'info' } {
  if (added === 0) return { message: 'These items can’t be added right now — they may be out of stock.', tone: 'error' };
  if (failed > 0) return { message: `${added} item(s) added. ${failed} couldn’t be added — they may be out of stock.`, tone: 'info' };
  return { message: 'Items are back in your cart', tone: 'success' };
}

// ── per-line review ─────────────────────────────────────────────────────────

const COMMITTED = ['packed', 'shipped', 'delivered'];

/**
 * Where one line has got to; null on an order with no parcels (older orders).
 * The least advanced parcel wins, and units still owed keep it `pending`.
 */
export function lineFulfilment(o: Pick<ActionOrder, 'shipments' | 'cancellations'>, itemId: string, quantity: number):
  'delivered' | 'shipped' | 'packed' | 'pending' | null {
  if (!o.shipments.length) return null;
  const carrying = o.shipments.filter((s) => COMMITTED.includes(s.status) && s.lines.some((l) => l.itemId === itemId));
  if (!carrying.length) return 'pending';
  if (quantity > 0) {
    const cancelled = o.cancellations.reduce(
      (n, c) => n + c.lines.filter((l) => l.itemId === itemId).reduce((m, l) => m + (l.quantity || 0), 0), 0);
    const live = Math.max(0, quantity - cancelled);
    if (live === 0) return 'pending';
    const committed = carrying.reduce(
      (n, s) => n + s.lines.filter((l) => l.itemId === itemId).reduce((m, l) => m + (l.quantity || 0), 0), 0);
    if (committed < live) return 'pending';
  }
  if (carrying.some((s) => s.status === 'packed')) return 'packed';
  if (carrying.some((s) => s.status === 'shipped')) return 'shipped';
  return 'delivered';
}

/** "Write a review" shows once THIS line has arrived (not when the whole order has). */
export function canReviewLine(o: ActionOrder, line: ActionOrder['items'][number]): boolean {
  if (!line.productId || line.custom) return false;
  const state = line.itemId ? lineFulfilment(o, line.itemId, line.quantity) : null;
  return state === null ? ['delivered', 'returned'].includes((o.status ?? '').toLowerCase()) : state === 'delivered';
}

// ── after paying ────────────────────────────────────────────────────────────

/** How long the order screen keeps re-reading the order after a payment (webhook + sweep). */
export const CONFIRM_POLL_MS = 4_000;
export const CONFIRM_WINDOW_MS = 2 * 60 * 1000;

/** Keep re-reading the order? Only until the server shows it paid, and never past the window. */
/** The server has not yet shown this order as paid. */
export function awaitingConfirmation(o: Pick<ActionOrder, 'status' | 'paymentStatus'>): boolean {
  return (o.status ?? '').toLowerCase() === 'awaiting_payment' && o.paymentStatus !== 'paid';
}

export function keepConfirming(o: Pick<ActionOrder, 'status' | 'paymentStatus'>, startedAt: number | null, now: number): boolean {
  if (startedAt === null) return false;
  return awaitingConfirmation(o) && now - startedAt <= CONFIRM_WINDOW_MS;
}

// ── extra charges ───────────────────────────────────────────────────────────

/** Only an https pay link is opened in the browser. */
export function safePayUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}
