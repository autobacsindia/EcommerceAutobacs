/**
 * Money actions on one order, the panel's own routes (RV web's order pages). The
 * server works out every amount and decides who may do what; these functions only
 * build the same paths and bodies the web sends.
 */
import type { Http } from './http';
import type { Frame, WorkOrder } from './types';
import type { ExtraCharge, ReceivedPurpose } from './queues';
import { withPhoto } from './tasks';
import type { RaisedPayment } from './money';
import { money, OFFLINE_REFUND_METHODS, type OfflineRefundMethod } from '../lib/money';
import { payeePayload, type PayeeDraft } from '../lib/payee';
import { isRealDate, istDate, istInstant } from '../lib/dates';
import { transferFields, type TransferDraft } from '../lib/deal';
import { rupees } from '../lib/format';

const e = encodeURIComponent;

export const orderMoneyPaths = {
  checkRazorpay: (orderId: string) => `/orders/${e(orderId)}/refunds/check-razorpay`,
  customerBank: (orderId: string) => `/staff/customer-bank/order/${e(orderId)}`,
  customerBankFull: (orderId: string) => `/staff/customer-bank/order/${e(orderId)}?reveal=1`,
  markRefunded: (orderId: string, cancellationId: string) => `/staff/work/orders/${e(orderId)}/refunds/${e(cancellationId)}/mark-refunded`,
  markNotRefunded: (orderId: string, cancellationId: string) => `/staff/work/orders/${e(orderId)}/refunds/${e(cancellationId)}/mark-not-refunded`,
  corrections: (orderId: string) => `/staff/orders/${e(orderId)}/price-corrections`,
  correction: (orderId: string, id: string, action: 'approve' | 'reject' | 'cancel' | 'pay') => `/staff/orders/${e(orderId)}/price-corrections/${e(id)}/${action}`,
  order: (id: string) => `/orders/${e(id)}`,
  status: (id: string) => `/orders/${e(id)}/status`,
  cancellations: (id: string) => `/orders/${e(id)}/cancellations`,
  refundOrder: (id: string) => `/orders/${e(id)}/refund`,
  refundAll: (id: string) => `/orders/${e(id)}/refund-all`,
  deals: () => '/payment-requests/deals',
  deal: (id: string, action?: 'remove') => `/payment-requests/deals/${e(id)}${action ? `/${action}` : ''}`,
  dealPart: () => '/payment-requests/supplier',
  swapSearch: (q: string) => `/staff/work/change-product/search?q=${e(q)}`,
  swap: (orderId: string, lineId: string) => `/staff/work/orders/${e(orderId)}/lines/${e(lineId)}/change-product`,
  settleSwap: (orderId: string, changeId: string) => `/staff/orders/${e(orderId)}/product-changes/${e(changeId)}/settle`,
  orderExtras: (orderId: string) => `/staff/orders/${e(orderId)}/extra-charges`,
  extra: (id: string, action?: 'void' | 'received' | 'price-change' | 'cancel' | 'payment-link' | 'bank-transfer' | 'refund') => `/staff/extra-charges/${e(id)}${action ? `/${action}` : ''}`,
  addReceived: (orderId: string) => `/staff/orders/${e(orderId)}/extra-received`,
  correctionQueue: (cursor?: string | null) => `/staff/price-corrections?tab=approval${cursor ? `&cursor=${e(cursor)}` : ''}`,
};

// ── Check Razorpay ───────────────────────────────────────────────────────────

/** Asks Razorpay what it already refunded and records what is missing here. Never sends money. */
export type RazorpayCheck = { message?: string; recorded?: unknown[]; settled?: unknown[]; unmatched?: unknown[] };

export function razorpayCheckText(r: RazorpayCheck): { text: string; tone: 'ok' | 'bad'; changed: boolean } {
  const changed = (r.recorded?.length ?? 0) + (r.settled?.length ?? 0) > 0;
  if (changed) return { text: r.message || 'Recorded the refund found on Razorpay.', tone: 'ok', changed };
  if (r.unmatched?.length) return { text: r.message || 'Razorpay shows a refund that does not match.', tone: 'bad', changed };
  return { text: r.message || 'Everything already matches Razorpay.', tone: 'ok', changed };
}

// ── the customer's bank account (for refunds and NEFT) ───────────────────────

export type CustomerBank = {
  account: {
    accountName: string;
    /** Masked. The full number comes only from `customerBankNumber`, and is never kept. */
    accountNumber: string;
    last4: string; ifsc: string; bankName: string; savedBy: string; updatedAt: string;
  } | null;
  canReveal: boolean;
  canSave: boolean;
  /** Accounts are saved under the customer's mobile; without one nothing can be saved. */
  hasMobile: boolean;
};
export type BankForm = { accountName: string; accountNumber: string; confirmAccountNumber: string; ifsc: string; bankName: string };
export const EMPTY_BANK: BankForm = { accountName: '', accountNumber: '', confirmAccountNumber: '', ifsc: '', bankName: '' };

