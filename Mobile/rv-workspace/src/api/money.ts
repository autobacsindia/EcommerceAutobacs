/**
 * The money screens of the RV web staff panel, through its own endpoints
 * (nothing new on the server), called with the app's Bearer login:
 *
 *   Refunds (cancelled items)   POST /staff/work/orders/:id/lines/:itemId/refund { approve, note? }      accounts: approve (cancels the item
 *                               and sends the refund through Razorpay, server-side) or send back to sales
 *                               POST /staff/work/orders/:id/refunds/:cancellationId/send {}             send / retry a refund
 *   Return refunds              GET  /staff/returns/:id
 *                               POST /staff/returns/:id/refund-preview { serviceLines }                 the server's figure
 *                               POST /staff/returns/:id/refund { serviceLines, creditNoteNo?, expectedAmount, (offline: method,
 *                                    offlineMethod, reference, paidAt?) }
 *                               POST /staff/returns/:id/payout { bank…, serviceLines, creditNoteNo?, expectedAmount, formKey, rev? }
 *                               POST /staff/returns/:id/payout/cancel { rev }
 *                               POST /staff/returns/:id/payout/reveal                     admin/accounts: the full account number (audit-logged)
 *                               POST /staff/returns/:id/payout/pay { reference, paidAt?, via, rev }   admin: paid from the bank
 *                               POST /staff/returns/:id/payout/reject { reason, rev }     admin: send back to accounts
 *   Supplier payments           GET  /payment-requests/order/:orderId                                    an order's payments + deals
 *                               GET  /suppliers?prefix=                                                  the saved-supplier picker
 *                               POST /payment-requests/supplier (multipart)                              raise one
 *                               POST /payment-requests/:id/hold|release { note }                         accounts
 *                               POST /payment-requests/:id/credit { useCredit | creditToUse, rev }       supplier credit on it
 *   Supplier credit             GET  /suppliers/credit/owing, GET /suppliers/credit/pending?after=
 *                               POST /suppliers/credit/:entryId/approve|decline { note, rev }
 *   Supplier parts              POST /staff/work/orders/:id/lines/:itemId/parts { supplierName, what }
 *                               PATCH …/parts/:partId { what, supplierName? }
 *                               POST …/parts/:partId/change { supplierName, reasonCode, reasonNote }
 *                               POST …/parts/:partId/remove {}
 *                               POST …/parts/:partId/review { decision, note }                           accounts
 *                               GET  /staff/work/supplier-changes/pending?after=
 *
 * Money: every amount on these screens is the server's. The app sends what the
 * person typed (a bill amount, a reason) and the version it was looking at
 * (`expectedAmount`, `rev`, `formKey`, `clientId`) so the server can refuse a
 * stale or repeated request — the same fields RV web sends, no more.
 */
import type { SupplierRating } from './supplierFeedback';
import { payeePayload, type PayeeDraft } from '../lib/payee';
import type { Http } from './http';
import type { Frame, WorkOrder } from './types';
import { withPhoto } from './tasks';
import type { Bank, OfflineRefundMethod } from '../lib/money';

const enc = encodeURIComponent;

// ── return refunds ───────────────────────────────────────────────────────────

export type PayoutStatus = 'waiting_admin' | 'rejected' | 'cancelled' | 'paid';

/** A bank-transfer refund accounts sent to the admin to pay. The account number is always masked here. */
export type Payout = {
  status: PayoutStatus;
  statusLabel: string;
  accountName: string;
  accountNumber: string;
  ifsc: string;
  bankName: string;
  upiId: string;
  amount: number;
  requestedByName: string;
  requestedAt: string | null;
  /** The version the admin pays; sent back with edit / cancel so a stale screen is refused. */
  rev: number;
  decidedByName: string;
  rejectReason: string;
  revealedAt?: string | null;
  revealedByName?: string;
  can: { edit: boolean; cancel: boolean; pay: boolean; reject: boolean };
};

export type ReturnRefundDetail = {
  status?: string; finalAmount?: number; productValue?: number; shippingShare?: number;
  pickupDeduction?: number; pickupDeductionReason?: string | null; creditNoteNo?: string | null;
  serviceLines?: { orderItemId: string; name: string; amountPaise: number }[];
  deductionChanges?: { from: number; to: number; reason: string; byName?: string; at: string }[];
};

