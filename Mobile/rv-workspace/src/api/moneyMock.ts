/**
 * Demo data for the money screens (EXPO_PUBLIC_WS_MOCK=1): refunds, return
 * refunds, supplier payments, supplier credit and supplier parts. Made up, in
 * memory, nothing sent anywhere. Every amount is a fixed demo figure standing in
 * for the server's — nothing is worked out here.
 */
import { ApiError } from './http';
import type {
  CreditEntry, MoneyApi, OrderPayment, OwingRow, PickedSupplier, RefundPreview, ReturnDetail, SupplierChange, SupplierDeal,
} from './money';
import type { SupplierPart, WorkOrder } from './types';
import { mockWorkOrder, setMockWorkOrder } from './mock';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

/** The demo order accounts opens from Refunds: one item waiting for approval, one refund that failed. */
export const MOCK_REFUND_ORDER: WorkOrder = {
  id: 'o5', orderNumber: 'AB-24098', createdAt: ago(60), paidAt: ago(59), status: 'processing', paymentStatus: 'paid', totalAmount: 9300,
  source: 'website', soldBy: 'Website', customer: { name: 'Nisha Thomas', email: 'nisha@example.test', phone: '9800000031' }, city: 'Kottayam',
  summary: 'Refund approval', summaryStage: 'accounts_approval',
  shippingAddress: { fullName: 'Nisha Thomas', city: 'Kottayam', state: 'Kerala', postalCode: '686001' },
  lines: [
    { itemId: 'r1', name: 'Roof rail set', sku: 'RR-12', variantLabel: 'Black', quantity: 1, price: 6800, stage: 'accounts_approval', stageLabel: 'Refund — waiting for accounts', actions: ['approve', 'reject'], unshipped: 1 },
    { itemId: 'r2', name: 'Door visor', sku: 'DV-4', variantLabel: null, quantity: 1, price: 2500, stage: 'cancelled', stageLabel: 'Cancelled', actions: [], unshipped: 0 },
  ],
  parcels: [],
  canCheckRazorpay: true, canSeeCustomerBank: true,
  cancellations: [
    { id: 'c1', items: [{ name: 'Door visor', quantity: 1 }], reason: 'out_of_stock', cancelledAt: ago(20), refundStatus: 'failed', refundAmount: 2500, refundFailure: 'The bank did not answer. Try again.', canSendRefund: true, canMarkRefunded: true },
  ],
  history: [
    { at: ago(22), by: 'Demo Seller', team: 'GTM', action: 'Customer wants a refund', item: 'Roof rail set', note: '' },
  ],
};
setMockWorkOrder(MOCK_REFUND_ORDER);

const ADMIN = () => process.env.EXPO_PUBLIC_WS_MOCK_TEAM === 'admin';
/** The demo admin sees one bank refund Accounts already sent, waiting to be paid. */
const waitingPayout = (): ReturnDetail['payout'] => (ADMIN() ? {
  status: 'waiting_admin', statusLabel: 'Waiting for the admin to pay', accountName: 'Shree Motors', accountNumber: 'XXXXXXXX4821',
  ifsc: 'HDFC0001234', bankName: 'HDFC Bank', upiId: '', amount: 19100, requestedByName: 'Demo Accounts', requestedAt: ago(1), rev: 1,
  decidedByName: '', rejectReason: '', can: { edit: false, cancel: false, pay: true, reject: true },
} as NonNullable<ReturnDetail['payout']> : null);

let returns: ReturnDetail[] = [
  {
    id: 'rr1', ref: 'RT-0091', orderId: 'o2', orderNumber: 'AB-10377', customer: 'Meera S', status: 'received', stage: 'Refund due',
    items: [{ name: 'Seat cover set', quantity: 1, reasonLabel: 'Wrong fit' }], customerContact: { name: 'Meera S', phone: '9800000041' },
    refundDetail: { status: 'pending', deductionChanges: [] }, refundRoute: 'gateway', payout: null, can: { refund: true },
  },
  {
    id: 'rr2', ref: 'RT-0094', orderId: 'o2', orderNumber: 'AB-10391', customer: 'Shree Motors', status: 'received', stage: 'Refund due',
    items: [{ name: 'Bull bar', quantity: 1, reasonLabel: 'Damaged on arrival' }], customerContact: { name: 'Shree Motors', phone: '9800000042' },
    refundDetail: { status: 'pending' }, refundRoute: 'offline', payout: waitingPayout(), can: { refund: true },
  },
];

