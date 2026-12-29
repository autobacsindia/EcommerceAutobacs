/**
 * Demo payments (EXPO_PUBLIC_WS_MOCK=1): one in-memory store behind the
 * Payments list and the opened payment, so a demo "approve" or "record payment"
 * shows on both. Nothing is sent anywhere; amounts are fixed demo figures.
 * `can` follows the server's rule for the demo viewer (EXPO_PUBLIC_WS_MOCK_TEAM):
 * accounts and the admin approve / decline / hold; only the admin pays.
 */
import type { PayCan, PayDeskApi, PayDetail, PayStatus, ToPayPage, ToPayRow, ToPayTotals, ToPayType } from './payDesk';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const VIEWER = process.env.EXPO_PUBLIC_WS_MOCK_TEAM || '';

const LABELS: Record<PayStatus, string> = {
  submitted: 'Waiting for accounts', approved: 'Approved — waiting for admin to pay', on_hold: 'On hold — do not pay yet',
  paid: 'Paid', declined: 'Declined', cancelled: 'Cancelled', incomplete: 'Details missing',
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
    edit: decides ? status === 'submitted' || status === 'approved' || status === 'on_hold' : status === 'submitted',
    editPayment: decides && status === 'paid' && !paidByCredit, linkOrder: true, linkProject: true,
    moveToCourier: (decides || VIEWER === 'operations' || VIEWER === 'procurement') && (status === 'submitted' || status === 'approved'),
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

const TO_PAY_LABELS: Record<ToPayType, string> = {
  supplier: 'Supplier payment', expense: 'Expense', reimbursement: 'Reimbursement', subscription: 'Subscription / due',
  refund_bank: 'Customer refund — bank transfer', refund_order: 'Customer refund — order / cancelled item',
  refund_extra: 'Customer refund — extra charge', affiliate: 'Affiliate payout',
};
/** The demo admin's "To pay": the approved / held requests above plus a few refunds (fixed demo figures). */
function toPayRows(): ToPayRow[] {
  const fromRequests: ToPayRow[] = rows.filter((r) => r.status === 'approved' || r.status === 'on_hold').map((r) => ({
    key: `request:${r.id}`, type: r.kind === 'supplier' ? 'supplier' : 'expense', typeLabel: '', id: r.id, ref: r.number,
    who: r.payee?.name || r.requestedBy || '', detail: r.requestedBy ? `Raised by ${r.requestedBy}` : '',
    amount: r.amount, amountNote: '', status: r.status === 'on_hold' ? 'on_hold' : 'to_pay', statusLabel: '', waitingSince: r.createdAt,
  }));
  const extra: ToPayRow[] = [
    { key: 'return:rr2', type: 'refund_bank', typeLabel: '', id: 'rr2', ref: 'RT-0094', who: 'Shree Motors', detail: 'AB-10391 · Sent by Demo Accounts', amount: 19100, amountNote: '', status: 'to_pay', statusLabel: '', waitingSince: ago(1) },
    { key: 'refund:o5:c1', type: 'refund_order', typeLabel: '', id: 'o5', ref: '#AB-24098', who: 'Anil K', detail: 'Door visor', amount: 2500, amountNote: 'The bank did not answer. Try again.', status: 'failed', statusLabel: '', waitingSince: ago(20) },
    { key: 'affiliate:a1', type: 'affiliate', typeLabel: '', id: 'a1', ref: 'AF-1A2B', who: 'Drive Kerala', detail: 'Code DRIVEKL', amount: 3200, amountNote: '', status: 'to_pay', statusLabel: '', waitingSince: ago(70) },
  ];
  const STATUS = { to_pay: 'To pay', on_hold: 'On hold', failed: 'Failed — needs action' } as const;
  return [...fromRequests, ...extra]
    .map((r) => ({ ...r, typeLabel: TO_PAY_LABELS[r.type], statusLabel: STATUS[r.status] }))
    .sort((a, b) => (a.waitingSince || '').localeCompare(b.waitingSince || ''));
}
function totals(list: ToPayRow[]): ToPayTotals {
  const t: ToPayTotals = { count: 0, total: 0, onHold: 0, onHoldTotal: 0, failed: 0, unpriced: 0 };
  for (const r of list) {
    t.count += 1;
    if (r.status === 'failed') t.failed += 1;
    if (r.status === 'on_hold') { t.onHold += 1; t.onHoldTotal += r.amount ?? 0; } else if (r.amount == null) t.unpriced += 1; else t.total += r.amount;
  }
  return t;
}

export function createMockPayDeskApi(): PayDeskApi {
  return {
    async toPay(type): Promise<ToPayPage> {
      await wait(300);
      if (VIEWER !== 'admin') throw new Error('Not authorized.');
      const all = toPayRows();
      const kinds = [...new Set(all.map((r) => r.type))];
      return {
        items: type ? all.filter((r) => r.type === type) : all, nextCursor: null, type, truncated: false,
        summary: { ...totals(all), byType: kinds.map((k) => ({ type: k, label: TO_PAY_LABELS[k], ...totals(all.filter((r) => r.type === k)) })) },
      };
    },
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
    async moveToCourier(r, courierPartnerId) {
      await wait(250);
      const cur = rows.find((x) => x.id === r.id)!;
      return move(r.id, cur.status, 'edited', '', { categoryLabel: 'Courier', payee: { name: `Courier partner ${courierPartnerId}`, method: 'upi', upiId: 'demo@upi' }, can: { ...cur.can, moveToCourier: false } });
    },
    async edit(id, fields) {
      await wait(400);
      const cur = rows.find((x) => x.id === id)!;
      const f = Object.fromEntries(fields);
      return move(id, cur.status, 'edited', f.reason, { rev: (cur.rev ?? 0) + 1, editedAt: new Date().toISOString(), ...(f.amount ? { amount: Number(f.amount) } : {}), description: f.description, ...(f.payee ? { payee: JSON.parse(f.payee) } : {}) });
    },
    async editPaid(id, fields) {
      await wait(400);
      const cur = rows.find((x) => x.id === id)!;
      const f = Object.fromEntries(fields);
      return move(id, 'paid', 'payment_edited', f.reason, { payment: { ...cur.payment!, method: f.method, reference: f.reference, transactionAt: f.transactionAt } });
    },
    async addManual(fields) {
      await wait(400);
      const f = Object.fromEntries(fields);
      const cur = rows.find((x) => x.status === 'paid') ?? rows[0];
      const row: PayDetail = {
        ...cur, id: `pr-manual-${rows.length}`, number: `PR-2026-09${rows.length}`, kind: 'expense', status: 'paid', statusLabel: 'Paid', amount: Number(f.amount), description: f.description, credit: null, files: [],
        payee: { name: f.payee ? JSON.parse(f.payee).name : 'Demo payee', method: '' }, payment: { method: f.method, reference: f.reference, transactionAt: f.transactionAt, paidAt: new Date().toISOString() },
        manual: { addedByName: 'Demo Accounts', addedAt: new Date().toISOString(), paidFrom: f.paidFrom, paidBy: f.paidBy, relatedPayment: null },
      };
      rows = [row, ...rows];
      return row;
    },
    async linkOrder(id, orderId) {
      await wait(300);
      return move(id, rows.find((x) => x.id === id)!.status, 'edited', '', { order: orderId ? { id: orderId, number: `#${orderId.toUpperCase()}` } : null });
    },
    async setLinks(id, body) {
      await wait(300);
      const cur = rows.find((x) => x.id === id)!;
      return move(id, cur.status, 'edited', '', {
        ...('project' in body ? { project: body.project ? { id: 'p', code: body.project, name: '' } : null } : {}),
        ...('task' in body ? { task: body.task ? { id: 't', code: body.task, title: '' } : null } : {}), ...('reference' in body ? { reference: body.reference } : {}),
      });
    },
    async readSlip() {
      await wait(600);
      return { status: 'unreadable', message: 'Demo: screenshots are not read.', token: 'demo' };
    },
    async pay(r, input) {
      await wait(400);
      return move(r.id, 'paid', 'paid', `${input.method.toUpperCase()} ${input.reference}`.trim(), {
        payment: { method: input.method, reference: input.reference, paidByName: 'Demo Admin', paidAt: new Date().toISOString(), transactionAt: input.transactionAt },
      });
    },
  };
}
