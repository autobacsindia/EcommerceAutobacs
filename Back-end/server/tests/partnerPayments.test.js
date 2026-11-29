/**
 * Autobacs Partner — "My payments" (routes/partner.js, services/supplierPortal/payments.js).
 * READ ONLY: no write route exists, and nothing here moves money.
 *
 * What must hold:
 *   - only the account's linked Supplier's bills / payments / credit; not linked → linked:false
 *   - open, unsettled bills only; owed = amount − paid; a bill with no amount is listed, never summed as 0
 *   - payments: approved + paid only (never submitted / on hold / declined / cancelled), newest first
 *   - credit = Σ APPROVED ledger rows (pending rows are not counted)
 *   - no margin, customer, staff names, internal notes, payee bank details, supplier ids in any response
 *   - keyset pages: no row repeated or skipped; junk cursor 400; signed out 401
 *   - writes to /payments are 404 (no such route)
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const emailMock = { sendEmail: async () => ({ success: true }), getStatus: () => ({ enabled: true }) };
jest.unstable_mockModule('../services/emailHandler.js', () => ({ default: emailMock }));

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const mongoose = (await import('mongoose')).default;
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: SupplierBill } = await import('../models/SupplierBill.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: SupplierLedgerEntry } = await import('../models/SupplierLedgerEntry.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { FORBIDDEN_SUPPLIER_KEYS } = await import('../utils/supplierPortalView.js');

const P = '/api/v1/partner';
const FORBIDDEN = new Set([
  ...FORBIDDEN_SUPPLIER_KEYS, 'payee', 'customer', 'requestedByName', 'createdByName', 'paidByName', 'decisionNote',
  'description', 'history', 'files', 'accountName', 'upiId', 'ifsc', 'supplier', 'supplierName', 'reservedPaise',
]);
const responses = [];
function forbiddenPaths(value, path = '$') {
  if (Array.isArray(value)) return value.flatMap((v, i) => forbiddenPaths(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [...(FORBIDDEN.has(k) ? [`${path}.${k}`] : []), ...forbiddenPaths(v, `${path}.${k}`)]);
  }
  return [];
}
const track = async (pending) => { const res = await pending; responses.push({ url: res.req?.path, body: res.body }); return res; };
const as = (token) => ({
  get: (url) => track(request(app).get(`${P}${url}`).set('Authorization', `Bearer ${token}`)),
  post: (url, body = {}) => track(request(app).post(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body)),
});

beforeAll(async () => { await dbHandler.connect(); await PaymentRequest.syncIndexes(); });
afterEach(async () => {
  const leaks = responses.flatMap((r) => forbiddenPaths(r.body).map((p) => `${r.url} ${p}`));
  responses.length = 0;
  expect(leaks).toEqual([]);
  await dbHandler.clearDatabase();
});
afterAll(async () => { await dbHandler.closeDatabase(); });

const staff = new mongoose.Types.ObjectId();
let seq = 0;
async function makeSupplier(status = 'approved', { linked = true } = {}) {
  seq += 1;
  const s = linked ? await Supplier.create({ name: `Sharma Auto ${seq}`, nameKey: `sharma auto ${seq}`, payment: { method: 'bank', accountName: 'Sharma', ifsc: 'HDFC0001234', accountLast4: '9012' } }) : null;
  const email = `p${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi',
    phone: '9876543210', status, emailVerifiedAt: new Date(), supplierId: s?._id ?? null,
  });
  return { supplier: s, api: as(signSupplierToken(account)) };
}

let n = 0;
const bill = (s, over = {}) => {
  n += 1;
  return SupplierBill.create({
    number: `SB-${n}`, supplier: s._id, supplierName: s.name, billNumber: `INV-${n}`, billDate: '2026-11-01',
    dueDate: '2026-12-10', amountPaise: 1000000, paidPaise: 0, description: 'internal note', createdBy: staff, createdByName: 'Staff', ...over,
  });
};
const payment = (s, over = {}) => {
  n += 1;
  return PaymentRequest.create({
    number: `PR-${n}`, kind: 'supplier', status: 'paid', team: 'procurement', requestedBy: staff, requestedByName: 'Staff',
    amount: 2500.5, category: 'supplier', description: 'margin 31% internal', supplier: s?._id ?? null, orderNumber: 'AB-1001',
    payee: { name: 'Sharma', method: 'bank', accountName: 'Sharma', accountNumber: '1234567890', ifsc: 'HDFC0001234' },
    customer: { name: 'A Customer', phone: '9000000000' },
    payment: { method: 'bank', reference: 'UTR123', paidAt: new Date('2026-11-20'), paidByName: 'Accounts' },
    ...over,
  });
};
const ledger = (s, kind, amountPaise, status = 'approved') => {
  n += 1;
  return SupplierLedgerEntry.create({ supplier: s._id, supplierName: s.name, kind, amountPaise, status, key: `k${n}` });
};

describe('partner payments — summary', () => {
  test('what we owe: open unsettled bills, owed = amount − paid, unknown amounts listed but not summed', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    await bill(me.supplier, { amountPaise: 1000000, paidPaise: 250000, dueDate: '2026-12-20' });
    await bill(me.supplier, { amountPaise: null, dueDate: '2026-12-01' });
    await bill(me.supplier, { status: 'cancelled' });
    await bill(me.supplier, { amountPaise: 500000, paidPaise: 500000, settled: true });
    await bill(other.supplier, { amountPaise: 9999900 });

    const res = await me.api.get('/payments/summary');
    expect(res.status).toBe(200);
    expect(res.body.linked).toBe(true);
    expect(res.body.owed.totalPaise).toBe(750000);
    expect(res.body.owed.amountMissing).toBe(1);
    expect(res.body.owed.more).toBe(false);
    // Soonest due first.
    expect(res.body.owed.bills.map((b) => b.dueDate)).toEqual(['2026-12-01', '2026-12-20']);
    expect(res.body.owed.bills[1]).toMatchObject({ amountPaise: 1000000, paidPaise: 250000, owedPaise: 750000, billNumber: expect.stringMatching(/^INV-/) });
  });

  test('credit: only APPROVED ledger rows count, signed by kind', async () => {
    const me = await makeSupplier();
    await ledger(me.supplier, 'refund_due', 3000000);
    await ledger(me.supplier, 'repaid', 1500000);
    await ledger(me.supplier, 'refund_due', 999900, 'pending');
    const res = await me.api.get('/payments/summary');
    expect(res.body.credit).toEqual([{ currency: 'INR', owedToUsPaise: 1500000 }]);
  });

  test('not linked → linked:false and nothing else', async () => {
    const me = await makeSupplier('approved', { linked: false });
    const res = await me.api.get('/payments/summary');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, linked: false });
    expect((await me.api.get('/payments')).body).toMatchObject({ payments: [], linked: false });
  });
});

describe('partner payments — list', () => {
  test('approved and paid only, mine only, newest first, with UTR on paid ones', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const paid = await payment(me.supplier, { createdAt: new Date('2026-11-10') });
    const approved = await payment(me.supplier, { status: 'approved', payment: {}, createdAt: new Date('2026-11-12') });
    for (const status of ['submitted', 'on_hold', 'declined', 'cancelled']) await payment(me.supplier, { status, payment: {} });
    await payment(other.supplier);
    await payment(null, { kind: 'expense' });

    const res = await me.api.get('/payments');
    expect(res.status).toBe(200);
    expect(res.body.payments.map((p) => p.id)).toEqual([String(approved._id), String(paid._id)]);
    expect(res.body.payments[1]).toMatchObject({
      state: 'paid', amountPaise: 250050, currency: 'INR', reference: 'UTR123', orderNumber: 'AB-1001', byCredit: false,
      paidAt: '2026-11-20T00:00:00.000Z',
    });
    expect(res.body.payments[0]).toMatchObject({ state: 'approved', reference: '', paidAt: null });
  });

  test('credit used and a whole-credit payment are shown as such; a foreign payment in its currency', async () => {
    const me = await makeSupplier();
    const entry = new mongoose.Types.ObjectId();
    await payment(me.supplier, { amount: 0, credit: { amount: 400, entry }, payment: { method: 'credit', paidAt: new Date() } });
    await payment(me.supplier, { amount: 0, currency: 'THB', foreignAmount: 1200, payment: { method: 'bank', paidAt: new Date(), reference: 'X' } });
    const res = await me.api.get('/payments');
    const byCredit = res.body.payments.find((p) => p.byCredit);
    expect(byCredit).toMatchObject({ creditUsedPaise: 40000, amountPaise: 0 });
    expect(res.body.payments.find((p) => p.currency === 'THB')).toMatchObject({ amountPaise: 120000 });
  });

  test('keyset pages: every payment once, ties broken by _id; junk cursor 400; signed out 401', async () => {
    const me = await makeSupplier();
    const same = new Date('2026-11-15T10:00:00Z');
    for (let i = 0; i < 7; i += 1) await payment(me.supplier, { createdAt: i < 4 ? same : new Date(Date.UTC(2026, 10, 1 + i)) });
    const seen = [];
    let cursor = '';
    for (let guard = 0; guard < 10; guard += 1) {
      const res = await me.api.get(`/payments?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...res.body.payments.map((p) => p.id));
      if (!res.body.nextCursor) break;
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect((await me.api.get('/payments?cursor=junk')).body.code).toBe('BAD_CURSOR');
    expect((await me.api.get('/payments?limit=0')).status).toBe(400);
    expect((await request(app).get(`${P}/payments`)).status).toBe(401);
  });

  test('a suspended supplier can still see their payments; there is no write route', async () => {
    const me = await makeSupplier('suspended');
    await payment(me.supplier);
    expect((await me.api.get('/payments')).body.payments).toHaveLength(1);
    expect((await me.api.post('/payments', { amount: 1 })).status).toBe(404);
  });

  test('the list query uses the supplier index (no collection scan)', async () => {
    const me = await makeSupplier();
    await payment(me.supplier);
    const plan = await PaymentRequest.find({ supplier: me.supplier._id, kind: 'supplier', status: { $in: ['approved', 'paid'] } })
      .sort({ createdAt: -1, _id: -1 }).limit(21).explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('payment_request_supplier');
  });
});