const digits = (s: string) => s.replace(/[\s-]/g, '');

export function bankFormProblem(f: BankForm): string {
  const number = digits(f.accountNumber);
  if (f.accountName.trim().length < 2) return 'Enter the account holder’s name.';
  if (!/^\d{6,18}$/.test(number)) return 'Enter the account number (6 to 18 digits).';
  if (digits(f.confirmAccountNumber) !== number) return 'The two account numbers do not match.';
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(f.ifsc.trim().toUpperCase())) return 'Enter a valid IFSC code (e.g. HDFC0001234).';
  return '';
}

export const bankFormBody = (f: BankForm): BankForm => ({
  accountName: f.accountName.trim(),
  accountNumber: digits(f.accountNumber),
  confirmAccountNumber: digits(f.confirmAccountNumber),
  ifsc: f.ifsc.trim().toUpperCase(),
  bankName: f.bankName.trim(),
});

const bankView = (r: CustomerBank): CustomerBank => ({ account: r.account, canReveal: r.canReveal, canSave: r.canSave, hasMobile: r.hasMobile });

// ── a refund that went back outside Razorpay ─────────────────────────────────

export type PaidOutside = { offlineMethod: OfflineRefundMethod | ''; reference: string; paidAt: string };
export const newPaidOutside = (): PaidOutside => ({ offlineMethod: '', reference: '', paidAt: istDate() });

export function paidOutsideProblem(f: PaidOutside, today = istDate()): string {
  if (!f.offlineMethod) return 'Choose how it was paid back.';
  if (f.reference.trim().length < 3) return 'Enter the UTR, cheque or receipt number.';
  if (!isRealDate(f.paidAt) || f.paidAt > today) return 'Choose the day it was paid back.';
  return '';
}
/** `amount` is the refund the server says is owed; it accepts no other figure. */
export const paidOutsideBody = (f: PaidOutside, amount: number) => ({ offlineMethod: f.offlineMethod, reference: f.reference.trim(), paidAt: f.paidAt, amount });
export const methodLabel = (m: string) => OFFLINE_REFUND_METHODS.find((x) => x.value === m)?.label ?? m.replace(/_/g, ' ');

// ── amounts typed in ─────────────────────────────────────────────────────────

/** Is the typed amount one the server could take? `max` is the server's own ceiling. */
export function amountProblem(text: string, max?: number): string {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t) || Number(t) <= 0) return 'Enter the amount in rupees.';
  if (max !== undefined && Number(t) > max) return `At most ${rupees(max)}.`;
  return '';
}

// ── price corrections: money sent back on an order the customer keeps ────────

export type PriceCorrection = {
  id: string; sequence: number; lineId: string | null; lineName: string; deliveryFee?: boolean;
  amount: number; reason: string; reasonLabel: string; note: string;
  status: 'awaiting_approval' | 'approved' | 'paid' | 'rejected' | 'cancelled';
  raisedByName: string; raisedAt: string | null; decidedByName: string; decisionNote: string;
  payout: { method: string; methodLabel: string; reference: string; paidAt: string | null; recordedByName: string } | null;
  creditNoteNo: string; cancelReason: string;
  can: { approve: boolean; reject: boolean; pay: boolean; cancel: boolean };
};
export type PriceCorrections = {
  corrections: PriceCorrection[];
  /** `maxCorrection`: what each line can still be sent back, worked out by the server. */
  lines: { lineId: string; name: string; units: number; paid: number; maxCorrection: number }[];
  deliveryFees?: { charged: number; maxCorrection: number };
  summary: { orderTotal: number; sentBack: number; toSend: number; stillRefundable: number };
  reasons: { value: string; label: string }[];
  payoutMethods?: { value: string; label: string }[];
  canRaise: boolean;
  canRaiseFees?: boolean;
};
export type CorrectionQueueOrder = { orderId: string; orderTotal: number; orderStatus?: string; customerName: string; corrections: PriceCorrection[] };
export type CorrectionQueuePage = { rows: CorrectionQueueOrder[]; nextCursor: string | null };

