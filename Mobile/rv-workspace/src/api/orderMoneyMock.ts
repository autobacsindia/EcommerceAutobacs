/**
 * Demo answers for the order's money actions (EXPO_PUBLIC_WS_MOCK=1): made-up
 * figures in memory, with the server's refusals. Nothing is sent anywhere.
 */
import { ApiError } from './http';
import { mockWorkOrder, setMockWorkOrder } from './mock';
import type { OrderCancellation, WorkOrder } from './types';
import { bankFormBody, DELIVERY_FEE, type CustomerBank, type OrderMoneyApi, type PriceCorrection, type PriceCorrections } from './orderMoney';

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

export function createMockOrderMoneyApi(): OrderMoneyApi {
  return {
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
