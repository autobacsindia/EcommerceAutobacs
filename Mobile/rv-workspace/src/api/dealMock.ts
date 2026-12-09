/**
 * Demo data for an unpaid order's payment links (EXPO_PUBLIC_WS_MOCK=1): made up,
 * in memory, nothing sent anywhere. The demo plays the SERVER here — it is the
 * only place that holds payment figures; the screens never work them out.
 */
import { ApiError } from './http';
import type { DealApi } from './deal';
import type { OrderRow, PayDetails, PaymentPart, SalesOrder } from './types';

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));

type State = { parts: PaymentPart[]; hold: SalesOrder['hold']; cancelled: boolean; payDetails: PayDetails | null; transferWaiting: boolean; utr: string };
const store = new Map<string, State>();
const stateOf = (id: string): State => {
  let s = store.get(id);
  if (!s) { s = { parts: [], hold: null, cancelled: false, payDetails: null, transferWaiting: false, utr: '' }; store.set(id, s); }
  return s;
};
let seq = 0;
/** The demo server's order totals (it is the only one that adds parts up). */
const totals = new Map<string, number>();

/** The demo order as the server would send it: the row plus its payment figures. */
export function mockSellingOrder(row: OrderRow): SalesOrder {
  const s = stateOf(row.id);
  totals.set(row.id, row.totalAmount);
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
    payDetails: s.payDetails,
    bankTransferPending: s.transferWaiting,
  };
}

export function createMockDealApi(): DealApi {
  return {
    async requestPayment(orderId, amounts) {
      await wait(500);
      const s = stateOf(orderId);
      const total = totals.get(orderId) ?? 0;
      if (s.cancelled || s.transferWaiting) throw new ApiError('This order is already paid or closed.', 409);
      if (amounts.length < 1 || amounts.length > 10) throw new ApiError('Enter between 1 and 10 amounts', 400);
      if (amounts.some((a) => !Number.isFinite(a) || a < 1)) throw new ApiError('Each part must be between ₹1 and ₹1,00,00,000', 400);
      // The demo server's own sum: only it decides whether the parts add up.
      const live = s.parts.filter((p) => p.status === 'pending' || p.status === 'paid').reduce((n, p) => n + p.amount, 0);
      const toRequest = total - live;
      if (Math.round(amounts.reduce((n, a) => n + a, 0) * 100) !== Math.round(toRequest * 100)) {
        throw new ApiError(`The parts must add up to the amount still to request: ₹${toRequest.toLocaleString('en-IN')}.`, 400);
      }
      for (const amount of amounts) {
        seq += 1;
        s.parts = [...s.parts, {
          id: `pp${seq}`, n: s.parts.length + 1, amount, status: 'pending', url: `https://rzp.io/i/demo${seq}`,
          expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString(), paidAt: null,
        }];
      }
    },
    async savePayDetails(orderId, fields, qr) {
      await wait(500);
      const s = stateOf(orderId);
      if (s.cancelled || s.transferWaiting) throw new ApiError('This order was paid or changed just now — reload it.', 409);
      const f = Object.fromEntries(fields);
      const method = f.method as PayDetails['method'];
      let bank: PayDetails['bank'] = null;
      if (f.bank) {
        const b = JSON.parse(f.bank) as NonNullable<PayDetails['bank']>;
        if (b.accountName.trim().length < 2) throw new ApiError("Enter the account holder's name.", 400);
        if (!/^\d{6,18}$/.test(b.accountNumber)) throw new ApiError('Enter a valid bank account number (6–18 digits).', 400);
        if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.ifsc)) throw new ApiError('Enter a valid IFSC code (e.g. HDFC0001234).', 400);
        bank = b;
      }
      const hasQr = method === 'upi_qr' && (!!qr || !!s.payDetails?.hasQr);
      if (method === 'upi_qr' && !hasQr) throw new ApiError('Attach the GPay / UPI QR image.', 400);
      if (method === 'other' && (f.note ?? '').length < 3) throw new ApiError('Say how the customer should pay (e.g. cash at the office).', 400);
      s.payDetails = { method, bank: method === 'other' ? null : bank, upiId: method === 'upi_qr' ? f.upiId ?? '' : '', hasQr, note: f.note ?? '', setBy: 'You (demo)', setAt: new Date().toISOString() };
    },
    async recordBankTransfer(orderId, fields, receipts) {
      await wait(600);
      const s = stateOf(orderId);
      const f = Object.fromEntries(fields);
      const total = totals.get(orderId) ?? 0;
      if (s.cancelled) throw new ApiError('This order is already paid or closed.', 409);
      if (s.transferWaiting) throw new ApiError('A bank transfer is already waiting for accounts on this order.', 409);
      if (Math.round(Number(f.amount) * 100) !== Math.round(total * 100)) throw new ApiError(`A bank transfer must be for the full order amount: ₹${total.toLocaleString('en-IN')}.`, 400);
      if (!/^[A-Z0-9]{6,30}$/.test((f.reference ?? '').toUpperCase().replace(/[\s\-/]/g, ''))) {
        throw new ApiError('Enter the UTR / bank reference from the screenshot (6–30 letters and numbers).', 400);
      }
      if (!receipts.length) throw new ApiError('Attach the payment screenshot or receipt.', 400);
      // As the server does: every waiting link stops, so the customer cannot pay twice.
      s.parts = s.parts.map((x) => (x.status === 'pending' ? { ...x, status: 'cancelled', url: null } : x));
      s.transferWaiting = true;
      s.utr = f.reference ?? '';
    },
    async paymentRequestPdf() {
      await wait();
      throw new ApiError('Demo data: there is no PDF to open.', 0);
    },
    payDetailsQrUrl: () => '',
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
