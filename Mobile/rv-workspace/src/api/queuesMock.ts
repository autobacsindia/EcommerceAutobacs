/**
 * Demo data for the team queues (EXPO_PUBLIC_WS_MOCK=1): made-up orders,
 * returns, extra charges, suppliers and errors, in memory. Nothing is sent
 * anywhere. Amounts are fixed demo figures, never worked out here.
 */
import { ApiError } from './http';
import type { PayLaterState, SalesTypeRow, QueuesApi, SiteErrorDetail } from './queues';
import { mockReturnRows, mockSupplierRows } from './supplyMock';
import { mockExtras, mockExtraTab } from './orderMoneyMock';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const demoErrors: SiteErrorDetail[] = [
  {
    _id: 'c1', feature: 'checkout', step: 'gateway-load', level: 'error', name: 'Error', message: 'Payment window closed before load', path: '/checkout', count: 4, firstSeenAt: ago(50), lastSeenAt: ago(2), status: 'open', reopenedAt: ago(20), reopenCount: 1, resolvedNote: 'Waited longer for the window', lastRelease: 'demo-1',
    samples: [{ at: ago(2), url: '/checkout', message: 'Payment window closed before load', browser: 'Chrome 140', os: 'Android', device: 'mobile', release: 'demo-1', user: { _id: 'u1', name: 'Rahul Menon', email: 'rahul@example.test' }, orderId: 'or1', context: { step: 'pay' }, stack: 'Error: closed\n  at checkout.js:12' }],
  },
  { _id: 'c2', feature: 'page-crash', step: 'uncaught', name: 'TypeError', message: 'Wallet extension script failed', path: '/', count: 9, firstSeenAt: ago(90), lastSeenAt: ago(9), status: 'noise', noiseRule: 'crypto-wallet', samples: [] },
];

