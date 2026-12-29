/**
 * Demo answers for the order's money actions (EXPO_PUBLIC_WS_MOCK=1): made-up
 * figures in memory, with the server's refusals. Nothing is sent anywhere.
 */
import { ApiError } from './http';
import { mockWorkOrder, setMockWorkOrder } from './mock';
import type { OrderCancellation, WorkOrder } from './types';
import { bankFormBody, type CustomerBank, type OrderMoneyApi } from './orderMoney';

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

let bank: { account: NonNullable<CustomerBank['account']>; number: string } | null = null;
const bankView = (): CustomerBank => ({ account: bank?.account ?? null, canReveal: true, canSave: true, hasMobile: true });

function patchRefund(orderId: string, cid: string, change: (c: OrderCancellation) => OrderCancellation): WorkOrder {
  const o = mockWorkOrder(orderId);
  const next = { ...o, cancellations: (o.cancellations ?? []).map((c) => (c.id === cid ? change(c) : c)) };
  setMockWorkOrder(next);
  return next;
}

export function createMockOrderMoneyApi(): OrderMoneyApi {
  return {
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
