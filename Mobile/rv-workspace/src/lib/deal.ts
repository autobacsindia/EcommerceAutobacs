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

type Carkart = { status: string; partner?: { unclaimed: boolean; shared: boolean } | null };

/** The status chip: a Carkart request the buyer cannot see yet says so (RV web quotationStatus). */
export function quotationChip(q: Carkart): { label: string; waiting: boolean } | null {
  if (!q.partner || q.status !== 'open' || q.partner.shared) return null;
  return { label: q.partner.unclaimed ? 'New request' : 'Not shared with the buyer yet', waiting: true };
}

/** What a Carkart request needs next. `take`: nothing else works until a seller has it. */
export function carkartStep(q: Carkart & Pick<Q, 'approval'>): 'take' | 'approval' | 'share' | 'shared' | null {
  const p = q.partner;
  if (!p) return null;
  if (p.unclaimed) return q.status === 'open' || q.status === 'expired' ? 'take' : null;
  if (q.status !== 'open') return null;
  if (p.shared) return 'shared';
  return approvalBlocks(q.approval) ? 'approval' : 'share';
}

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
  /** "Customer already paid — attach receipt": an unpaid order no link has been paid on (BankTransferForm). */
  canRecordTransfer: boolean;
  /** Nothing chosen yet: no pay details saved and no link made — RV web asks "How will the customer pay?". */
  nothingChosen: boolean;
  /** Links that are not cancelled — "payment 1 of 2". */
  liveCount: number;
};

