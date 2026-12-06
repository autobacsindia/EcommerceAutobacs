/**
 * Pure rules for what a seller may do after a quotation exists — the same ones
 * RV web uses (components/staff/sales/QuotationDetail, SalesOrderPayment,
 * PaymentLinkCard, HoldControl). They decide what is SHOWN and build the
 * customer's WhatsApp text from the server's figures; nothing here works out
 * money. The server checks every request again.
 */
import type { PayDetails, SalesOrder } from '../api/types';
import { addDays, istDate } from './dates';
import { approvalBlocks } from './sales';

type Q = { status: string; approval?: { state: string } | null };

/** RV web's buttons on one quotation. */
export function quotationActions(q: Q): { editable: boolean; canCancel: boolean; canHold: boolean; canAccept: boolean; needsApproval: boolean } {
  const open = q.status === 'open';
  const editable = open || q.status === 'expired';
  const needsApproval = open && approvalBlocks(q.approval);
  // Above the limit and not approved for these prices: no accept (the server refuses too).
  return { editable, canCancel: editable, canHold: editable, canAccept: open && !needsApproval, needsApproval };
}

/** The follow-up day picker: today … 60 days on, starting three days out (HoldControl). */
export function holdDays(now: Date | number = Date.now()): { min: string; max: string; initial: string } {
  const today = istDate(now);
  return { min: today, max: addDays(today, 60), initial: addDays(today, 3) };
}

export function holdProblem(until: string, now: Date | number = Date.now()): string {
  const { min, max } = holdDays(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return 'Choose a follow-up date.';
  if (until < min) return 'The follow-up date cannot be in the past.';
  if (until > max) return 'Choose a follow-up date within 60 days.';
  return '';
}

export type PayState = {
  paid: boolean; open: boolean; transferWaiting: boolean; canPay: boolean; anyPaid: boolean;
  /** The server's figure no link covers yet; 0 when nothing is left to request. */
  toRequest: number;
  canRequestLink: boolean; canCancelOrder: boolean;
  /** Links that are not cancelled — "payment 1 of 2". */
  liveCount: number;
};

/** What the order's payment section shows (SalesOrderPayment). Flags only — every amount is the server's. */
export function payState(o: Pick<SalesOrder, 'status' | 'paymentStatus' | 'bankTransferPending' | 'payment'>): PayState {
  const parts = o.payment?.parts ?? [];
  const paid = o.paymentStatus === 'paid' || o.paymentStatus === 'refunded';
  const open = o.status === 'awaiting_payment' && !paid;
  // Recorded as paid by bank transfer: accounts is checking — no new link, no cancel.
  const transferWaiting = open && !!o.bankTransferPending;
  const canPay = open && !transferWaiting;
  const anyPaid = parts.some((p) => p.status === 'paid');
  const toRequest = o.payment?.amountToRequest ?? 0;
  return {
    paid, open, transferWaiting, canPay, anyPaid, toRequest,
    canRequestLink: canPay && !!o.payment && toRequest > 0,
    canCancelOrder: canPay && !anyPaid,
    liveCount: parts.filter((p) => p.status !== 'cancelled').length,
  };
}

export const PART_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'grey' }> = {
  paid: { label: 'Paid', tone: 'ok' },
  pending: { label: 'Waiting for payment', tone: 'warn' },
  expired: { label: 'Link expired', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
};

const firstName = (name: string | undefined) => (name ?? '').trim().split(/\s+/)[0] || 'there';

/** RV web's WhatsApp text for one payment link. `amount` is the server's part amount, already formatted. */
export function paymentMessage(o: { customerName?: string; orderNumber: string; amount: string; url: string }): string {
  return [
    `Hi ${firstName(o.customerName)}, thank you for choosing Autobacs India.`,
    `Order ${o.orderNumber} — amount payable ${o.amount}.`,
    `Pay securely with Razorpay (UPI, card or net banking): ${o.url}`,
    'This link is valid for 48 hours.',
  ].join('\n');
}

/** "AB-1 (payment 1 of 2)" — how RV web names a part in the message. */
export const partOrderNumber = (orderNumber: string, n: number, liveCount: number) => `${orderNumber} (payment ${n} of ${liveCount})`;

/** Only a Razorpay link the server sent is ever shared: https, nothing else. */
export function safePaymentUrl(url: string | null | undefined): string | null {
  return url && /^https:\/\/[^\s]+$/i.test(url) ? url : null;
}

/** Above this, a GPay / UPI payment is asked to come by bank transfer (the server prints the same line). */
export const QR_LIMIT = 50000;

/** RV web's WhatsApp text for bank / other pay details (utils/salesPayDetails.js). `total` is the server's order total, formatted. */
export function payDetailsMessage(o: { orderNumber: string; totalAmount: number; customer: { name?: string } }, d: PayDetails, total: string): string {
  const bank = (b: NonNullable<PayDetails['bank']>) => [
    `Account name: ${b.accountName}`, `Account number: ${b.accountNumber}`, `IFSC: ${b.ifsc}`, ...(b.bankName ? [`Bank: ${b.bankName}`] : []),
  ];
  const lines = [`Hi ${firstName(o.customer.name)}, thank you for your order ${o.orderNumber}. Amount to pay: ${total}.`, ''];
  if (d.method === 'bank' && d.bank) lines.push('Pay by bank transfer (NEFT / RTGS / IMPS):', ...bank(d.bank));
  if (d.method === 'upi_qr') {
    lines.push(`Pay by GPay / UPI: scan the QR we sent${d.upiId ? ` or pay to ${d.upiId}` : ''}.`);
    if (o.totalAmount > QR_LIMIT) lines.push('For amounts above ₹50,000, please pay by bank transfer.');
    if (d.bank) lines.push('', 'Bank transfer:', ...bank(d.bank));
  }
  if (d.method === 'other') lines.push(d.note);
  else if (d.note) lines.push('', d.note);
  lines.push('', 'After paying, please send us the payment screenshot or the UTR / transaction number.');
  return lines.join('\n');
}