/** GET /staff/returns/:id — the parts the refund screen shows (returnService view). */
export type ReturnDetail = {
  id: string;
  ref: string;
  orderId: string;
  orderNumber: string | null;
  customer: string;
  status: string;
  stage: string;
  items: { name: string; quantity: number; reasonLabel: string }[];
  customerContact?: { name: string; phone: string };
  refundDetail: ReturnRefundDetail | null;
  /** 'gateway': Razorpay sends it. 'offline': the order was paid by bank transfer / cash. */
  refundRoute: 'gateway' | 'offline';
  payout?: Payout | null;
  can: { refund: boolean };
};

/** The server's refund figure for the choices on screen (returnRefundService previewRefund). */
export type RefundPreview = {
  breakdown: { goodsNet: number; shippingShare: number; service: number; pickupDeduction: number; restocking: number; total: number };
  refundNow: number;
  orderTotal: number;
  hasOurFault: boolean;
  fullRefundOnly: boolean;
  paidBy: string | null;
  serviceLineOptions: { orderItemId: string; name: string; quantity: number; netPaid: number; alreadyRefunded: boolean }[];
  /** This person may send it (anyone in accounts, or an admin — any amount). */
  canSend: boolean;
};

export type ReturnRefundInput = {
  serviceLines: string[];
  creditNoteNo: string;
  /** The figure on screen: the server sends its own and refuses (409) when it moved. */
  expectedAmount: number;
  /** Bank-transfer / cash orders: money already paid back, recorded with its reference. */
  offline?: { offlineMethod: OfflineRefundMethod; reference: string; paidAt: string };
};

/** The body RV web's ReturnRefundBox sends. Pure, tested. */
export function returnRefundBody(i: ReturnRefundInput): Record<string, unknown> {
  return {
    serviceLines: i.serviceLines.map((orderItemId) => ({ orderItemId })),
    creditNoteNo: i.creditNoteNo.trim() || undefined,
    expectedAmount: i.expectedAmount,
    ...(i.offline && { method: 'offline', offlineMethod: i.offline.offlineMethod, reference: i.offline.reference.trim(), paidAt: i.offline.paidAt || undefined }),
  };
}

export type PayoutInput = {
  bank: Bank;
  serviceLines: string[];
  creditNoteNo: string;
  expectedAmount: number;
  /** One per form opening: the server stores a repeated send once. */
  formKey: string;
  /** Editing the request that waits: the version on screen. */
  rev?: number;
};

/** How the admin paid a bank-transfer return refund (server PAYOUT_VIA). */
export const PAYOUT_VIA = [
  { value: 'bank_transfer', label: 'Bank transfer / NEFT / IMPS' },
  { value: 'upi', label: 'UPI' },
] as const;
export type PayoutVia = (typeof PAYOUT_VIA)[number]['value'];
export type PayoutPaidInput = { reference: string; paidAt: string; via: PayoutVia; rev: number };

/** The body RV web's PayoutWaiting sends on "I've paid — record it". Pure, tested. */
export function payoutPaidBody(i: PayoutPaidInput): Record<string, unknown> {
  return { reference: i.reference.trim(), paidAt: i.paidAt || undefined, via: i.via, rev: i.rev };
}

/** What stops "record it": the server wants a UTR / reference of at least 4 characters. */
export function payoutPaidProblem(i: Pick<PayoutPaidInput, 'reference'>): string {
  return i.reference.trim().length < 4 ? 'Enter the UTR / reference of the transfer — it is the proof the money moved.' : '';
}

/** The body RV web's PayoutForm sends. Pure, tested. */
export function payoutBody(i: PayoutInput): Record<string, unknown> {
  return {
    ...i.bank,
    ifsc: i.bank.ifsc.trim().toUpperCase(),
    serviceLines: i.serviceLines.map((orderItemId) => ({ orderItemId })),
    creditNoteNo: i.creditNoteNo.trim() || undefined,
    expectedAmount: i.expectedAmount,
    formKey: i.formKey,
    ...(i.rev != null && { rev: i.rev }),
  };
}

// ── supplier payments ────────────────────────────────────────────────────────

