/**
 * Demo answers for the order's money actions (EXPO_PUBLIC_WS_MOCK=1): made-up
 * figures in memory, with the server's refusals. Nothing is sent anywhere.
 */
import { ApiError } from './http';
import { mockProductChanges, mockWorkOrder, setMockProductChanges, setMockWorkOrder } from './mock';
import type { OrderCancellation, WorkOrder } from './types';
import type { ExtraCharge, ExtraTab } from './queues';
import type { RaisedPayment, SupplierDeal } from './money';
import { allMockDeals, mockDeals, nextMockPayment, setMockDeals } from './moneyMock';
import { bankFormBody, DELIVERY_FEE, RECEIVED_PURPOSES, type Cancellations, type CustomerBank, type DealPay, type OrderExtras, type OrderMoneyApi, type PriceCorrection, type PriceCorrections, type SwapAsk, type SwapPreview, type SwapProduct } from './orderMoney';

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

let bank: { account: NonNullable<CustomerBank['account']>; number: string } | null = null;
const bankView = (): CustomerBank => ({ account: bank?.account ?? null, canReveal: true, canSave: true, hasMobile: true });

// ── price corrections (order o1) ──
const REASONS = [{ value: 'missed_offer', label: 'Missed offer' }, { value: 'wrong_price', label: 'Wrong price' }, { value: 'other', label: 'Other' }];
const METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer / NEFT' }, { value: 'upi', label: 'UPI' }, { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' }, { value: 'razorpay', label: 'Razorpay' },
];
const NO = { approve: false, reject: false, pay: false, cancel: false };
const correction = (p: Partial<PriceCorrection> & Pick<PriceCorrection, 'id' | 'amount'>): PriceCorrection => ({
  sequence: 1, lineId: 'l1', lineName: 'Pioneer SPH-10BT stereo', deliveryFee: false, reason: 'missed_offer', reasonLabel: 'Missed offer', note: 'Festival offer was not applied',
  status: 'awaiting_approval', raisedByName: 'Demo Marketing head', raisedAt: now(), decidedByName: '', decisionNote: '', payout: null, creditNoteNo: '', cancelReason: '',
  can: { approve: true, reject: true, pay: false, cancel: false }, ...p,
});
let corrections: PriceCorrection[] = [correction({ id: 'co1', amount: 500 })];
const usedKeys = new Map<string, string>();
const correctionsView = (orderId: string): PriceCorrections => ({
  corrections: orderId === 'o1' ? corrections : [],
  lines: mockWorkOrder(orderId).lines.map((l) => ({ lineId: l.itemId, name: l.name, units: l.quantity, paid: 6000, maxCorrection: 2000 })),
  deliveryFees: { charged: 300, maxCorrection: 300 },
  summary: { orderTotal: mockWorkOrder(orderId).totalAmount, sentBack: 0, toSend: 0, stillRefundable: 5000 },
  reasons: REASONS, payoutMethods: METHODS, canRaise: orderId === 'o1', canRaiseFees: orderId === 'o1',
});
async function moveCorrection(id: string, from: string[], done: string[], change: Partial<PriceCorrection>): Promise<PriceCorrection> {
  await wait();
  const c = corrections.find((x) => x.id === id);
  if (!c) throw new ApiError('Price correction not found.', 404);
  if (done.includes(c.status)) return c;
  if (!from.includes(c.status)) throw new ApiError('This price correction has already moved on. Reload the order.', 409);
  const next = { ...c, ...change };
  corrections = corrections.map((x) => (x.id === id ? next : x));
  return next;
}

function patchRefund(orderId: string, cid: string, change: (c: OrderCancellation) => OrderCancellation): WorkOrder {
  const o = mockWorkOrder(orderId);
  const next = { ...o, cancellations: (o.cancellations ?? []).map((c) => (c.id === cid ? change(c) : c)) };
  setMockWorkOrder(next);
  return next;
}

