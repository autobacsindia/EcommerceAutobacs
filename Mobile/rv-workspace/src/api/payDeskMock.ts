/**
 * Demo payments (EXPO_PUBLIC_WS_MOCK=1): one in-memory store behind the
 * Payments list and the opened payment, so a demo "approve" or "record payment"
 * shows on both. Nothing is sent anywhere; amounts are fixed demo figures.
 * `can` follows the server's rule for the demo viewer (EXPO_PUBLIC_WS_MOCK_TEAM):
 * accounts and the admin approve / decline / hold; only the admin pays.
 */
import type { PayCan, PayDeskApi, PayDetail, PayStatus } from './payDesk';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const VIEWER = process.env.EXPO_PUBLIC_WS_MOCK_TEAM || '';

const LABELS: Record<PayStatus, string> = {
  submitted: 'Waiting for accounts', approved: 'Approved — waiting for admin to pay', on_hold: 'On hold — do not pay yet',
  paid: 'Paid', declined: 'Declined', cancelled: 'Cancelled',
};

export function mockCan(status: PayStatus, paidByCredit = false): PayCan {
  const admin = VIEWER === 'admin';
  const decides = admin || VIEWER === 'accounts';
  return {
    approve: decides && status === 'submitted',
    decline: decides && (status === 'submitted' || status === 'on_hold'),
    pay: admin && (status === 'submitted' || status === 'approved') && !paidByCredit,
    hold: decides && status === 'approved',
    release: decides && status === 'on_hold',
    cancel: status === 'submitted' && (admin || !decides),
  };
}

const row = (r: Omit<PayDetail, 'statusLabel' | 'can' | 'files' | 'history'> & Partial<Pick<PayDetail, 'files' | 'history'>>): PayDetail => ({
  files: [], history: [{ at: r.createdAt, byName: r.requestedBy, action: 'submitted' }],
  ...r, statusLabel: LABELS[r.status], can: mockCan(r.status, r.paidByCredit), payVersion: 'demo',
});

let rows: PayDetail[] = [
  row({
    id: 'pr1', number: 'PR-2026-0412', kind: 'expense', status: 'submitted', teamLabel: 'Operations', requestedBy: 'Demo Staff',
    amount: 1450, categoryLabel: 'Courier', description: 'DTDC pickup for AB-10421', createdAt: ago(3),
    payee: { name: 'DTDC Koramangala', method: 'upi', upiId: 'dtdc.kor@upi', phone: '+91 98450 00011' },
    files: [{ id: 'f1', kind: 'bill', name: 'dtdc-bill.jpg', contentType: 'image/jpeg' }],
  }),
  row({
    id: 'pr3', number: 'PR-2026-0405', kind: 'supplier', status: 'approved', teamLabel: 'Procurement', requestedBy: 'Demo Procurement',
    amount: 8800, description: 'Stereo for AB-24117', order: { id: 'o1', number: 'AB-24117' }, itemNames: ['Pioneer stereo'], createdAt: ago(20),
    payee: { name: 'Om Auto Parts', method: 'bank', accountName: 'Om Auto Parts', accountNumber: '50200012345678', ifsc: 'HDFC0001234', bankName: 'HDFC Bank' },
    credit: { amount: 3200 }, bill: 12000,
    history: [{ at: ago(20), byName: 'Demo Procurement', action: 'submitted' }, { at: ago(12), byName: 'Demo Accounts', action: 'approved' }],
  }),
  row({
    id: 'pr2', number: 'PR-2026-0398', kind: 'expense', status: 'paid', teamLabel: 'Operations', requestedBy: 'Demo Staff',
    amount: 820, categoryLabel: 'Fuel', description: 'Delivery run to Whitefield', createdAt: ago(50),
    payee: { name: 'Demo Staff', method: 'upi', upiId: 'demo@upi' },
    payment: { method: 'upi', reference: 'UTR4411', paidByName: 'Demo Admin', paidAt: ago(30), transactionAt: ago(31) },
    history: [{ at: ago(50), byName: 'Demo Staff', action: 'submitted' }, { at: ago(40), byName: 'Demo Accounts', action: 'approved' }, { at: ago(30), byName: 'Demo Admin', action: 'paid', note: 'UPI UTR4411' }],
  }),
];

export const mockPayRows = (): PayDetail[] => rows;
export function mockAddPayRow(r: Omit<PayDetail, 'statusLabel' | 'can' | 'files' | 'history'>): void {
  rows = [row(r), ...rows];
}

function move(id: string, status: PayStatus, action: string, note = '', patch: Partial<PayDetail> = {}): PayDetail {
  const cur = rows.find((r) => r.id === id);
  if (!cur) throw new Error('This payment request was not found.');
  const next: PayDetail = {
    ...cur, ...patch, status, statusLabel: LABELS[status], can: mockCan(status, cur.paidByCredit),
    history: [...cur.history, { at: new Date().toISOString(), byName: VIEWER === 'admin' ? 'Demo Admin' : 'Demo Accounts', action, note }],
  };
  rows = rows.map((r) => (r.id === id ? next : r));
  return next;
}

export function createMockPayDeskApi(): PayDeskApi {
  return {
    async get(id) {
      await wait();
      const r = rows.find((x) => x.id === id);
      if (!r) throw new Error('This payment request was not found.');
      return r;
    },
    async act(r, action, note = '') {
      await wait(250);
      if (action === 'approve') return move(r.id, 'approved', 'approved');
      if (action === 'decline') return move(r.id, 'declined', 'declined', note, { decisionNote: note });
      if (action === 'hold') return move(r.id, 'on_hold', 'on_hold', note, { decisionNote: note, hold: { note, byName: 'Demo' } });
      if (action === 'release') return move(r.id, 'approved', 'released', '', { hold: null });
      return move(r.id, 'cancelled', 'cancelled');
    },
    async pay(r, input) {
      await wait(400);
      return move(r.id, 'paid', 'paid', `${input.method.toUpperCase()} ${input.reference}`.trim(), {
        payment: { method: input.method, reference: input.reference, paidByName: 'Demo Admin', paidAt: new Date().toISOString(), transactionAt: input.transactionAt },
      });
    },
  };
}