export type PaymentStatus = 'submitted' | 'approved' | 'on_hold' | 'paid' | 'declined' | 'cancelled';

/** One payment on an order (paymentRequestService forOrder). */
export type OrderPayment = {
  id: string;
  number: string;
  status: PaymentStatus;
  statusLabel: string;
  decisionNote?: string;
  hold?: { note: string; byName: string } | null;
  amount: number;
  currency?: string;
  foreignAmount?: number | null;
  itemIds: string[];
  itemNames: string[];
  payee: string;
  createdAt: string;
  partId?: string | null;
  kind?: 'supplier' | 'expense';
  categoryLabel?: string;
  partLabel?: string;
  /** Supplier credit used on it (the server's figure). */
  credit?: { amount: number } | null;
};

/** A made-to-order item paid in parts — every number is the server's (supplierDealService). */
export type SupplierDeal = {
  id: string;
  itemIds: string[];
  itemNames: string[];
  supplierName: string;
  currency: string;
  agreedTotal: number;
  paid: number;
  waiting: number;
  balanceDue: number;
  fullyPaid: boolean;
  completionDate?: string;
  /** What can still be asked for. */
  leftToAsk?: number;
  /** The day the advance was paid (recorded with the payment, never typed). */
  startDate?: string;
  /** Not INR: what the bank took so far. */
  rupeesPaid?: number;
  payments: {
    id: string; number: string; partLabel: string; amount: number; statusLabel: string;
    status?: string; rupees?: number | null; createdAt?: string; paidAt?: string | null; balanceAfter?: number | null;
  }[];
  history?: { at: string; byName: string; action: string; note: string }[];
  /** What the server lets this person do to it now. */
  can?: { raise: boolean; edit: boolean; remove: boolean };
};

/** A supplier bill we pay later, linked to the order. Read only; every figure is the server's. */
export type OrderBill = {
  id: string; number: string; supplier: { name: string }; billNumber: string;
  /** null until the bill's amount is known. */
  amount: number | null;
  paid: number; owed: number | null; waiting: number;
  state: 'unpaid' | 'part_paid' | 'paid' | 'cancelled'; stateLabel: string;
  payments: { id: string; number: string; statusLabel: string }[];
};
export type OrderPayments = { requests: OrderPayment[]; deals: SupplierDeal[]; bills: OrderBill[] };

export type CreditBalance = { currency: string; owed: number; owedText: string; pending?: number; pendingText?: string };

/** A saved supplier in the picker (GET /suppliers?prefix=). Account numbers come masked. */
export type PickedSupplier = {
  id: string;
  name: string;
  payment?: { method?: string; accountMasked?: string; upiId?: string; bankName?: string } | null;
  /** What they owe us, per currency — only for procurement, accounts and the admin (the server decides). */
  credit?: CreditBalance[];
  /** Only for procurement and the admin. */
  rating?: SupplierRating;
};

export type SupplierPaymentInput = {
  /** The bill as typed, in rupees — the server validates it (and takes supplier credit off itself). */
  amount: string;
  description: string;
  reference: string;
  /** The saved supplier. Absent: `payee` is a new one. */
  supplierId?: string;
  payee?: PayeeDraft;
  /** Keep the new one in the directory (needed when it is not for an order). */
  saveSupplier?: boolean;
  /** Not INR: `amount` is what was billed; the rupees are recorded when it is paid. */
  currency?: string;
  /** Their payment QR (one photo). */
  qr?: Frame[];
  useCredit: boolean;
  /** For an order's item (procurement). Absent: goods bought from a supplier, not for one order. */
  order?: { orderId: string; itemIds: string[]; partId?: string };
  /** Sent only when it is NOT for an order (as RV web does): the server stores a repeat once. */
  clientId: string;
  /** Below the minimum margin: the reason accounts will see (asked for only after the server says so). */
  marginReason: string;
  bills: Frame[];
};