// ── another product ──
const SWAPS: SwapProduct[] = [
  { id: 'sw1', name: 'Reverse camera HD', sku: 'CAM-HD', price: 500, available: true, variants: [] },
  { id: 'sw2', name: 'Reverse camera wide', sku: 'CAM-W', price: 800, available: true, variants: [{ id: 'v1', label: 'Black', price: 800, available: true }, { id: 'v2', label: 'Chrome', price: 900, available: false }] },
];
/** Fixed demo figures: the old camera was 0, so the difference is the new amount. */
function swapPreview(orderId: string, lineId: string, ask: SwapAsk): SwapPreview {
  const line = mockWorkOrder(orderId).lines.find((l) => l.itemId === lineId);
  const x = SWAPS.find((v) => v.id === ask.product);
  if (!line || !x) throw new ApiError('Product not found.', 404);
  const amount = x.price * ask.quantity;
  const settlement = ask.absorb ? 'absorbed' : 'extra';
  return {
    old: { name: line.name, quantity: line.quantity, amount: 0 }, next: { name: x.name, quantity: ask.quantity, unitPrice: x.price, amount }, difference: amount, settlement, canAbsorb: true,
    orderTotal: { now: 0, after: 0 },
    notes: [ask.absorb ? 'The customer gets the new product at the old price.' : 'The customer pays the difference. Accounts approves it first. The new product is not bought until it is paid.'],
  };
}

// ── extra charges ──
let extras: ExtraCharge[] = [
  { id: 'xe5', orderId: 'o1', orderNumber: 'AB-24117', customer: { name: 'Arjun Menon', city: 'Kochi' }, salesPerson: 'Demo Seller', amount: 1200, reason: 'Longer cable for the rear camera', status: 'approved', statusLabel: 'Approved, not paid yet', requestedAt: now(), requestedBy: 'Demo Seller', decidedBy: 'Demo Accounts', decidedAt: now(), can: { cancel: true, sendLink: true, recordBank: true } },
  { id: 'xe1', orderId: 'o1', orderNumber: 'AB-24117', customer: { name: 'Arjun Menon', city: 'Kochi' }, salesPerson: 'Demo Seller', amount: 900, reason: 'Hardwire kit', status: 'awaiting_accounts', statusLabel: 'Waiting for Accounts', requestedAt: now(), requestedBy: 'Demo Seller', can: { edit: true } },
  { id: 'xe2', orderId: 'o1', orderNumber: 'AB-24117', customer: { name: 'Arjun Menon', city: 'Kochi' }, salesPerson: 'Demo Seller', amount: 1500, reason: 'Stereo price went up', status: 'paid', statusLabel: 'Paid', requestedAt: now(), requestedBy: 'Demo Seller', paidVia: 'razorpay', paidAt: now(), rev: 0, can: { makePriceChange: true } },
  {
    id: 'xe3', orderId: 'o1', orderNumber: 'AB-24117', customer: { name: 'Arjun Menon', city: 'Kochi' }, amount: 700, reason: 'Packing crate paid by UPI', status: 'paid', statusLabel: 'Received outside the website', requestedAt: now(), requestedBy: 'Demo Accounts',
    paidVia: 'received_outside', paidAt: now(), rev: 0, received: { on: now(), reference: 'UPI 5512', purpose: 'packing', purposeLabel: 'Packing charge', gst: 0, proof: [] }, can: { void: true, editReceived: true },
  },
  { id: 'xe4', orderId: 'o1', orderNumber: 'AB-24117', customer: { name: 'Arjun Menon', city: 'Kochi' }, amount: 400, reason: 'Fitting', status: 'paid', statusLabel: 'Refund due', requestedAt: now(), requestedBy: 'Demo Seller', paidVia: 'razorpay', paidAt: now(), refund: { status: 'due', dueReason: 'The order was cancelled' }, can: { refund: true } },
];
export const mockExtras = (): ExtraCharge[] => extras;
/** Which tab holds it (the server's LIST_TABS). */
export function mockExtraTab(x: ExtraCharge): ExtraTab {
  if (x.refund && ['due', 'failed', 'processing'].includes(x.refund.status)) return 'refund_due';
  return ['rejected', 'cancelled', 'voided'].includes(x.status) ? 'closed' : (x.status as ExtraTab);
}
/** The totals of a demo order's extras (on a real order every figure is the server's). */
function extrasView(orderId: string): OrderExtras {
  const o = mockWorkOrder(orderId);
  const mine = extras.filter((x) => x.orderId === orderId);
  const sum = (rows: ExtraCharge[]) => rows.reduce((n, x) => n + x.amount, 0);
  const paid = sum(mine.filter((x) => x.status === 'paid'));
  return {
    extras: mine, canAdd: true, canRecordReceived: true,
    totals: { original: o.totalAmount, extrasPaid: paid, extrasRefunded: 0, extrasRefundDue: sum(mine.filter((x) => mockExtraTab(x) === 'refund_due')), extrasWaiting: sum(mine.filter((x) => ['awaiting_accounts', 'approved'].includes(x.status))), finalAmount: o.totalAmount + paid },
    items: o.lines.map((l) => ({ lineId: l.itemId, name: l.name, quantity: l.quantity, price: l.price })), priceChanges: [],
  };
}
function refunded(x: ExtraCharge, reference: string): ExtraCharge {
  if (x.refund?.status === 'completed') throw new ApiError('This extra charge is already being refunded or has been refunded.', 409);
  return { ...x, statusLabel: 'Refunded', refund: { status: 'completed', reference, completedAt: now() }, can: {} };
}
const madeExtras = new Map<string, string>();
function addExtra(orderId: string, key: string, more: Partial<ExtraCharge>): ExtraCharge {
  const made = extras.find((x) => x.id === madeExtras.get(key));
  if (made) return made;
  const o = mockWorkOrder(orderId);
  const x: ExtraCharge = {
    id: `xn${extras.length + 1}`, orderId, orderNumber: o.orderNumber, customer: { name: o.customer.name }, salesPerson: 'Demo Seller', amount: 0, reason: '', sequence: extrasView(orderId).extras.length + 1,
    status: 'awaiting_accounts', statusLabel: 'Waiting for Accounts', requestedAt: now(), requestedBy: 'Demo Staff', ...more,
  };
  madeExtras.set(key, x.id);
  extras = [...extras, x];
  return x;
}
async function patchExtra(id: string, change: (x: ExtraCharge) => ExtraCharge): Promise<ExtraCharge> {
  await wait();
  const x = extras.find((v) => v.id === id);
  if (!x) throw new ApiError('Extra charge not found.', 404);
  const next = change(x);
  extras = extras.map((v) => (v.id === id ? next : v));
  return next;
}

