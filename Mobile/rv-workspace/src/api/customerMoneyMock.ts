/** Demo customer money (EXPO_PUBLIC_WS_MOCK=1): fixed made-up figures, nothing is sent anywhere. */
import type { CustomerMoneyApi, MoneyRow } from './customerMoney';
import { mockPayRows } from './payDeskMock';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const received: MoneyRow[] = [
  { id: 'o1', orderNumber: 'AB-24117', customer: 'Arjun Menon', amount: 18400, status: 'paid', statusLabel: 'Paid', method: 'UPI', reference: 'pay_demo1', paidAt: ago(4), placedAt: ago(5) },
  { id: 'o3', orderNumber: 'AB-24109', customer: 'Rahul Nair', amount: 42900, status: 'waiting', statusLabel: 'Not paid yet', method: '', reference: '', placedAt: ago(30) },
];
const refunds: MoneyRow[] = [
  { id: 'o1', key: 'o1-r1', orderNumber: 'AB-24117', customer: 'Arjun Menon', amount: null, status: 'pending', statusLabel: 'To be refunded', method: '', reference: '', items: ['Reverse camera'], at: ago(2) },
];

export function createMockCustomerMoneyApi(): CustomerMoneyApi {
  const match = (q?: string) => (text: string) => !q?.trim() || text.toLowerCase().includes(q.trim().toLowerCase());
  const STATUS: Record<string, string> = { to_approve: 'submitted', to_pay: 'approved' };
  return {
    async paidOut({ status, filters, q = filters?.q }) {
      await wait();
      const has = match(q);
      return { requests: mockPayRows().filter((p) => (status === 'all' || p.status === (STATUS[status] ?? status)) && has(`${p.number} ${p.payee?.name}`)), nextCursor: null };
    },
    async customers(view, { status, filters, q = filters?.q }) {
      await wait();
      const has = match(q);
      return { rows: (view === 'refunds' ? refunds : received).filter((r) => (status === 'all' || r.status === status) && has(`${r.orderNumber} ${r.customer}`)), nextCursor: null };
    },
    async order(id) {
      await wait();
      const r = received.find((x) => x.id === id)!;
      const paid = r.status === 'paid';
      return {
        id, orderNumber: r.orderNumber, customer: r.customer, orderStatusLabel: paid ? 'Processing' : 'Awaiting payment', status: r.status, statusLabel: r.statusLabel, placedAt: r.placedAt!, paidAt: r.paidAt ?? null,
        money: { orderTotal: r.amount!, extrasPaid: 0, received: paid ? r.amount! : 0, refunded: 0, refundInProgress: 0, toCollect: paid ? 0 : r.amount! },
        payments: paid ? [{ id: 'p1', label: 'Order payment', amount: r.amount!, method: 'upi', reference: 'pay_demo1', status: 'completed', at: r.paidAt!, refunded: 0 }] : [],
        attempts: [], extras: [], refunds: [], moved: [],
        timeline: [{ at: r.placedAt!, kind: 'order', what: 'Order placed', who: 'Customer', note: '' }],
      };
    },
  };
}