/** The multipart fields RV web's PaymentRequestForm sends for a saved supplier, in rupees. Pure, tested. */
export function supplierPaymentFields(i: Omit<SupplierPaymentInput, 'bills' | 'qr'>): [string, string][] {
  const currency = i.currency || 'INR';
  const f: [string, string][] = [['currency', currency], [currency === 'INR' ? 'amount' : 'foreignAmount', i.amount.trim()], ['description', i.description.trim()]];
  if (i.reference.trim()) f.push(['reference', i.reference.trim()]);
  if (!i.order) f.push(['clientId', i.clientId]);
  if (i.supplierId) f.push(['supplierId', i.supplierId]);
  else if (i.payee) f.push(['payee', JSON.stringify(payeePayload(i.payee))]);
  if (!i.supplierId && i.saveSupplier) f.push(['saveSupplier', 'true']);
  if (i.useCredit) f.push(['useCredit', 'true']);
  if (i.order) {
    f.push(['orderId', i.order.orderId], ['itemIds', JSON.stringify(i.order.itemIds)]);
    if (i.order.partId) f.push(['partId', i.order.partId]);
  }
  if (i.marginReason.trim()) f.push(['marginReason', i.marginReason.trim()]);
  return f;
}

export type RaisedPayment = { id: string; number: string; status: PaymentStatus; paidByCredit?: boolean };

/** What the list says after a supplier payment was raised (RV web's notice). Pure, tested. */
export function raisedNotice(r: RaisedPayment): string {
  if (r.status === 'paid') return `${r.number} is paid fully from supplier credit — nothing to transfer. It is recorded under Paid.`;
  if (r.paidByCredit) return `${r.number} sent to accounts. Supplier credit pays all of it, so nothing is transferred — approving it closes it.`;
  return `${r.number} sent for approval.`;
}

// ── supplier credit ──────────────────────────────────────────────────────────

export type OwingRow = CreditBalance & { supplier: { id: string; name: string } };

export type CreditEntry = {
  id: string;
  kindLabel: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  statusLabel: string;
  supplier: { id: string; name: string };
  /** The server's text for the amount, in its currency, with its sign. */
  amountText: string;
  order: { id: string; number: string } | null;
  paymentRequest: { id: string; number: string } | null;
  date: string;
  reference: string;
  note: string;
  methodLabel?: string;
  createdByName: string;
  createdAt: string;
  /** Goes up with every edit; an approval names the version it saw. */
  rev: number;
  can: { approve: boolean; decline: boolean };
};
export type CreditPage = { entries: CreditEntry[]; nextAfter: string | null };

// ── supplier changes waiting for accounts ────────────────────────────────────

export type SupplierChange = {
  orderId: string;
  orderNumber: string;
  itemId: string;
  itemName: string;
  partId: string;
  what: string;
  from: string;
  to: string;
  reason: string;
  changedByName: string;
  changedAt: string | null;
  can: { review: boolean };
};
export type SupplierChangePage = { changes: SupplierChange[]; nextAfter: string | null };

// ── paths (pure, tested) ─────────────────────────────────────────────────────

const line = (orderId: string, itemId: string) => `/staff/work/orders/${enc(orderId)}/lines/${enc(itemId)}`;
const withAfter = (base: string, after?: string | null) => (after ? `${base}?after=${enc(after)}` : base);

export const moneyPaths = {
  lineRefund: (orderId: string, itemId: string) => `${line(orderId, itemId)}/refund`,
  sendRefund: (orderId: string, cancellationId: string) => `/staff/work/orders/${enc(orderId)}/refunds/${enc(cancellationId)}/send`,
  ret: (id: string) => `/staff/returns/${enc(id)}`,
  orderPayments: (orderId: string) => `/payment-requests/order/${enc(orderId)}`,
  pickSuppliers: (prefix: string) => `/suppliers?status=active&prefix=${enc(prefix.trim().slice(0, 60))}`,
  payment: (id: string) => `/payment-requests/${enc(id)}`,
  creditPending: (after?: string | null) => withAfter('/suppliers/credit/pending', after),
  orderCredit: (orderId: string, after?: string | null) => withAfter(`/suppliers/credit/by-order/${enc(orderId)}`, after),
  supplierCredit: (supplierId: string, after?: string | null) => withAfter(`/suppliers/${enc(supplierId)}/credit`, after),
  creditEntry: (entryId: string) => `/suppliers/credit/${enc(entryId)}`,
  parts: (orderId: string, itemId: string) => `${line(orderId, itemId)}/parts`,
  part: (orderId: string, itemId: string, partId: string) => `${line(orderId, itemId)}/parts/${enc(partId)}`,
  supplierChanges: (after?: string | null) => withAfter('/staff/work/supplier-changes/pending', after),
};