/** Made-up balances for the demo only: on a real order every figure is the server's. */
function dealFigures(d: SupplierDeal, asked: number): SupplierDeal {
  return { ...d, waiting: asked, balanceDue: d.agreedTotal, leftToAsk: d.agreedTotal - asked, can: { raise: asked === 0, edit: true, remove: asked === 0 } };
}
function findDeal(id: string): { orderId: string; deal: SupplierDeal } {
  for (const [orderId, list] of allMockDeals()) {
    const deal = list.find((d) => d.id === id);
    if (deal) return { orderId, deal };
  }
  throw new ApiError('Supplier deal not found.', 404);
}
const dealPart = (d: SupplierDeal, f: DealPay): { deal: SupplierDeal; request: RaisedPayment } => {
  const number = nextMockPayment();
  return {
    deal: { ...dealFigures(d, Number(f.amount)), payments: [...d.payments, { id: number, number, partLabel: d.payments.length ? 'Next part' : 'Advance', amount: Number(f.amount), status: 'submitted', statusLabel: 'Waiting for accounts' }] },
    request: { id: number, number, status: 'submitted' },
  };
};

/** Admin demo: one order's cancellations. Amounts are the demo items' own prices, standing in for the server's. */
const admin = new Map<string, { status: string; refund: string; data: Cancellations }>();
function adminDemo(id: string) {
  const have = admin.get(id);
  if (have) return have;
  const o = mockWorkOrder(id);
  if (!o) throw new ApiError('Order not found', 404);
  const made = {
    status: o.status, refund: '',
    data: { cancellations: [], refundRepairNeeded: false, remaining: o.lines.filter((l) => l.stage !== 'cancelled').map((l) => ({ itemId: l.itemId, name: l.name, variantLabel: l.variantLabel, quantity: l.quantity, packed: 0 })) } as Cancellations,
  };
  admin.set(id, made);
  return made;
}