/** What the order's payment section shows (SalesOrderPayment). Flags only — every amount is the server's. */
export function payState(o: Pick<SalesOrder, 'status' | 'paymentStatus' | 'bankTransferPending' | 'payment' | 'payDetails'>): PayState {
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
    canRecordTransfer: canPay && !anyPaid,
    nothingChosen: canPay && !o.payDetails && parts.length === 0,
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

// ── Splitting a payment into several links (RV web SalesOrderPayment → RequestPayment) ──

/** The server takes 1–10 parts of ₹1 … ₹1,00,00,000 each (validatePaymentParts). */
export const MAX_PARTS = 10;
const paise = (n: number) => Math.round(n * 100);

/** RV web's "Split evenly": whole rupees, the last part takes the rest. A suggestion for the boxes, nothing more. */
export function evenSplit(amount: number, parts: number): number[] {
  if (parts <= 1) return [amount];
  const each = Math.floor(amount / parts);
  const out = Array.from({ length: parts - 1 }, () => each);
  out.push(Math.round((amount - each * (parts - 1)) * 100) / 100);
  return out;
}

/** Digits and a dot only, as RV web's amount boxes. */
export const cleanAmount = (text: string) => text.replace(/[^\d.]/g, '');

export type SplitCheck = {
  /** What is sent: the typed amounts as numbers — RV web's `amounts.map(Number)`. */
  values: number[];
  /** The server's amount to request minus what is typed (a check on this phone only; the server decides). */
  left: number;
  invalid: boolean;
  /** The button is on: every part is at least ₹1 and the check comes to zero. */
  ok: boolean;
};

/**
 * A CHECK ONLY, so the seller sees a typing slip before sending. `toRequest` is
 * the server's `payment.amountToRequest`; the server refuses any set of parts
 * that does not add up to it, and what it saved is what the screen shows after.
 */
export function splitCheck(toRequest: number, amounts: string[]): SplitCheck {
  const values = amounts.map((a) => Number(a));
  const entered = values.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
  const left = (paise(toRequest) - paise(entered)) / 100;
  const invalid = amounts.length < 1 || amounts.length > MAX_PARTS || amounts.some((a) => a.trim() === '') || values.some((v) => !Number.isFinite(v) || v < 1);
  return { values, left, invalid, ok: !invalid && left === 0 };
}

// ── Bank / GPay-QR / other pay details (RV web PayDetails → PayDetailsForm) ──

export type PayMethod = PayDetails['method'];
export const PAY_METHODS: { value: PayMethod; label: string }[] = [
  { value: 'bank', label: 'Bank transfer' },
  { value: 'upi_qr', label: 'GPay / UPI QR' },
  { value: 'other', label: 'Other' },
];
export const QR_LIMIT_NOTE = 'For amounts above ₹50,000, please pay by bank transfer.';

export type BankDraft = { accountName: string; accountNumber: string; ifsc: string; bankName: string };
export type PayDetailsDraft = { method: PayMethod; bank: BankDraft; upiId: string; note: string };

export function payDetailsDraft(was: PayDetails | null | undefined): PayDetailsDraft {
  return {
    method: was?.method ?? 'bank',
    bank: {
      accountName: was?.bank?.accountName ?? '', accountNumber: was?.bank?.accountNumber ?? '',
      ifsc: was?.bank?.ifsc ?? '', bankName: was?.bank?.bankName ?? '',
    },
    upiId: was?.upiId ?? '',
    note: was?.note ?? '',
  };
}

const hasBank = (b: BankDraft) => Object.values(b).some((v) => v.trim());

/**
 * What stops the save before it is sent ('' = send it) — the same "required"
 * boxes as RV web's form. The server checks every field again (account number,
 * IFSC, UPI ID) and its own message is shown if it refuses.
 */
export function payDetailsProblem(d: PayDetailsDraft, qr: { picked: boolean; saved: boolean }): string {
  if (d.method === 'bank' && !(d.bank.accountName.trim() && d.bank.accountNumber.trim() && d.bank.ifsc.trim())) {
    return 'Enter the account holder, account number and IFSC.';
  }
  if (d.method === 'upi_qr' && !qr.picked && !qr.saved) return 'Attach the GPay / UPI QR image.';
  if (d.method === 'other' && d.note.trim().length < 3) return 'Say how the customer should pay (e.g. cash at the office).';
  return '';
}

/** The multipart text fields, exactly as RV web sends them (the QR picture goes beside them as `qr`). */
export function payDetailsFields(d: PayDetailsDraft): [string, string][] {
  const out: [string, string][] = [['method', d.method]];
  if (d.method !== 'other' && (d.method === 'bank' || hasBank(d.bank))) {
    out.push(['bank', JSON.stringify({ ...d.bank, accountNumber: d.bank.accountNumber.replace(/\s+/g, ''), ifsc: d.bank.ifsc.trim().toUpperCase() })]);
  }
  if (d.method === 'upi_qr') out.push(['upiId', d.upiId.trim()]);
  out.push(['note', d.note.trim()]);
  return out;
}

// ── "Customer already paid — attach receipt" (RV web BankTransferForm) ──

export type TransferDraft = { reference: string; paidOn: string; note: string };

/** What stops it before sending ('' = send). The server checks the UTR, the date and every file's bytes again. */
export function transferProblem(d: TransferDraft, fileCount: number, now: Date | number = Date.now()): string {
  if (!fileCount) return 'Add the payment screenshot or receipt from the customer.';
  if (!d.reference.trim()) return 'Enter the UTR / bank or UPI reference from the receipt.';
  if (d.reference.trim().length > 40) return 'The UTR / reference is too long (40 characters at most).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.paidOn)) return 'Enter the date the customer paid.';
  if (d.paidOn > istDate(now)) return 'The payment date cannot be in the future.';
  return '';
}

/**
 * The multipart text fields, exactly as RV web sends them (receipts go beside
 * them as `proof`). `serverTotal` is the order total the SERVER sent, passed
 * straight back: the server refuses anything but the full order amount.
 * RV web also sends `slipRead` when its slip reader filled the boxes; the phone
 * does not read slips, so it never sends that field.
 */
export function transferFields(serverTotal: number, d: TransferDraft): [string, string][] {
  const out: [string, string][] = [['amount', String(serverTotal)], ['reference', d.reference.trim()], ['paidOn', d.paidOn]];
  if (d.note.trim()) out.push(['note', d.note.trim()]);
  return out;
}