/** Approve the refund, or send it back to sales with a note. Pure, tested. */
export function refundReviewBody(i: { approve: boolean; note?: string }): Record<string, unknown> {
  return i.approve ? { approve: true } : { approve: false, note: (i.note ?? '').trim() };
}

// ── API ──────────────────────────────────────────────────────────────────────

export interface MoneyApi {
  /** Accounts: approve (the server cancels the item and sends the refund) or send back. Returns the order as it now is. */
  reviewRefund(orderId: string, itemId: string, input: { approve: boolean; note?: string }): Promise<WorkOrder>;
  /** Accounts: send / retry a refund the workflow recorded. */
  sendRefund(orderId: string, cancellationId: string): Promise<WorkOrder>;

  returnDetail(id: string): Promise<ReturnDetail>;
  refundPreview(id: string, serviceLines: string[]): Promise<RefundPreview>;
  sendReturnRefund(id: string, input: ReturnRefundInput): Promise<void>;
  requestPayout(id: string, input: PayoutInput): Promise<void>;
  cancelPayout(id: string, rev: number): Promise<void>;
  /** Admin / accounts: the full account number (the server logs who asked). */
  revealPayout(id: string): Promise<string>;
  /** Admin: the refund was paid from the bank — record its UTR (rev = the version looked at). */
  payPayout(id: string, input: PayoutPaidInput): Promise<void>;
  /** Admin: send it back to accounts with a reason. */
  rejectPayout(id: string, reason: string, rev: number): Promise<void>;

  orderPayments(orderId: string): Promise<OrderPayments>;
  pickSuppliers(prefix: string): Promise<PickedSupplier[]>;
  raiseSupplierPayment(input: SupplierPaymentInput): Promise<RaisedPayment>;
  holdPayment(id: string, note: string): Promise<void>;
  releasePayment(id: string): Promise<void>;
  setPaymentCredit(r: { id: string; rev?: number }, body: { useCredit: true } | { creditToUse: 0 }): Promise<void>;

  creditOwing(): Promise<{ suppliers: OwingRow[]; capped: boolean }>;
  /** One supplier's entries, newest first; what they owe comes with the first page. */
  supplierCredit(supplierId: string, after?: string | null): Promise<CreditPage & { balances?: CreditBalance[] }>;
  /** Supplier credit about one order, newest first. */
  orderCredit(orderId: string, after?: string | null): Promise<CreditPage>;
  creditPending(after?: string | null): Promise<CreditPage>;
  decideCredit(e: Pick<CreditEntry, 'id' | 'rev'>, action: 'approve' | 'decline', note: string): Promise<void>;

  addPart(orderId: string, itemId: string, body: { supplierName: string; what: string }): Promise<WorkOrder>;
  editPart(orderId: string, itemId: string, partId: string, body: { what: string; supplierName?: string }): Promise<WorkOrder>;
  changeSupplier(orderId: string, itemId: string, partId: string, body: { supplierName: string; reasonCode: string; reasonNote: string }): Promise<WorkOrder>;
  removePart(orderId: string, itemId: string, partId: string): Promise<WorkOrder>;
  reviewPart(orderId: string, itemId: string, partId: string, body: { decision: 'approve' | 'reject'; note: string }): Promise<WorkOrder>;
  supplierChanges(after?: string | null): Promise<SupplierChangePage>;
}

type OrderRes = { order: WorkOrder };