export function createMockOrderMoneyApi(): OrderMoneyApi {
  return {
    async adminOrder(id) {
      await wait();
      const a = adminDemo(id);
      const o = mockWorkOrder(id)!;
      return { status: a.status, paymentStatus: a.refund === 'completed' ? 'refunded' : o.paymentStatus, customer: o.customer.name, paidAmount: o.totalAmount, hasCancellations: a.data.cancellations.length > 0, refund: a.refund ? { status: a.refund, failure: '', paidOutside: '' } : null };
    },
    async cancellations(id) { await wait(); return adminDemo(id).data; },
    async cancelOrder(id) {
      await wait();
      const a = adminDemo(id);
      if (a.status !== 'processing') throw new ApiError(`This order is ${a.status}, so it cannot be cancelled.`, 400);
      admin.set(id, { ...a, status: 'cancelled', refund: 'pending', data: { ...a.data, remaining: [] } });
    },
    async cancelItems(id, f) {
      await wait();
      const a = adminDemo(id);
      for (const l of f.lines) if ((a.data.remaining.find((r) => r.itemId === l.itemId)?.quantity ?? 0) < l.quantity) throw new ApiError('That many are not left to cancel.', 409);
      const taken = new Map(f.lines.map((l) => [l.itemId, l.quantity]));
      const price = (itemId: string) => mockWorkOrder(id)?.lines.find((l) => l.itemId === itemId)?.price ?? 0;
      const remaining = a.data.remaining.map((r) => ({ ...r, quantity: r.quantity - (taken.get(r.itemId) ?? 0) })).filter((r) => r.quantity > 0);
      const sequence = a.data.cancellations.length + 1;
      admin.set(id, {
        ...a, status: remaining.length ? a.status : 'cancelled',
        data: { ...a.data, remaining, cancellations: [...a.data.cancellations, { _id: `can-${sequence}`, sequence, lines: f.lines, refund: { status: 'pending', productValuePaise: f.lines.reduce((n, l) => n + price(l.itemId) * l.quantity, 0) * 100 } }] },
      });
      return 'Items cancelled. The refund is not sent yet.';
    },
    async refundAll(id) {
      await wait();
      const a = adminDemo(id);
      if (!a.data.cancellations.some((c) => c.refund?.status === 'pending')) throw new ApiError('Nothing is left to refund on this order.', 409);
      admin.set(id, { ...a, data: { ...a.data, cancellations: a.data.cancellations.map((c) => ({ ...c, refund: c.refund && { ...c.refund, status: 'processing' } })) } });
      return 'Refund sent (demo).';
    },
    async refundOrder(id) {
      await wait();
      const a = adminDemo(id);
      if (a.refund !== 'pending') throw new ApiError(`Refund is already ${a.refund || 'not due'}.`, 409);
      admin.set(id, { ...a, refund: 'processing' });
      return 'Refund sent (demo).';
    },
    async refundOrderOutside(id) {
      await wait();
      const a = adminDemo(id);
      if (a.refund !== 'pending') throw new ApiError('This order’s refund is already recorded or in progress.', 409);
      admin.set(id, { ...a, refund: 'completed' });
      return 'Refund recorded (demo).';
    },
    async createDeal(f) {
      await wait();
      const have = mockDeals(f.orderId);
      if (have.some((d) => d.itemIds.some((i) => f.itemIds.includes(i)))) throw new ApiError('A supplier deal for this item already exists. Refresh the order.', 409);
      const line = mockWorkOrder(f.orderId)?.lines.find((l) => l.itemId === f.itemIds[0]);
      const { deal, request } = dealPart({
        id: `deal-${f.itemIds[0]}`, itemIds: f.itemIds, itemNames: [line?.name ?? 'Item'], supplierName: f.payee?.name.trim() || 'Om Auto Parts', currency: f.currency, agreedTotal: Number(f.agreedTotal),
        paid: 0, waiting: 0, balanceDue: 0, fullyPaid: false, completionDate: f.completionDate, payments: [], history: [],
      }, f);
      setMockDeals(f.orderId, [...have, deal]);
      return request;
    },
    async payDealPart(id, f) {
      await wait();
      const { orderId, deal } = findDeal(id);
      if (!deal.can?.raise) throw new ApiError('A payment on this deal is still waiting. Raise the next one after it is paid.', 409);
      const next = dealPart(deal, f);
      setMockDeals(orderId, mockDeals(orderId).map((d) => (d.id === id ? next.deal : d)));
      return next.request;
    },
    async editDeal(id, f) {
      await wait();
      const { orderId, deal } = findDeal(id);
      if (Number(f.agreedTotal) < deal.waiting) throw new ApiError('More than that is already asked for or paid.', 409);
      const next = dealFigures({ ...deal, agreedTotal: Number(f.agreedTotal), completionDate: f.completionDate, history: [...(deal.history ?? []), { at: now(), byName: 'Demo Procurement', action: 'changed', note: f.note.trim() }] }, deal.waiting);
      setMockDeals(orderId, mockDeals(orderId).map((d) => (d.id === id ? next : d)));
    },
    async removeDeal(id) {
      await wait();
      const { orderId, deal } = findDeal(id);
      if (!deal.can?.remove) throw new ApiError('A deal with a payment raised on it cannot be removed. Decline or cancel that payment first.', 409);
      setMockDeals(orderId, mockDeals(orderId).filter((d) => d.id !== id));
    },
    async swapSearch(q) {
      await wait();
      return SWAPS.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()));
    },
    async swapPreview(orderId, lineId, ask) { await wait(); return swapPreview(orderId, lineId, ask); },
    async swapProduct(orderId, lineId, ask, difference, f, clientKey) {
      await wait();
      if (usedKeys.has(clientKey)) return;
      const view = mockProductChanges(orderId);
      const line = view.changeable.find((l) => l.lineId === lineId);
      if (!line) throw new ApiError('This product is not waiting for the customer’s answer any more.', 409);
      const p = swapPreview(orderId, lineId, ask);
      if (p.difference !== difference) throw new ApiError('The price changed just now. Check the new amounts and confirm again.', 409);
      usedKeys.set(clientKey, 'swap');
      setMockProductChanges(orderId, {
        ...view, changeable: view.changeable.filter((l) => l !== line),
        changes: [{
          id: `pc-${lineId}`, lineId, from: { name: line.name, quantity: line.quantity }, to: { name: p.next.name, quantity: p.next.quantity }, by: 'Demo Marketing head', at: now(),
          agreement: { howLabel: view.agreementChannels.find((c) => c.value === f.agreedHow)?.label ?? '', at: now(), note: f.agreedNote.trim(), proof: [] },
          money: { old: p.old.amount, new: p.next.amount, difference: p.difference, settlement: p.settlement },
          moneyStatus: p.settlement === 'extra' ? 'waiting for Accounts to approve' : '', absorbReason: ask.absorb ? f.absorbReason.trim() : '',
          waitingForPayment: p.settlement === 'extra', undone: null, canSettle: p.settlement === 'extra',
        }, ...view.changes],
      });
    },
    async settleSwap(orderId, changeId, action, reason) {
      await wait();
      const view = mockProductChanges(orderId);
      if (!view.changes.find((c) => c.id === changeId)?.canSettle) throw new ApiError('This change has already been settled.', 409);
      setMockProductChanges(orderId, {
        ...view,
        changes: view.changes.map((c) => (c.id !== changeId ? c : {
          ...c, canSettle: false, waitingForPayment: false, moneyStatus: '',
          ...(action === 'undo' ? { undone: { by: 'Demo Marketing head', at: now(), reason: reason.trim() } } : { absorbReason: reason.trim(), money: c.money && { ...c.money, settlement: 'absorbed' } }),
        })),
      });
    },
    async orderExtras(orderId) { await wait(); return extrasView(orderId); },
    async askExtra(orderId, f, key) { await wait(); return addExtra(orderId, key, { amount: Number(f.amount), reason: f.reason.trim(), can: { edit: true, cancel: true } }); },
    async addReceived(orderId, f, key) {
      await wait();
      return addExtra(orderId, key, {
        amount: Number(f.amount), reason: f.reason.trim(), status: 'paid', statusLabel: 'Received outside the website', paidVia: 'received_outside', paidAt: now(), rev: 0, can: { void: true, editReceived: true, refund: true },
        received: { on: f.receivedOn, reference: f.reference.trim(), purpose: f.purpose || 'other', purposeLabel: RECEIVED_PURPOSES.find((p) => p.value === f.purpose)?.label ?? '', gst: 0, proof: [] },
      });
    },
    cancelExtra: (id) => patchExtra(id, (x) => {
      if (!['awaiting_accounts', 'approved'].includes(x.status)) throw new ApiError('This extra charge can no longer be cancelled.', 409);
      return { ...x, status: 'cancelled', statusLabel: 'Cancelled', payUrl: null, can: {} };
    }),
    sendExtraLink: (id) => patchExtra(id, (x) => (x.payUrl ? x : {
      ...x, payUrl: 'https://example.com/demo-pay', payBy: new Date(Date.now() + 48 * 3600_000).toISOString(), statusLabel: 'Waiting for payment', can: { ...x.can, sendLink: false },
    })),
    async recordExtraTransfer(id) {
      await patchExtra(id, (x) => {
        if (x.bankTransferPending) throw new ApiError('A bank transfer is already waiting for Accounts on this extra.', 409);
        return { ...x, bankTransferPending: true, payUrl: null, statusLabel: 'Bank transfer with Accounts', can: {} };
      });
    },
    refundExtraByRazorpay: (id) => patchExtra(id, (x) => refunded(x, 'rfnd_demo')),
    refundExtraOutside: (id, f) => patchExtra(id, (x) => refunded(x, f.reference.trim())),
    async extraLines(orderId) { await wait(); return mockWorkOrder(orderId).lines.map((l) => ({ lineId: l.itemId, name: l.name, quantity: l.quantity, price: l.price })); },
    editExtra: (id, f) => patchExtra(id, (x) => {
      if (x.status !== 'awaiting_accounts') throw new ApiError('Accounts has already decided this. Cancel it and raise a new one.', 409);
      return { ...x, amount: Number(f.amount), reason: f.reason.trim() };
    }),
    voidExtra: (id, reason) => patchExtra(id, (x) => (x.status === 'voided' ? x : {
      ...x, status: 'voided', statusLabel: 'Voided — entry was wrong', voided: { by: 'Demo Accounts', at: now(), reason: reason.trim() }, can: {},
    })),
    editReceived: (id, f) => patchExtra(id, (x) => {
      if (f.rev !== (x.rev ?? 0)) throw new ApiError('Someone changed this entry just now — reload it to see the latest.', 409);
      return {
        ...x, amount: Number(f.amount), reason: f.reason.trim(), rev: f.rev + 1, edited: { by: 'Demo Accounts', at: now() },
        received: { ...x.received!, on: f.receivedOn, reference: f.reference.trim(), purpose: f.purpose || 'other', purposeLabel: RECEIVED_PURPOSES.find((p) => p.value === f.purpose)?.label ?? '' },
      };
    }),
    extraPriceChange: (id, lineId) => patchExtra(id, (x) => {
      if (x.status !== 'paid') throw new ApiError('Only a paid extra charge can become a price change.', 409);
      return { ...x, received: { on: x.paidAt ?? now(), reference: '', purpose: 'product', purposeLabel: 'Price change', gst: 0, proof: [], item: { lineId: lineId ?? 'l1', name: 'Product' } } };
    }),
    async priceCorrections(orderId) { await wait(); return correctionsView(orderId); },
    async correctionQueue() {
      await wait();
      const waiting = corrections.filter((c) => c.status === 'awaiting_approval');
      return { rows: waiting.length ? [{ orderId: 'o1', orderTotal: mockWorkOrder('o1').totalAmount, customerName: mockWorkOrder('o1').customer.name, corrections: waiting }] : [], nextCursor: null };
    },
    async raiseCorrection(orderId, f, clientKey) {
      await wait();
      const before = corrections.find((c) => c.id === usedKeys.get(clientKey));
      if (before) return before;
      const fee = f.target === DELIVERY_FEE;
      const line = mockWorkOrder(orderId).lines.find((l) => l.itemId === f.target);
      const c = correction({
        id: `co${corrections.length + 1}`, sequence: corrections.length + 1, amount: Number(f.amount), note: f.note.trim(), lineId: fee ? null : f.target,
        lineName: fee ? 'Delivery fees' : line?.name ?? '', deliveryFee: fee, reason: fee ? DELIVERY_FEE : f.reason,
        reasonLabel: fee ? 'Delivery fee refund' : REASONS.find((r) => r.value === f.reason)?.label ?? '', raisedByName: 'Demo Staff',
      });
      usedKeys.set(clientKey, c.id);
      corrections = [...corrections, c];
      return c;
    },
    approveCorrection: (_o, id) => moveCorrection(id, ['awaiting_approval'], ['approved', 'paid'], { status: 'approved', decidedByName: 'Demo Accounts', can: { ...NO, pay: true, cancel: true } }),
    rejectCorrection: (_o, id, note) => moveCorrection(id, ['awaiting_approval'], [], { status: 'rejected', decidedByName: 'Demo Accounts', decisionNote: note.trim(), can: NO }),
    cancelCorrection: (_o, id, reason) => moveCorrection(id, ['awaiting_approval', 'approved'], [], { status: 'cancelled', cancelReason: reason.trim(), can: NO }),
    payCorrection: (_o, id, f) => moveCorrection(id, ['approved'], ['paid'], {
      status: 'paid', can: NO, creditNoteNo: f.creditNoteNo.trim(),
      payout: { method: f.method, methodLabel: METHODS.find((m) => m.value === f.method)?.label ?? f.method, reference: f.reference.trim(), paidAt: f.paidAt, recordedByName: 'Demo Accounts' },
    }),
    async markRefunded(orderId, cid, f, amount) {
      await wait();
      const c = mockWorkOrder(orderId).cancellations?.find((x) => x.id === cid);
      if (!c?.canMarkRefunded) throw new ApiError('This refund is already recorded.', 409);
      if (amount !== c.refundAmount) throw new ApiError('Enter the full amount that is owed.', 400);
      return patchRefund(orderId, cid, (x) => ({
        ...x, refundStatus: 'completed', refundFailure: '', canSendRefund: false, canMarkRefunded: false, canMarkNotRefunded: true,
        refundPaidBy: { method: f.offlineMethod, reference: f.reference.trim() },
      }));
    },
    async markNotRefunded(orderId, cid) {
      await wait();
      const c = mockWorkOrder(orderId).cancellations?.find((x) => x.id === cid);
      if (!c?.canMarkNotRefunded) throw new ApiError('This refund is not marked as refunded.', 409);
      return patchRefund(orderId, cid, (x) => ({ ...x, refundStatus: 'pending', canSendRefund: true, canMarkRefunded: true, canMarkNotRefunded: false, refundPaidBy: null }));
    },
    async checkRazorpay(id) {
      await wait();
      mockWorkOrder(id);
      return { message: '', recorded: [], settled: [], unmatched: [] };
    },
    async customerBank() { await wait(); return bankView(); },
    async customerBankNumber() {
      await wait();
      if (!bank) throw new ApiError('No bank details are saved for this customer.', 404);
      return bank.number;
    },
    async saveCustomerBank(_id, form) {
      await wait();
      const b = bankFormBody(form);
      const last4 = b.accountNumber.slice(-4);
      bank = { number: b.accountNumber, account: { accountName: b.accountName, accountNumber: `XXXXXXXX${last4}`, last4, ifsc: b.ifsc, bankName: b.bankName, savedBy: 'Demo Accounts', updatedAt: now() } };
      return bankView();
    },
    async removeCustomerBank() { await wait(); bank = null; return bankView(); },
  };
}
