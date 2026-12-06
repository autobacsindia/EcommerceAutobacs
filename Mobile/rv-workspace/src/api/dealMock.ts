/**
 * Demo data for an unpaid order's payment links (EXPO_PUBLIC_WS_MOCK=1): made up,
 * in memory, nothing sent anywhere. The demo plays the SERVER here — it is the
 * only place that holds payment figures; the screens never work them out.
 */
import { ApiError } from './http';
import type { DealApi } from './deal';
import type { OrderRow, PaymentPart, SalesOrder } from './types';

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));

type State = { parts: PaymentPart[]; hold: SalesOrder['hold']; cancelled: boolean };
const store = new Map<string, State>();
const stateOf = (id: string): State => {
  let s = store.get(id);
  if (!s) { s = { parts: [], hold: null, cancelled: false }; store.set(id, s); }
  return s;
};
let seq = 0;

/** The demo order as the server would send it: the row plus its payment figures. */
export function mockSellingOrder(row: OrderRow): SalesOrder {
  const s = stateOf(row.id);
  const unpaid = row.paymentStatus !== 'paid';
  const live = s.parts.filter((p) => p.status === 'pending' || p.status === 'paid');
  const requested = live.reduce((sum, p) => sum + p.amount, 0);
  return {
    ...row,
    status: s.cancelled ? 'cancelled' : row.status,
    hold: s.hold ?? row.hold ?? null,
    quotation: { id: 'q1', number: 'Q-1043' },
    paymentFlow: 'parts',
    payment: { parts: s.parts, amountPaid: unpaid ? 0 : row.totalAmount, amountRequested: requested, amountToRequest: unpaid ? row.totalAmount - requested : 0 },
    payDetails: null,
  };
}

export function createMockDealApi(): DealApi {
  return {
    async requestPayment(orderId, amount) {
      await wait(500);
      const s = stateOf(orderId);
      if (s.cancelled) throw new ApiError('This order is already paid or closed.', 409);
      if (s.parts.some((p) => p.status === 'pending')) throw new ApiError('The parts must add up to the amount still to request: ₹0.', 400);
      seq += 1;
      s.parts = [...s.parts, {
        id: `pp${seq}`, n: s.parts.length + 1, amount, status: 'pending', url: `https://rzp.io/i/demo${seq}`,
        expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString(), paidAt: null,
      }];
    },
    async cancelPart(orderId, partId) {
      await wait();
      const s = stateOf(orderId);
      const p = s.parts.find((x) => x.id === partId);
      if (!p || p.status !== 'pending') throw new ApiError('That link can no longer be cancelled.', 409);
      s.parts = s.parts.map((x) => (x.id === partId ? { ...x, status: 'cancelled', url: null } : x));
    },
    async holdOrder(orderId, body) {
      await wait();
      stateOf(orderId).hold = { until: `${body.until}T00:00:00+05:30`, note: body.note };
    },
    async resumeOrder(orderId) {
      await wait();
      stateOf(orderId).hold = null;
    },
    async cancelOrder(orderId) {
      await wait();
      const s = stateOf(orderId);
      if (s.cancelled) throw new ApiError('This order is already cancelled.', 409);
      s.cancelled = true;
      s.parts = s.parts.map((x) => (x.status === 'pending' ? { ...x, status: 'cancelled', url: null } : x));
    },
  };
}