export function createMoneyApi({ http, isWeb = false }: { http: Http; isWeb?: boolean }): MoneyApi {
  const order = async (p: Promise<OrderRes>) => (await p).order;
  return {
    reviewRefund: (orderId, itemId, input) => order(http.post<OrderRes>(moneyPaths.lineRefund(orderId, itemId), refundReviewBody(input))),
    sendRefund: (orderId, cancellationId) => order(http.post<OrderRes>(moneyPaths.sendRefund(orderId, cancellationId), {})),

    returnDetail: async (id) => (await http.get<{ return: ReturnDetail }>(moneyPaths.ret(id))).return,
    refundPreview: async (id, serviceLines) =>
      (await http.post<{ preview: RefundPreview }>(`${moneyPaths.ret(id)}/refund-preview`, { serviceLines: serviceLines.map((orderItemId) => ({ orderItemId })) })).preview,
    sendReturnRefund: async (id, input) => { await http.post(`${moneyPaths.ret(id)}/refund`, returnRefundBody(input)); },
    requestPayout: async (id, input) => { await http.post(`${moneyPaths.ret(id)}/payout`, payoutBody(input)); },
    cancelPayout: async (id, rev) => { await http.post(`${moneyPaths.ret(id)}/payout/cancel`, { rev }); },
    revealPayout: async (id) => (await http.post<{ bank: { accountNumber: string } }>(`${moneyPaths.ret(id)}/payout/reveal`, {})).bank.accountNumber,
    payPayout: async (id, input) => { await http.post(`${moneyPaths.ret(id)}/payout/pay`, payoutPaidBody(input)); },
    rejectPayout: async (id, reason, rev) => { await http.post(`${moneyPaths.ret(id)}/payout/reject`, { reason: reason.trim(), rev }); },

    orderPayments: async (orderId) => {
      const r = await http.get<Partial<OrderPayments>>(moneyPaths.orderPayments(orderId));
      return { requests: r.requests ?? [], deals: r.deals ?? [], bills: r.bills ?? [] };
    },
    pickSuppliers: async (prefix) => (await http.get<{ suppliers?: PickedSupplier[] }>(moneyPaths.pickSuppliers(prefix))).suppliers ?? [],
    async raiseSupplierPayment(input) {
      const form = new FormData();
      for (const [k, v] of supplierPaymentFields(input)) form.append(k, v);
      for (let i = 0; i < input.bills.length; i++) await withPhoto(form, input.bills[i], isWeb, 'bill', i + 1);
      for (const q of input.qr ?? []) await withPhoto(form, q, isWeb, 'qr');
      const r = (await http.upload<{ request: RaisedPayment }>('/payment-requests/supplier', form)).request;
      return { id: r.id, number: r.number, status: r.status, paidByCredit: r.paidByCredit };
    },
    holdPayment: async (id, note) => { await http.post(`${moneyPaths.payment(id)}/hold`, { note: note.trim() }); },
    releasePayment: async (id) => { await http.post(`${moneyPaths.payment(id)}/release`, { note: '' }); },
    setPaymentCredit: async (r, body) => { await http.post(`${moneyPaths.payment(r.id)}/credit`, { ...body, ...(r.rev != null && { rev: r.rev }) }); },

    creditOwing: async () => {
      const r = await http.get<{ suppliers?: OwingRow[]; capped?: boolean }>('/suppliers/credit/owing');
      return { suppliers: r.suppliers ?? [], capped: r.capped === true };
    },
    supplierCredit: (id, after) => http.get<CreditPage & { balances?: CreditBalance[] }>(moneyPaths.supplierCredit(id, after)),
    orderCredit: (orderId, after) => http.get<CreditPage>(moneyPaths.orderCredit(orderId, after)),
    creditPending: (after) => http.get<CreditPage>(moneyPaths.creditPending(after)),
    decideCredit: async (e, action, note) => { await http.post(`${moneyPaths.creditEntry(e.id)}/${action}`, { note: note.trim(), rev: e.rev }); },

    addPart: (orderId, itemId, body) => order(http.post<OrderRes>(moneyPaths.parts(orderId, itemId), body)),
    editPart: (orderId, itemId, partId, body) => order(http.patch<OrderRes>(moneyPaths.part(orderId, itemId, partId), body)),
    changeSupplier: (orderId, itemId, partId, body) => order(http.post<OrderRes>(`${moneyPaths.part(orderId, itemId, partId)}/change`, body)),
    removePart: (orderId, itemId, partId) => order(http.post<OrderRes>(`${moneyPaths.part(orderId, itemId, partId)}/remove`, {})),
    reviewPart: (orderId, itemId, partId, body) => order(http.post<OrderRes>(`${moneyPaths.part(orderId, itemId, partId)}/review`, body)),
    supplierChanges: (after) => http.get<SupplierChangePage>(moneyPaths.supplierChanges(after)),
  };
}