const PREVIEW: Record<string, RefundPreview> = {
  rr1: {
    breakdown: { goodsNet: 4200, shippingShare: 0, service: 0, pickupDeduction: 150, restocking: 0, total: 4050 },
    refundNow: 4050, orderTotal: 12400, hasOurFault: false, fullRefundOnly: false, paidBy: null, serviceLineOptions: [], canSend: true,
  },
  rr2: {
    breakdown: { goodsNet: 18500, shippingShare: 600, service: 0, pickupDeduction: 0, restocking: 0, total: 19100 },
    refundNow: 19100, orderTotal: 19100, hasOurFault: true, fullRefundOnly: false, paidBy: null,
    serviceLineOptions: [{ orderItemId: 'svc1', name: 'Fitting', quantity: 1, netPaid: 900, alreadyRefunded: false }], canSend: true,
  },
};

let payments: OrderPayment[] = [];
let seq = 310;
/** Demo made-to-order deals by order (orderMoneyMock.ts changes them). */
const deals = new Map<string, SupplierDeal[]>();
export const mockDeals = (orderId: string): SupplierDeal[] => deals.get(orderId) ?? [];
export const setMockDeals = (orderId: string, next: SupplierDeal[]) => { deals.set(orderId, next); };
export const allMockDeals = () => deals;
export const nextMockPayment = () => `PR-0${seq++}`;

const SUPPLIERS: PickedSupplier[] = [
  { id: 's1', name: 'Om Auto Parts', payment: { method: 'bank', accountMasked: 'XXXX4471', bankName: 'HDFC' }, credit: [{ currency: 'INR', owed: 3200, owedText: '₹3,200' }] },
  { id: 's2', name: 'Speedline Accessories', payment: { method: 'upi', upiId: 'speedline@okhdfc' } },
];

const owing: OwingRow[] = [
  { supplier: { id: 's1', name: 'Om Auto Parts' }, currency: 'INR', owed: 3200, owedText: '₹3,200', pending: 1500, pendingText: '+ ₹1,500' },
];

let credit: CreditEntry[] = [
  {
    id: 'ce1', kindLabel: 'Refund due', status: 'pending', statusLabel: 'Waiting for accounts', supplier: { id: 's1', name: 'Om Auto Parts' },
    amountText: '+ ₹1,500', order: { id: 'o1', number: 'AB-24117' }, paymentRequest: { id: 'p9', number: 'PR-0298' }, date: ago(30).slice(0, 10),
    reference: '', note: 'Customer cancelled the fog lamps after we paid.', createdByName: 'Demo Procurement', createdAt: ago(28), rev: 0,
    can: { approve: true, decline: true },
  },
];

let changes: SupplierChange[] = [
  {
    orderId: 'o1', orderNumber: 'AB-24117', itemId: 'l1', itemName: 'Pioneer SPH-10BT stereo', partId: 'old1', what: '',
    from: 'G S Enterprises', to: 'Demo Supplier', reason: 'Supplier out of stock', changedByName: 'Demo Procurement', changedAt: ago(26), can: { review: true },
  },
];

function patch(orderId: string, change: (o: WorkOrder) => WorkOrder): WorkOrder {
  const next = change(mockWorkOrder(orderId));
  setMockWorkOrder(next);
  return next;
}
const patchLine = (orderId: string, itemId: string, change: (l: WorkOrder['lines'][number]) => WorkOrder['lines'][number]) =>
  patch(orderId, (o) => ({ ...o, lines: o.lines.map((l) => (l.itemId === itemId ? change(l) : l)) }));