export const DELIVERY_FEE = 'delivery_fee';
export const CORRECTION_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'info' | 'grey' }> = {
  awaiting_approval: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved — to send', tone: 'info' },
  paid: { label: 'Sent back', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'grey' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
};

/** `target`: an order line, or DELIVERY_FEE. */
export type CorrectionForm = { target: string; reason: string; amount: string; note: string };
/** What the money may be sent back for, with the server's ceilings. Delivery fees first, as on RV web. */
export function correctionTargets(v: PriceCorrections): { value: string; name: string; max: number }[] {
  const fees = v.canRaiseFees && v.deliveryFees && v.deliveryFees.charged > 0 ? [{ value: DELIVERY_FEE, name: 'Delivery fees', max: v.deliveryFees.maxCorrection }] : [];
  return [...fees, ...(v.canRaise ? v.lines.map((l) => ({ value: l.lineId, name: l.name, max: l.maxCorrection })) : [])];
}
export function correctionProblem(f: CorrectionForm, v: PriceCorrections): string {
  const target = correctionTargets(v).find((t) => t.value === f.target);
  if (!target) return 'Choose what the money is for.';
  if (target.max <= 0) return `Nothing is left to send back for ${target.name}.`;
  if (f.target !== DELIVERY_FEE && !f.reason) return 'Choose the reason.';
  return amountProblem(f.amount, target.max) || (f.note.trim().length < 5 ? 'Write a note (at least 5 characters).' : '');
}
/** `clientKey` stays the same for every press of one open form, so the server records it once. */
export const correctionBody = (f: CorrectionForm, clientKey: string) => ({
  clientKey, amount: Number(f.amount.trim()), note: f.note.trim(),
  ...(f.target === DELIVERY_FEE ? { reason: DELIVERY_FEE } : { reason: f.reason, lineId: f.target }),
});

export type CorrectionPayout = { method: string; reference: string; paidAt: string; creditNoteNo: string };
export function correctionPayoutProblem(f: CorrectionPayout, today = istDate()): string {
  const ref = f.reference.trim();
  if (!f.method) return 'Choose how the money went back.';
  if (f.method === 'razorpay' && !/^rfnd_[A-Za-z0-9]{6,40}$/.test(ref)) return 'Enter the Razorpay refund id. It starts with rfnd_.';
  if (!ref) return 'Enter the UTR, cheque or receipt number.';
  if (!isRealDate(f.paidAt) || f.paidAt > today) return 'Choose the day the money went back.';
  return '';
}
export const correctionPayoutBody = (f: CorrectionPayout) => ({
  method: f.method, reference: f.reference.trim(), paidAt: f.paidAt, ...(f.creditNoteNo.trim() ? { creditNoteNo: f.creditNoteNo.trim() } : {}),
});

// ── extra charges ────────────────────────────────────────────────────────────

/** A product on the order, for naming which one's price changed. */
export type ExtraLine = { lineId: string; name: string; quantity: number; price: number };
export const RECEIVED_PURPOSES: { value: ReceivedPurpose; label: string; hint: string }[] = [
  { value: 'product', label: 'Price change', hint: 'The product’s price went up and the customer paid the difference. The product shows at the new price. GST 18% is inside the amount. Counts in margin and Roav Points.' },
  { value: 'delivery', label: 'Delivery charge', hint: 'No GST. Not in margin or Roav Points.' },
  { value: 'packing', label: 'Packing charge', hint: 'No GST. Not in margin or Roav Points.' },
  { value: 'other', label: 'Other charge', hint: 'No GST. Not in margin or Roav Points.' },
];

export type ExtraEdit = { amount: string; reason: string; editReason: string };
export function extraEditProblem(f: ExtraEdit): string {
  if (f.reason.trim().length < 5) return 'Write the reason (at least 5 characters).';
  return amountProblem(f.amount) || (f.editReason.trim().length < 3 ? 'Say why you are changing it.' : '');
}
export const extraEditBody = (f: ExtraEdit) => ({ amount: Number(f.amount.trim()), reason: f.reason.trim(), editReason: f.editReason.trim() });

/** One order's extra charges. The server adds them up and says who may do what. */
export type OrderExtras = {
  extras: ExtraCharge[];
  totals: { original: number; extrasPaid: number; extrasRefunded: number; extrasRefundDue: number; extrasWaiting: number; finalAmount: number; gst?: { original: number; extras: number; total: number } };
  canAdd: boolean; canRecordReceived?: boolean;
  items?: ExtraLine[];
  priceChanges?: { lineId: string; original: number; added: number; total: number }[];
};

export type ExtraAsk = { amount: string; reason: string; confirmed: boolean };
export function extraAskProblem(f: ExtraAsk): string {
  const amount = amountProblem(f.amount);
  if (amount) return amount;
  if (f.reason.trim().length < 5) return 'Write the reason (at least 5 characters).';
  return f.confirmed ? '' : 'Confirm that the customer has agreed to pay this.';
}
/** `clientKey` stays the same for every press of one open form, so the server makes one extra. */
export const extraAskBody = (f: ExtraAsk, clientKey: string) => ({ amount: Number(f.amount.trim()), reason: f.reason.trim(), customerConfirmed: f.confirmed, clientKey });

/** `rev` is the entry as it was when the form opened: a save on top of someone else's change is refused. */
export type ReceivedEdit = { rev: number; amount: string; purpose: ReceivedPurpose | ''; lineId: string; reason: string; receivedOn: string; reference: string; proof: Frame[] };
export const MAX_RECEIVED_PROOF = 3;
export function receivedEditProblem(f: ReceivedEdit, lines: ExtraLine[], today = istDate()): string {
  if (f.purpose === 'product' && lines.length > 1 && !f.lineId) return 'Choose which product’s price changed.';
  const amount = amountProblem(f.amount);
  if (amount) return amount;
  if (!isRealDate(f.receivedOn) || f.receivedOn > today) return 'Choose the day the customer paid.';
  return f.reason.trim().length < 5 ? 'Write the reason for this payment.' : '';
}
/** The multipart fields, in the web's order. An emptied reference is sent, so the server clears it. */
export function receivedEditFields(f: ReceivedEdit): [string, string][] {
  return [
    ['amount', f.amount.trim()], ['purpose', f.purpose],
    ...(f.purpose === 'product' && f.lineId ? [['item', f.lineId] as [string, string]] : []),
    ['reason', f.reason.trim()], ['receivedOn', f.receivedOn], ['reference', f.reference.trim()], ['rev', String(f.rev)],
  ];
}

/** A new entry must carry the customer's screenshot; it counts as soon as it is saved. */
export const newReceivedProblem = (f: ReceivedEdit, lines: ExtraLine[], today = istDate()) =>
  (f.purpose ? '' : 'Choose what this payment was for.') || receivedEditProblem(f, lines, today) || (f.proof.length ? '' : 'Attach the screenshot of the customer’s payment.');
export function newReceivedFields(f: ReceivedEdit, clientKey: string): [string, string][] {
  return [
    ...receivedEditFields(f).filter(([k, v]) => k !== 'rev' && !(k === 'reference' && !v)),
    ['clientKey', clientKey],
  ];
}

// ── another product instead of one that is out of stock ──────────────────────

export type SwapProduct = {
  id: string; name: string; sku?: string; price: number; available: boolean;
  variants: { id: string; label: string; price: number; available: boolean }[];
};
export type SwapAsk = { product: string; variantId: string | null; quantity: number; absorb: boolean };
/** The server's amounts for the change, before anything is saved. */
export type SwapPreview = {
  old: { name: string; quantity: number; amount: number };
  next: { name: string; quantity: number; unitPrice: number; amount: number };
  difference: number; settlement: string; canAbsorb: boolean;
  orderTotal: { now: number; after: number }; notes: string[];
};
export type SwapForm = { quantity: string; variantId: string; absorb: boolean; absorbReason: string; agreedHow: string; agreedDate: string; agreedTime: string; agreedNote: string; proof: Frame[] };
const MIN_REASON = 5;

/** What to ask the server a preview for, or null while the choice is not complete. */
export function swapAsk(product: SwapProduct | null, f: Pick<SwapForm, 'quantity' | 'variantId' | 'absorb'>): SwapAsk | null {
  if (!product || (product.variants.length && !f.variantId)) return null;
  if (!/^[1-9]\d{0,2}$/.test(f.quantity) || Number(f.quantity) > 100) return null;
  return { product: product.id, variantId: f.variantId || null, quantity: Number(f.quantity), absorb: f.absorb };
}
export function swapProblem(f: SwapForm, p: SwapPreview | undefined, now = Date.now()): string {
  if (!p) return 'Choose the new product first.';
  if (f.absorb && p.difference > 0 && f.absorbReason.trim().length < MIN_REASON) return 'Write why the customer gets it at the old price.';
  if (!f.agreedHow) return 'Choose how the customer agreed.';
  if (!isRealDate(f.agreedDate) || !/^\d{2}:\d{2}$/.test(f.agreedTime)) return 'Choose when the customer agreed.';
  return Date.parse(istInstant(f.agreedDate, f.agreedTime)) > now ? 'The time the customer agreed cannot be in the future.' : '';
}
/** `difference` is the one the person saw: the server refuses if a price moved since. */
export function swapFields(ask: SwapAsk, difference: number, f: SwapForm, clientKey: string): [string, string][] {
  return [
    ['product', ask.product], ['quantity', String(ask.quantity)], ['expectedDifference', String(difference)],
    ['agreedHow', f.agreedHow], ['agreedAt', istInstant(f.agreedDate, f.agreedTime)], ['clientKey', clientKey],
    ...(ask.variantId ? [['variantId', ask.variantId] as [string, string]] : []),
    ...(f.agreedNote.trim() ? [['agreedNote', f.agreedNote.trim()] as [string, string]] : []),
    ...(ask.absorb ? [['absorb', 'true'], ['absorbReason', f.absorbReason.trim()]] as [string, string][] : []),
  ];
}
export const differenceText = (n: number) => (n > 0 ? `${rupees(n)} more to pay` : n < 0 ? `${rupees(-n)} to go back` : 'No difference');

// ── made to order: a supplier paid in parts ──────────────────────────────────

/** Who is paid and what for. `amount` is the advance (a new deal) or this part of an existing one. */
export type DealPay = {
  orderId: string; currency: string; amount: string; description: string; reference: string;
  /** The saved supplier (the server copies its bank details). Absent: `payee` is a new one. */
  supplierId?: string; payee?: PayeeDraft; saveSupplier: boolean; useCredit: boolean; marginReason: string; bills: Frame[]; qr: Frame[];
};
export type NewDeal = DealPay & { itemIds: string[]; agreedTotal: string; completionDate: string };

const isAmount = (t: string) => !amountProblem(t);
/** `max`: what the server says can still be asked for (a part), or the agreed total typed (an advance). */
export function dealPayProblem(f: Pick<DealPay, 'amount' | 'currency'>, max?: number, advance = false): string {
  if (!isAmount(f.amount)) return advance ? 'Enter the advance to pay now.' : 'Enter the amount.';
  if (max === undefined || Number(f.amount) <= max) return '';
  return advance ? `The advance cannot be more than the agreed total (${money(max, f.currency)}).` : `At most ${money(max, f.currency)} can be asked for now.`;
}
export function newDealProblem(f: Pick<NewDeal, 'amount' | 'currency' | 'agreedTotal' | 'completionDate'>): string {
  if (!isAmount(f.agreedTotal)) return 'Enter the total agreed with the supplier.';
  return dealPayProblem(f, Number(f.agreedTotal), true) || (isRealDate(f.completionDate) ? '' : 'Choose the day the supplier will finish making it.');
}
const payFields = (f: DealPay): [string, string][] => [
  ['description', f.description.trim()],
  ...(f.reference.trim() ? [['reference', f.reference.trim()] as [string, string]] : []),
  ...(f.supplierId ? [['supplierId', f.supplierId] as [string, string]]
    : f.payee ? [['payee', JSON.stringify(payeePayload(f.payee))], ...(f.saveSupplier ? [['saveSupplier', 'true']] : [])] as [string, string][] : []),
  ...(f.useCredit ? [['useCredit', 'true'] as [string, string]] : []),
  ...(f.marginReason.trim() ? [['marginReason', f.marginReason.trim()] as [string, string]] : []),
];
/** The deal and its advance in one request: the server saves both, or neither. */
export const newDealFields = (f: NewDeal): [string, string][] => [
  ['currency', f.currency], ['agreedTotal', f.agreedTotal.trim()], ['advance', f.amount.trim()], ['completionDate', f.completionDate], ['note', f.description.trim()],
  ['orderId', f.orderId], ['itemIds', JSON.stringify(f.itemIds)], ...payFields(f),
];
/** The next part, in the deal's own currency. The server refuses one past the agreed total, or while another waits. */
export const dealPartFields = (dealId: string, f: DealPay): [string, string][] => [
  ['currency', f.currency], [f.currency === 'INR' ? 'amount' : 'foreignAmount', f.amount.trim()], ['orderId', f.orderId], ['dealId', dealId], ...payFields(f),
];
export type DealEdit = { agreedTotal: string; completionDate: string; note: string };
export function dealEditProblem(f: DealEdit): string {
  if (!isAmount(f.agreedTotal)) return 'Enter the agreed total.';
  if (f.completionDate && !isRealDate(f.completionDate)) return 'Choose the completion date.';
  return f.note.trim().length < 3 ? 'Say why it changed.' : '';
}

// ── admin only: cancel an order or some items, and send the money back ───────

/** The few fields these actions need of GET /orders/:id. Nothing else of the order is kept. */
export type AdminOrder = {
  status: string; paymentStatus: string; customer: string;
  /** What Razorpay holds: the total, or less when a Razorpay offer paid part of it (server's figures). */
  paidAmount: number;
  /** Cancelled item by item: its refunds are per cancellation, never the whole order. */
  hasCancellations: boolean;
  refund: { status: string; failure: string; paidOutside: string } | null;
};
type AdminOrderRaw = {
  status: string; paymentStatus?: string; totalAmount: number; user?: { name?: string } | null; gatewayOffer?: { discount?: number; amountPaid: number } | null; cancellations?: unknown[];
  refundDetails?: { status?: string; failureReason?: string; offlineMethod?: string } | null;
};
export const adminOrderView = (o: AdminOrderRaw): AdminOrder => ({
  status: o.status, paymentStatus: o.paymentStatus ?? '', customer: o.user?.name || 'the customer',
  paidAmount: o.gatewayOffer?.discount ? o.gatewayOffer.amountPaid : o.totalAmount,
  hasCancellations: !!o.cancellations?.length,
  refund: o.refundDetails ? { status: o.refundDetails.status ?? '', failure: o.refundDetails.failureReason ?? '', paidOutside: o.refundDetails.offlineMethod ?? '' } : null,
});
/** RV web offers "cancelled" only from processing; the server refuses the rest. */
export const canCancelOrder = (o: AdminOrder) => o.status === 'processing';
/** A whole cancelled order whose captured money has not gone back yet. */
export const canRefundOrder = (o: AdminOrder) => o.status === 'cancelled' && o.paymentStatus === 'paid' && !o.hasCancellations && ['', 'pending', 'failed'].includes(o.refund?.status ?? '');

export type ItemCancellation = {
  _id: string; sequence: number; lines: { itemId: string; quantity: number }[];
  refund?: { productValuePaise?: number; amountPaise?: number; transferredPaise?: number; status: string; failureReason?: string } | null;
};
export type RemainingLine = { itemId: string; name: string | null; variantLabel?: string | null; quantity: number; packed: number };
export type Cancellations = { cancellations: ItemCancellation[]; remaining: RemainingLine[]; refundRepairNeeded: boolean };

/** The refunds "refund everything due" would send: each at the server's value, less what it moved to another order (as RV web). */
export function refundsDue(c: Cancellations): { id: string; sequence: number; rupees: number; failure: string }[] {
  return c.cancellations
    .filter((x) => x.refund?.status === 'pending' || x.refund?.status === 'failed')
    .map((x) => ({ id: x._id, sequence: x.sequence, rupees: ((x.refund?.productValuePaise ?? 0) - (x.refund?.transferredPaise ?? 0)) / 100, failure: x.refund?.status === 'failed' ? x.refund.failureReason ?? '' : '' }))
    .filter((x) => x.rupees > 0);
}

export const CANCEL_REASONS = [
  { value: 'out_of_stock', label: 'Out of stock' }, { value: 'customer_request', label: 'Customer asked for it' }, { value: 'duplicate_order', label: 'Duplicate order' },
  { value: 'fraud_suspected', label: 'Fraud suspected' }, { value: 'payment_issue', label: 'Payment issue' }, { value: 'quality_issue', label: 'Quality issue' }, { value: 'other', label: 'Other' },
];
export type CancelItems = { lines: { itemId: string; quantity: number }[]; reason: string; notes: string };
/** What was chosen, never more than the server says is left. Everything starts at none. */
export const cancelLines = (remaining: RemainingLine[], qty: Record<string, number>) =>
  remaining.map((l) => ({ itemId: l.itemId, quantity: Math.min(qty[l.itemId] ?? 0, l.quantity) })).filter((l) => l.quantity > 0);
export function cancelWarnings(remaining: RemainingLine[], qty: Record<string, number>): string[] {
  const packed = remaining.reduce((n, l) => n + Math.min(qty[l.itemId] ?? 0, l.packed), 0);
  const all = remaining.length > 0 && remaining.every((l) => (qty[l.itemId] ?? 0) >= l.quantity);
  return [
    ...(packed ? [`${packed} of these are already in a packed parcel. They will be taken back out of it. Check the box before it goes to the courier.`] : []),
    ...(all ? ['This cancels every remaining item, so the whole order will be marked cancelled and the customer emailed.'] : []),
  ];
}

export interface OrderMoneyApi {
  adminOrder(id: string): Promise<AdminOrder>;
  cancellations(id: string): Promise<Cancellations>;
  cancelOrder(id: string, notes: string): Promise<void>;
  /**
   * NO REPEAT GUARD on the server: the same request twice cancels twice as many. Never
   * send it again without reading `cancellations` first and choosing the items afresh.
   */
  cancelItems(id: string, f: CancelItems): Promise<string>;
  /** Every refund still due on an order cancelled item by item. Each one is sent once. */
  refundAll(id: string): Promise<string>;
  refundOrder(id: string): Promise<string>;
  /** Money that already went back outside Razorpay. */
  refundOrderOutside(id: string, f: PaidOutside, amount: number, notifyCustomer: boolean): Promise<string>;
  /** Refused (409) when the item already has a deal or a payment. */
  createDeal(f: NewDeal): Promise<RaisedPayment>;
  payDealPart(dealId: string, f: DealPay): Promise<RaisedPayment>;
  /** The same values again change nothing. */
  editDeal(dealId: string, f: DealEdit): Promise<void>;
  /** Only while nothing is asked for on it. */
  removeDeal(dealId: string): Promise<void>;
  swapSearch(q: string): Promise<SwapProduct[]>;
  swapPreview(orderId: string, lineId: string, ask: SwapAsk): Promise<SwapPreview>;
  /** The same clientKey twice makes one change. */
  swapProduct(orderId: string, lineId: string, ask: SwapAsk, difference: number, f: SwapForm, clientKey: string): Promise<void>;
  /** The customer will not pay the difference. Refused (409) once settled. */
  settleSwap(orderId: string, changeId: string, action: 'absorb' | 'undo', reason: string): Promise<void>;
  orderExtras(orderId: string): Promise<OrderExtras>;
  /** Asks Accounts to approve it. The same clientKey twice makes one extra. */
  askExtra(orderId: string, f: ExtraAsk, clientKey: string): Promise<ExtraCharge>;
  /** Money the customer has already paid outside the website. The same clientKey twice makes one entry. */
  addReceived(orderId: string, f: ReceivedEdit, clientKey: string): Promise<ExtraCharge>;
  /** Refused (409) once it is paid or a bank transfer waits on it. Also cancels its link. */
  cancelExtra(id: string): Promise<ExtraCharge>;
  /** One live link at a time: asking again answers with the same one. */
  sendExtraLink(id: string): Promise<ExtraCharge>;
  /** For Accounts to check. It is not paid until they confirm; the live link is cancelled. */
  recordExtraTransfer(id: string, amount: number, d: TransferDraft, files: Frame[]): Promise<void>;
  /** Admin. Claimed once on the server: a second one is refused. */
  refundExtraByRazorpay(id: string): Promise<ExtraCharge>;
  refundExtraOutside(id: string, f: PaidOutside): Promise<ExtraCharge>;
  extraLines(orderId: string): Promise<ExtraLine[]>;
  /** Until Accounts has decided. The same values again change nothing. */
  editExtra(id: string, f: ExtraEdit): Promise<ExtraCharge>;
  /** A wrong "money received" entry stops counting. Voiding it again answers with the voided entry. */
  voidExtra(id: string, reason: string): Promise<ExtraCharge>;
  editReceived(id: string, f: ReceivedEdit): Promise<ExtraCharge>;
  /** A paid extra shows as the product's new price. The same product again changes nothing. */
  extraPriceChange(id: string, lineId?: string): Promise<ExtraCharge>;
  priceCorrections(orderId: string): Promise<PriceCorrections>;
  correctionQueue(cursor?: string | null): Promise<CorrectionQueuePage>;
  /** Asks for approval. The same clientKey twice makes one record. */
  raiseCorrection(orderId: string, f: CorrectionForm, clientKey: string): Promise<PriceCorrection>;
  approveCorrection(orderId: string, id: string): Promise<PriceCorrection>;
  rejectCorrection(orderId: string, id: string, note: string): Promise<PriceCorrection>;
  cancelCorrection(orderId: string, id: string, reason: string): Promise<PriceCorrection>;
  /** Records how the money went back; sends nothing. The same reference twice is one payout. */
  payCorrection(orderId: string, id: string, f: CorrectionPayout): Promise<PriceCorrection>;
  /** Records a refund that has already gone back. Refused (409) when it is no longer owed. */
  markRefunded(orderId: string, cancellationId: string, f: PaidOutside, amount: number): Promise<WorkOrder>;
  markNotRefunded(orderId: string, cancellationId: string, reason: string): Promise<WorkOrder>;
  checkRazorpay(orderId: string): Promise<RazorpayCheck>;
  customerBank(orderId: string): Promise<CustomerBank>;
  /** The full account number. The server writes down who looked. Never cache it. */
  customerBankNumber(orderId: string): Promise<string>;
  saveCustomerBank(orderId: string, form: BankForm): Promise<CustomerBank>;
  removeCustomerBank(orderId: string): Promise<CustomerBank>;
}

export function createOrderMoneyApi({ http, isWeb }: { http: Http; isWeb: boolean }): OrderMoneyApi {
  const p = orderMoneyPaths;
  const raise = async (path: string, fields: [string, string][], f: DealPay) => {
    const form = new FormData();
    for (const [k, v] of fields) form.append(k, v);
    for (const [i, b] of f.bills.entries()) await withPhoto(form, b, isWeb, 'bill', i + 1);
    for (const q of f.supplierId ? [] : f.qr) await withPhoto(form, q, isWeb, 'qr');
    return (await http.upload<{ request: RaisedPayment }>(path, form)).request;
  };
  /** Words and the customer's receipts (`proof`), one multipart request. */
  const received = async (path: string, fields: [string, string][], files: Frame[]) => {
    const form = new FormData();
    for (const [k, v] of fields) form.append(k, v);
    for (const [i, file] of files.entries()) await withPhoto(form, file, isWeb, 'proof', i);
    return (await http.upload<{ extra: ExtraCharge }>(path, form)).extra;
  };
  const correct = async (path: string, body: unknown) => (await http.post<{ correction: PriceCorrection }>(path, body)).correction;
  return {
    adminOrder: async (id) => adminOrderView((await http.get<{ order: AdminOrderRaw }>(p.order(id))).order),
    cancellations: async (id) => {
      const r = await http.get<Partial<Cancellations>>(p.cancellations(id));
      return { cancellations: r.cancellations ?? [], remaining: r.remaining ?? [], refundRepairNeeded: r.refundRepairNeeded === true };
    },
    cancelOrder: async (id, notes) => { await http.put(p.status(id), { status: 'cancelled', reason: 'admin_update', ...(notes.trim() ? { notes: notes.trim() } : {}) }); },
    cancelItems: async (id, f) => (await http.post<{ message?: string }>(p.cancellations(id), { lines: f.lines, reason: f.reason, ...(f.notes.trim() ? { notes: f.notes.trim() } : {}) })).message || 'Items cancelled',
    refundAll: async (id) => (await http.post<{ message?: string }>(p.refundAll(id), {})).message || 'Refund sent',
    refundOrder: async (id) => (await http.post<{ message?: string }>(p.refundOrder(id), {})).message || 'Refund sent',
    refundOrderOutside: async (id, f, amount, notifyCustomer) => (await http.post<{ message?: string }>(p.refundOrder(id), { method: 'offline', ...paidOutsideBody(f, amount), notifyCustomer })).message || 'Refund recorded',
    createDeal: (f) => raise(p.deals(), newDealFields(f), f),
    payDealPart: (id, f) => raise(p.dealPart(), dealPartFields(id, f), f),
    editDeal: async (id, f) => { await http.put(p.deal(id), { agreedTotal: f.agreedTotal.trim(), completionDate: f.completionDate, note: f.note.trim() }); },
    removeDeal: async (id) => { await http.post(p.deal(id, 'remove'), { note: 'Removed from the order page' }); },
    swapSearch: async (q) => (await http.get<{ products: SwapProduct[] }>(p.swapSearch(q))).products,
    swapPreview: async (id, lineId, ask) => (await http.post<{ preview: SwapPreview }>(`${p.swap(id, lineId)}/preview`, ask)).preview,
    async swapProduct(id, lineId, ask, difference, f, clientKey) {
      const form = new FormData();
      for (const [k, v] of swapFields(ask, difference, f, clientKey)) form.append(k, v);
      for (const [i, file] of f.proof.entries()) await withPhoto(form, file, isWeb, 'proof', i);
      await http.upload(p.swap(id, lineId), form);
    },
    settleSwap: async (id, changeId, action, reason) => { await http.post(p.settleSwap(id, changeId), { action, reason: reason.trim() }); },
    orderExtras: (id) => http.get<OrderExtras>(p.orderExtras(id)),
    askExtra: async (id, f, key) => (await http.post<{ extra: ExtraCharge }>(p.orderExtras(id), extraAskBody(f, key))).extra,
    addReceived: (id, f, key) => received(p.addReceived(id), newReceivedFields(f, key), f.proof),
    cancelExtra: async (id) => (await http.post<{ extra: ExtraCharge }>(p.extra(id, 'cancel'), {})).extra,
    sendExtraLink: async (id) => (await http.post<{ extra: ExtraCharge }>(p.extra(id, 'payment-link'), {})).extra,
    recordExtraTransfer: async (id, amount, d, files) => { await received(p.extra(id, 'bank-transfer'), transferFields(amount, d), files); },
    refundExtraByRazorpay: async (id) => (await http.post<{ extra: ExtraCharge }>(p.extra(id, 'refund'), {})).extra,
    refundExtraOutside: async (id, f) => (await http.post<{ extra: ExtraCharge }>(p.extra(id, 'refund'), { method: 'offline', offlineMethod: f.offlineMethod, reference: f.reference.trim(), paidAt: f.paidAt })).extra,
    extraLines: async (id) => (await http.get<{ items?: ExtraLine[] }>(p.orderExtras(id))).items ?? [],
    editExtra: async (id, f) => (await http.put<{ extra: ExtraCharge }>(p.extra(id), extraEditBody(f))).extra,
    voidExtra: async (id, reason) => (await http.post<{ extra: ExtraCharge }>(p.extra(id, 'void'), { reason: reason.trim() })).extra,
    editReceived: (id, f) => received(p.extra(id, 'received'), receivedEditFields(f), f.proof),
    extraPriceChange: async (id, lineId) => (await http.post<{ extra: ExtraCharge }>(p.extra(id, 'price-change'), lineId ? { item: lineId } : {})).extra,
    priceCorrections: (id) => http.get<PriceCorrections>(p.corrections(id)),
    correctionQueue: (cursor) => http.get<CorrectionQueuePage>(p.correctionQueue(cursor)),
    raiseCorrection: (id, f, key) => correct(p.corrections(id), correctionBody(f, key)),
    approveCorrection: (id, cid) => correct(p.correction(id, cid, 'approve'), {}),
    rejectCorrection: (id, cid, note) => correct(p.correction(id, cid, 'reject'), { note: note.trim() }),
    cancelCorrection: (id, cid, reason) => correct(p.correction(id, cid, 'cancel'), { reason: reason.trim() }),
    payCorrection: (id, cid, f) => correct(p.correction(id, cid, 'pay'), correctionPayoutBody(f)),
    markRefunded: async (id, cid, f, amount) => (await http.post<{ order: WorkOrder }>(p.markRefunded(id, cid), paidOutsideBody(f, amount))).order,
    markNotRefunded: async (id, cid, reason) => (await http.post<{ order: WorkOrder }>(p.markNotRefunded(id, cid), { reason: reason.trim() })).order,
    checkRazorpay: (id) => http.post<RazorpayCheck>(p.checkRazorpay(id), {}),
    customerBank: async (id) => bankView(await http.get<CustomerBank>(p.customerBank(id))),
    customerBankNumber: async (id) => (await http.get<CustomerBank>(p.customerBankFull(id))).account?.accountNumber ?? '',
    saveCustomerBank: async (id, form) => bankView(await http.put<CustomerBank>(p.customerBank(id), bankFormBody(form))),
    removeCustomerBank: async (id) => bankView(await http.del<CustomerBank>(p.customerBank(id))),
  };
}