export function createMockQueuesApi(): QueuesApi {
  /** Orders let ship before payment in this demo, with the reason. */
  const shipFirst: Record<string, string> = {};
  const payLaterState = (label: string, reason: string, dueAt: string | null): PayLaterState => ({ label, due: true, approvedAt: ago(30), approvedBy: 'Demo Staff', reason, dispatchedAt: dueAt ? ago(40) : null, dueAt, overdueDays: 0, payUrl: null, linkBlocked: null, reminders: 0 });
  let typeRows: SalesTypeRow[] = [
    { id: 'st1', orderNumber: 'AB-10431', createdAt: ago(5), status: 'awaiting_payment', paymentStatus: 'pending', amount: 45000, customer: { name: 'Demo Spares', phone: '+91 98000 00401', city: 'Kochi' }, salesPerson: 'Rahul', bankTransferPending: false,
      salesType: { type: 'b2b', label: 'B2B', reason: 'Business order at B2B item prices.', company: { legalName: 'Demo Spares Pvt Ltd', gstin: '32ABCDE1234F1Z5' }, check: { status: 'pending' } }, typeChange: { to: 'b2c', toLabel: 'B2C', allowed: true, why: null } },
    { id: 'st2', orderNumber: 'AB-10425', createdAt: ago(28), status: 'awaiting_payment', paymentStatus: 'pending', amount: 12500, customer: { name: 'Leela Das', phone: '+91 98000 00402', city: 'Thrissur' }, salesPerson: 'Rahul', bankTransferPending: false,
      salesType: { type: 'b2c', label: 'B2C', reason: 'Retail order, no offer applied.', company: null, check: { status: 'approved', byName: 'Demo Staff', at: ago(20), note: 'Checked' } }, typeChange: { to: 'b2b', toLabel: 'B2B', allowed: true, why: null } },
  ];
  return {
    async work(queue) {
      await wait();
      // Accounts' Refunds: the demo order with an item waiting for approval and a refund to retry.
      if (queue === 'refunds') {
        return {
          nextCursor: null,
          orders: [{ id: 'o5', orderNumber: 'AB-24098', customer: { name: 'Nisha Thomas' }, totalAmount: 9300, createdAt: ago(60), enteredAt: ago(22), soldBy: 'Website', city: 'Kottayam', lines: [{ name: 'Roof rail set', quantity: 1 }], summary: 'Refund approval' }],
        };
      }
      return {
        nextCursor: null,
        orders: [
          { id: 'o1', orderNumber: 'AB-10431', customer: { name: 'Sanjay M' }, totalAmount: 18900, createdAt: ago(6), enteredAt: ago(6), soldBy: 'Website', city: 'Chennai', lines: [{ name: 'Rear bumper guard', quantity: 1 }], summary: 'Stock check' },
          { id: 'o2', orderNumber: 'AB-10402', customer: { name: 'Anil P' }, totalAmount: 64200, createdAt: ago(70), enteredAt: ago(70), soldBy: 'Rahul (GTM)', city: 'Pune', lines: [{ name: 'Roof rack', quantity: 1 }], summary: 'Shipped', eta: { overdue: 1, dueToday: 0, missing: 0, earliest: null, noReason: 1 } },
        ],
      };
    },
    async lineAction() { await wait(); },
    async suppliersOwe(_cursor, filters) {
      await wait();
      const all = [
        { returnId: 'r1', returnRef: 'RET-1042', claimId: 'c1', supplierName: 'Demo Supplier', kind: 'credit_note', amount: 3200, reference: 'CN-88', paymentRequestRef: 'PR-0107', promisedAt: new Date(Date.now() - 34 * 864e5).toISOString(), ageDays: 34 },
        { returnId: 'r2', returnRef: 'RET-1039', claimId: 'c2', supplierName: 'Demo Lights', kind: 'refund', amount: 900, reference: null, paymentRequestRef: null, promisedAt: new Date(Date.now() - 4 * 864e5).toISOString(), ageDays: 4 },
      ];
      const items = all.filter((c) => (!filters?.supplier || c.supplierName === filters.supplier) && (!filters?.kind || c.kind === filters.kind));
      return { items, nextCursor: null, totals: [{ supplierName: 'Demo Supplier', amount: 3200, claims: 1 }, { supplierName: 'Demo Lights', amount: 900, claims: 1 }], summary: { count: items.length } };
    },
    async returns(queue) {
      await wait();
      // Accounts' "Returned items": the two demo returns the refund screen opens (api/moneyMock.ts).
      if (queue === 'refund') {
        return {
          nextCursor: null, summary: { count: 2 },
          returns: [
            { id: 'rr1', ref: 'RT-0091', orderId: 'o2', orderNumber: 'AB-10377', customer: 'Meera S', items: [{ name: 'Seat cover set', quantity: 1, reasonLabel: 'Wrong fit' }], status: 'received', stage: 'Refund due', refund: { status: 'pending', amount: 4050 }, createdAt: ago(50), ageDays: 2 },
            { id: 'rr2', ref: 'RT-0094', orderId: 'o2', orderNumber: 'AB-10391', customer: 'Shree Motors', items: [{ name: 'Bull bar', quantity: 1, reasonLabel: 'Damaged on arrival' }], status: 'received', stage: 'Refund due', refund: { status: 'pending', amount: 19100 }, createdAt: ago(80), ageDays: 3 },
          ],
        };
      }
      return { nextCursor: null, returns: mockReturnRows(queue) };
    },
    async extras(tab) {
      await wait();
      if (tab !== 'awaiting_accounts') return { nextCursor: null, extras: mockExtras().filter((x) => mockExtraTab(x) === tab) };
      return { nextCursor: null, extras: [...mockExtras().filter((x) => mockExtraTab(x) === tab), { id: 'x1', orderNumber: 'AB-10418', customer: { name: 'Karthik Rao', city: 'Mysuru' }, salesPerson: 'Rahul (GTM)', amount: 2500, reason: 'Fitting at partner garage', status: 'awaiting_accounts', statusLabel: 'Waiting for accounts', requestedAt: ago(4), can: { decide: true } }] };
    },
    async decideExtra() { await wait(); },
    async payLater(view) {
      await wait();
      const all = view === 'due' ? [{ id: 'o9', orderNumber: 'AB-10360', amount: 120000, customer: { name: 'Shree Motors', city: 'Hubli' }, salesPerson: 'Priya (Head)', payLater: payLaterState('Shipped – payment due', 'Regular customer', ago(-24 * 9)) }] : [];
      return { nextCursor: null, summary: { owed: 120000, count: 1, overdue: 0, dueDays: 15 }, orders: all };
    },
    async salesTypes(view) {
      await wait();
      return { nextCursor: null, canCheck: true, orders: typeRows.filter((r) => (view === 'check' ? r.salesType.check?.status === 'pending' : r.salesType.check?.status === 'approved' && (view === 'approved' || !shipFirst[r.id]))) };
    },
    async payLaterOption(id) {
      await wait();
      const r = typeRows.find((x) => x.id === id);
      const base = { dueDays: 15, salesType: r?.salesType ?? null, typeChange: r?.typeChange ?? null };
      if (!r) return { ...base, canApprove: false, why: null };
      if (shipFirst[id]) return { ...base, canApprove: false, approved: { id, orderNumber: r.orderNumber, amount: r.amount, customer: r.customer, payLater: payLaterState('Ship before payment', shipFirst[id], null) } };
      return r.salesType.check?.status === 'approved' ? { ...base, canApprove: true, owed: 120000 } : { ...base, canApprove: false, why: 'accounts has not approved the type yet' };
    },
    async approvePayLater(id, reason) { await wait(); shipFirst[id] = reason.trim(); },
    async approveSalesType(id, note) {
      await wait();
      typeRows = typeRows.map((r) => (r.id === id ? { ...r, salesType: { ...r.salesType, check: { status: 'approved', byName: 'Demo Staff', at: ago(0), note: note.trim() } } } : r));
    },
    async changeSalesType(id, body) {
      await wait();
      typeRows = typeRows.map((r) => {
        if (r.id !== id) return r;
        const [fromLabel, toLabel] = body.to === 'b2b' ? ['B2C', 'B2B'] as const : ['B2B', 'B2C'] as const;
        const check = r.salesType.check!;
        return {
          ...r, typeChange: { to: body.to === 'b2b' ? 'b2c' : 'b2b', toLabel: fromLabel, allowed: true, why: null },
          salesType: { ...r.salesType, type: body.to, label: toLabel, company: body.buyer ?? null, check: { ...check, changes: [...(check.changes ?? []), { fromLabel, toLabel, byName: 'Demo Staff', at: ago(0), reason: body.reason }] } },
        };
      });
    },
    async suppliers(o) {
      await wait();
      return { nextAfter: null, suppliers: mockSupplierRows(o.status ?? 'active', o.q ?? o.filters?.q) };
    },
    async enquiries() {
      await wait();
      return { nextAfter: null, enquiries: [{ id: 'e1', ref: 'EQ-0042', status: 'sent', createdAt: ago(20), createdByName: 'Demo Staff', neededBy: null, items: [{ name: 'Fender flares, Thar 2023', qty: 2, unit: 'pcs' }], itemCount: 1, supplierCount: 3, sentCount: 3, repliedCount: 1 }] };
    },
    async siteErrors(status, _cursor, filters = {}) {
      await wait();
      const rows = demoErrors.filter((e) => (status === 'all' ? e.status !== 'noise' : e.status === status) && (!filters.feature || e.feature === filters.feature) && (!filters.q || e.message.toLowerCase().includes(filters.q.toLowerCase())));
      return { nextCursor: null, canResolve: true, features: ['checkout', 'page-crash'], errors: rows.map(({ samples: _s, ...e }) => e) };
    },
    async siteError(id) {
      await wait();
      const error = demoErrors.find((e) => e._id === id);
      if (!error) throw new ApiError('Not found.', 404);
      return { error: { ...error }, canResolve: true };
    },
    async setSiteError(id, status, note) {
      await wait();
      const e = demoErrors.find((x) => x._id === id);
      if (e) Object.assign(e, status === 'resolved' ? { status, resolvedNote: note, resolvedAt: new Date().toISOString(), resolvedBy: { name: 'Demo Staff' } } : { status });
    },
  };
}