const partsOf = (l: WorkOrder['lines'][number]): SupplierPart[] =>
  l.supplierParts ?? [{ id: 'main', what: '', supplierName: l.supplierName || 'Demo Supplier', status: 'active', state: 'to_order' }];

export function createMockMoneyApi(): MoneyApi {
  return {
    async reviewRefund(orderId, itemId, { approve }) {
      await wait(500);
      const o = mockWorkOrder(orderId);
      const l = o.lines.find((x) => x.itemId === itemId);
      if (!l?.actions?.includes('approve')) throw new ApiError('This item is not waiting for a refund approval.', 409);
      return patch(orderId, (cur) => ({
        ...cur,
        lines: cur.lines.map((x) => (x.itemId !== itemId ? x : approve
          ? { ...x, stage: 'cancelled' as const, stageLabel: 'Cancelled', actions: [], unshipped: 0 }
          : { ...x, stage: 'customer_decision' as const, stageLabel: 'Customer decision', actions: [] })),
        cancellations: approve
          ? [...(cur.cancellations ?? []), { id: `c-${itemId}`, items: [{ name: l.name, quantity: l.quantity }], reason: 'out_of_stock', cancelledAt: ago(0), refundStatus: 'processing', refundAmount: 6800, refundFailure: '', canSendRefund: false }]
          : cur.cancellations,
      }));
    },
    async sendRefund(orderId, cancellationId) {
      await wait(500);
      const c = mockWorkOrder(orderId).cancellations?.find((x) => x.id === cancellationId);
      if (!c?.canSendRefund) throw new ApiError('This refund has already been sent.', 409);
      return patch(orderId, (cur) => ({
        ...cur,
        cancellations: (cur.cancellations ?? []).map((x) => (x.id === cancellationId ? { ...x, refundStatus: 'processing', refundFailure: '', canSendRefund: false } : x)),
      }));
    },

    async returnDetail(id) {
      await wait();
      const r = returns.find((x) => x.id === id);
      if (!r) throw new ApiError('Return not found.', 404);
      return r;
    },
    async refundPreview(id) {
      await wait();
      const p = PREVIEW[id];
      if (!p) throw new ApiError('Return not found.', 404);
      return p;
    },
    async sendReturnRefund(id, input) {
      await wait(500);
      const r = returns.find((x) => x.id === id);
      if (!r) throw new ApiError('Return not found.', 404);
      if (r.refundDetail?.status === 'processing' || r.refundDetail?.status === 'completed') throw new ApiError('This refund has already been sent.', 409);
      const p = PREVIEW[id];
      if (input.expectedAmount !== p.refundNow) throw new ApiError('The refund amount changed. Check the new figure and send it again.', 409);
      returns = returns.map((x) => (x.id === id ? {
        ...x, can: { refund: false },
        refundDetail: { status: input.offline ? 'completed' : 'processing', finalAmount: p.refundNow, productValue: p.breakdown.goodsNet, shippingShare: p.breakdown.shippingShare, pickupDeduction: p.breakdown.pickupDeduction, creditNoteNo: input.creditNoteNo || null },
      } : x));
    },
    async requestPayout(id, input) {
      await wait(500);
      const p = PREVIEW[id];
      returns = returns.map((x) => (x.id === id ? {
        ...x,
        payout: {
          status: 'waiting_admin', statusLabel: 'Waiting for the admin to pay', accountName: input.bank.accountName,
          accountNumber: `XXXXXXXX${input.bank.accountNumber.slice(-4)}`, ifsc: input.bank.ifsc.toUpperCase(), bankName: input.bank.bankName, upiId: input.bank.upiId,
          amount: p.refundNow, requestedByName: 'Demo Staff', requestedAt: ago(0), rev: (x.payout?.rev ?? 0) + 1, decidedByName: '', rejectReason: '',
          can: { edit: !ADMIN(), cancel: !ADMIN(), pay: ADMIN(), reject: ADMIN() },
        },
      } : x));
    },
    async cancelPayout(id, rev) {
      await wait();
      const r = returns.find((x) => x.id === id);
      if (r?.payout?.rev !== rev) throw new ApiError('This changed since you opened it. Pull down to refresh.', 409);
      returns = returns.map((x) => (x.id === id ? { ...x, payout: { ...x.payout!, status: 'cancelled', statusLabel: 'Cancelled', can: { edit: false, cancel: false, pay: false, reject: false } } } : x));
    },
    async revealPayout(id) {
      await wait(300);
      const r = returns.find((x) => x.id === id);
      if (!r?.payout) throw new ApiError('There is no refund request here.', 404);
      returns = returns.map((x) => (x.id === id ? { ...x, payout: { ...x.payout!, revealedAt: ago(0), revealedByName: 'Demo Admin', can: { ...x.payout!.can, edit: false, cancel: false } } } : x));
      return `1234567890${r.payout.accountNumber.slice(-4)}`;
    },
    async payPayout(id, input) {
      await wait(500);
      const r = returns.find((x) => x.id === id);
      if (r?.payout?.status !== 'waiting_admin') throw new ApiError('There is no refund waiting for you to pay.', 409);
      if (r.payout.rev !== input.rev) throw new ApiError('This changed since you opened it. Pull down to refresh.', 409);
      if (input.reference.trim().length < 4) throw new ApiError('Enter the UTR / reference of the transfer — it is the proof the money moved.', 400);
      returns = returns.map((x) => (x.id === id ? {
        ...x, can: { refund: false },
        payout: { ...x.payout!, status: 'paid', statusLabel: 'Paid', decidedByName: 'Demo Admin', can: { edit: false, cancel: false, pay: false, reject: false } },
        refundDetail: { ...(x.refundDetail ?? {}), status: 'completed', finalAmount: x.payout!.amount },
      } : x));
    },
    async rejectPayout(id, reason, rev) {
      await wait(400);
      const r = returns.find((x) => x.id === id);
      if (r?.payout?.status !== 'waiting_admin') throw new ApiError('There is no refund waiting for you to pay.', 409);
      if (r.payout.rev !== rev) throw new ApiError('This changed since you opened it. Pull down to refresh.', 409);
      returns = returns.map((x) => (x.id === id ? { ...x, payout: { ...x.payout!, status: 'rejected', statusLabel: 'Sent back', rejectReason: reason.trim(), decidedByName: 'Demo Admin', can: { edit: false, cancel: false, pay: false, reject: false } } } : x));
    },

    async orderPayments(orderId) {
      await wait();
      return { requests: payments.filter((p) => p.id.startsWith(`${orderId}:`)), deals: mockDeals(orderId), bills: orderId !== 'o1' ? [] : [{
        id: 'sb1', number: 'SB-0007', supplier: { name: 'Demo Supplier' }, billNumber: 'DS/441', amount: 9000, paid: 4000, owed: 5000, waiting: 0,
        state: 'part_paid', stateLabel: 'Part paid', payments: [{ id: 'pr7', number: 'PR-0107', statusLabel: 'Paid' }],
      }] };
    },
    async pickSuppliers(prefix) {
      await wait(150);
      const w = prefix.trim().toLowerCase();
      return w ? SUPPLIERS.filter((s) => s.name.toLowerCase().startsWith(w)) : [];
    },
    async raiseSupplierPayment(input) {
      await wait(600);
      const number = `PR-0${seq++}`;
      const s = SUPPLIERS.find((x) => x.id === input.supplierId);
      if (input.order) {
        const { orderId, itemIds, partId } = input.order;
        if (payments.some((p) => p.id.startsWith(`${orderId}:`) && p.itemIds.includes(itemIds[0]) && (p.partId ?? null) === (partId ?? null) && p.status === 'submitted')) {
          throw new ApiError('A payment for this item is already waiting for approval.', 409);
        }
        payments = [...payments, {
          id: `${orderId}:${number}`, number, status: 'submitted', statusLabel: 'Waiting for accounts', amount: Number(input.amount) || 0,
          itemIds, itemNames: [], payee: s?.name ?? input.payee?.name ?? 'Supplier', createdAt: ago(0), partId: partId ?? null, kind: 'supplier',
        }];
        patchLine(orderId, itemIds[0], (l) => ({
          ...l, stage: 'payment_pending', stageLabel: 'Payment pending',
          supplierParts: l.supplierParts?.map((p) => (p.id === partId ? { ...p, state: 'payment_pending' as const } : p)),
        }));
      }
      return { id: number, number, status: 'submitted' };
    },
    async holdPayment() { await wait(); },
    async releasePayment() { await wait(); },
    async setPaymentCredit() { await wait(); },

    async creditOwing() { await wait(); return { suppliers: owing, capped: false }; },
    async supplierCredit(id) { await wait(); return { balances: owing.filter((o) => o.supplier.id === id), entries: credit.filter((e) => e.supplier.id === id), nextAfter: null }; },
    async orderCredit(orderId) { await wait(); return { entries: credit.filter((e) => e.order?.id === orderId), nextAfter: null }; },
    async creditPending() { await wait(); return { entries: credit.filter((e) => e.status === 'pending'), nextAfter: null }; },
    async decideCredit(e, action) {
      await wait(400);
      const cur = credit.find((x) => x.id === e.id);
      if (!cur || cur.status !== 'pending') throw new ApiError('Someone else already decided this one.', 409);
      credit = credit.map((x) => (x.id === e.id ? { ...x, status: action === 'approve' ? 'approved' : 'declined', can: { approve: false, decline: false } } : x));
    },

    async addPart(orderId, itemId, body) {
      await wait(400);
      return patchLine(orderId, itemId, (l) => ({
        ...l, split: true,
        supplierParts: [...partsOf(l), { id: `p${Date.now().toString(36)}`, what: body.what, supplierName: body.supplierName, status: 'active', state: 'to_order' }],
      }));
    },
    async editPart(orderId, itemId, partId, body) {
      await wait(400);
      return patchLine(orderId, itemId, (l) => ({ ...l, supplierParts: partsOf(l).map((p) => (p.id === partId ? { ...p, what: body.what, supplierName: body.supplierName ?? p.supplierName } : p)) }));
    },
    async changeSupplier(orderId, itemId, partId, body) {
      await wait(400);
      const next = `p${Date.now().toString(36)}`;
      return patchLine(orderId, itemId, (l) => ({
        ...l, split: true, supplierName: body.supplierName,
        supplierParts: [
          ...partsOf(l).map((p) => (p.id === partId ? {
            ...p, status: 'replaced' as const, state: 'replaced' as const, replacedAt: ago(0), replacedByName: 'Demo Staff', replacedWith: next,
            reason: body.reasonNote || body.reasonCode, review: { status: 'pending' as const, byName: '', at: null, note: '' },
          } : p)),
          { id: next, what: partsOf(l).find((p) => p.id === partId)?.what ?? '', supplierName: body.supplierName, status: 'active', state: 'to_order' },
        ],
      }));
    },
    async removePart(orderId, itemId, partId) {
      await wait(400);
      return patchLine(orderId, itemId, (l) => ({ ...l, supplierParts: partsOf(l).map((p) => (p.id === partId ? { ...p, status: 'removed' as const, state: 'removed' as const, replacedByName: 'Demo Staff', replacedAt: ago(0) } : p)) }));
    },
    async reviewPart(orderId, itemId, partId, body) {
      await wait(400);
      changes = changes.filter((c) => c.partId !== partId);
      return patchLine(orderId, itemId, (l) => ({
        ...l,
        supplierParts: l.supplierParts?.map((p) => (p.id === partId ? { ...p, review: { status: body.decision === 'approve' ? 'approved' as const : 'rejected' as const, byName: 'Demo Staff', at: ago(0), note: body.note } } : p)),
      }));
    },
    async supplierChanges() { await wait(); return { changes, nextAfter: null }; },
  };
}
