/**
 * Autobacs Partner stock tools (2026-12-22): stock takes, sales insights, the
 * monthly payment statement, and the "stock is low" flag on a change.
 *
 * What must hold:
 *   - one open take per godown; counts are repeat-safe; none after finishing
 *   - the variance report adds up (expected + difference = counted), also with a
 *     recount and with a sale in between; finishing twice changes nothing
 *   - insights use only the supplier's own recorded sales, at the price of the day
 *   - the statement: paid in that India month only, per currency, never summed across
 *     currencies, an unknown amount is null; links expire and die on sign-out-all
 *   - the low-stock flag is set once per crossing and is the same on a retry
 *   - nothing of another supplier's, and nothing at all for a buyer-only account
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
const mongoose = (await import('mongoose')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: SupplierBill } = await import('../models/SupplierBill.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierStockMove } = await import('../models/SupplierStockMove.js');
const { default: SupplierStockTake } = await import('../models/SupplierStockTake.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { FORBIDDEN_SUPPLIER_KEYS } = await import('../utils/supplierPortalView.js');
const { ofTake } = await import('../repositories/supplierStockTakeRepository.js');
const { sales } = await import('../services/supplierPortal/salesInsights.js');
const { statement, cell, totalsOf } = await import('../services/supplierPortal/statement.js');

const P = '/api/v1/partner';
const staff = new mongoose.Types.ObjectId();
let seq = 0;
async function makeSupplier(over = {}) {
  seq += 1;
  const email = `t${seq}@example.test`;
  const s = await Supplier.create({ name: `Sharma ${seq}`, nameKey: `sharma ${seq}`, payment: { method: 'bank', accountName: 'S', ifsc: 'HDFC0001234', accountLast4: '9012' } });
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), reviewedAt: new Date(), supplierId: s._id, ...over,
  });
  const as = (r) => r.set('Authorization', `Bearer ${signSupplierToken(account)}`);
  const get = (path) => as(request(app).get(`${P}${path}`));
  const post = (path, body = {}) => as(request(app).post(`${P}${path}`)).send(body);
  return { account, supplier: s, get, post, move: (id, body) => post(`/listings/${id}/stock`, body) };
}
const listing = (s, over) => SupplierListing.create({
  supplierAccount: s.account._id, title: 'Brake pads', costPaise: 100000, gstPct: 18, availability: 'in', ...over,
});
const open = (path) => request(app).get(`/api/v1${path}`).buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});
const keysOf = (v) => (Array.isArray(v) ? v.flatMap(keysOf) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]) : []);
const noLeaks = (body) => expect(keysOf(body).filter((k) => FORBIDDEN_SUPPLIER_KEYS.includes(k))).toEqual([]);

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(async () => { await Promise.all([SupplierStockTake.syncIndexes(), SupplierStockMove.syncIndexes()]); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('stock takes', () => {
  test('one open take per godown, also when two phones start together', async () => {
    const s = await makeSupplier({ godowns: [{ name: 'Store' }] });
    const [a, b] = await Promise.all([s.post('/stock-takes'), s.post('/stock-takes')]);
    expect(a.body.take.id).toBe(b.body.take.id);
    expect(await SupplierStockTake.countDocuments({})).toBe(1);
    const other = await s.post('/stock-takes', { godown: String(s.account.godowns[0]._id) });
    expect(other.status).toBe(201);
    expect(other.body.take.godownName).toBe('Store');
  });

  test('the report adds up: short, over, recounted, and with a sale in between', async () => {
    const s = await makeSupplier();
    const [a, b, c, d] = [await listing(s, { title: 'A' }), await listing(s, { title: 'B' }), await listing(s, { title: 'C' }), await listing(s, { title: 'D' })];
    for (const l of [a, b, c, d]) await s.move(l._id, { type: 'in', qty: 10 });
    const { take } = (await s.post('/stock-takes')).body;
    await s.move(a._id, { type: 'count', qty: 7, take: take.id });
    await s.move(b._id, { type: 'count', qty: 12, take: take.id });
    await s.move(c._id, { type: 'count', qty: 8, take: take.id });
    await s.move(c._id, { type: 'out', qty: 3 });               // a real sale after the count: 5 left
    await s.move(c._id, { type: 'count', qty: 6, take: take.id }); // recount: one more turned up
    const res = await s.get(`/stock-takes/${take.id}`);
    expect(res.status).toBe(200);
    noLeaks(res.body);
    const rows = Object.fromEntries(res.body.rows.map((r) => [r.title, r]));
    expect(rows.A).toMatchObject({ expected: 10, counted: 7, diff: -3, diffPaise: -300000 });
    expect(rows.B).toMatchObject({ expected: 10, counted: 12, diff: 2, diffPaise: 200000 });
    expect(rows.C).toMatchObject({ expected: 7, counted: 6, diff: -1 }); // 10 − 3 sold = 7 expected
    expect(res.body.totals).toEqual({ products: 3, counted: 25, found: 2, missing: 4, foundPaise: 200000, missingPaise: 400000 });
    expect(res.body.notCounted).toEqual([expect.objectContaining({ title: 'D', qty: 10 })]);
  });

  test('a retried count is counted once; finishing twice is the same; no counts afterwards', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    const never = await listing(s, { title: 'Left out' });
    await s.move(l._id, { type: 'in', qty: 5 });
    await s.move(never._id, { type: 'in', qty: 2 });
    const { take } = (await s.post('/stock-takes')).body;
    const body = { type: 'count', qty: 4, take: take.id, key: 'count-key-1' };
    await s.move(l._id, body);
    expect((await s.move(l._id, body)).body.replayed).toBe(true);
    const one = await s.post(`/stock-takes/${take.id}/finish`);
    expect(one.body.take).toMatchObject({ status: 'finished', counts: 1, totals: { products: 1, missing: 1, missingPaise: 100000 } });
    // Stock keeps moving afterwards; the finished report does not.
    await s.move(never._id, { type: 'out', qty: 2 });
    const two = await s.post(`/stock-takes/${take.id}/finish`);
    expect(two.body.take).toEqual(one.body.take);
    expect((await s.get(`/stock-takes/${take.id}`)).body).toMatchObject({ notCountedTotal: 1, notCounted: [{ title: 'Left out', qty: 2 }] });
    const late = await s.move(l._id, { type: 'count', qty: 9, take: take.id, key: 'count-key-2' });
    expect([late.status, late.body.code]).toEqual([409, 'TAKE_CLOSED']);
    expect((await SupplierListing.findById(l._id)).qty).toBe(4);
    expect((await s.post('/stock-takes')).body.created).toBe(true);
  });

  test('a count racing the finish is either in the report or refused, never lost', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    await s.move(l._id, { type: 'in', qty: 5 });
    const { take } = (await s.post('/stock-takes')).body;
    const [count] = await Promise.all([s.move(l._id, { type: 'count', qty: 3, take: take.id, key: 'race-key-1' }), s.post(`/stock-takes/${take.id}/finish`)]);
    const { body } = await s.get(`/stock-takes/${take.id}`);
    expect(body.take.status).toBe('finished');
    expect(body.take.counts).toBe(count.status === 200 ? 1 : 0);
    expect(body.rows).toHaveLength(count.status === 200 ? 1 : 0);
    expect(body.take.totals.products).toBe(body.rows.length);
  });

  test("a take is for its own godown, for counts only, and only the owner's", async () => {
    const s = await makeSupplier({ godowns: [{ name: 'Store' }] });
    const other = await makeSupplier();
    const l = await listing(s);
    const { take } = (await s.post('/stock-takes')).body;
    expect((await s.move(l._id, { type: 'count', qty: 1, take: take.id, godown: String(s.account.godowns[0]._id) })).body.code).toBe('TAKE_CLOSED');
    expect((await s.move(l._id, { type: 'in', qty: 1, take: take.id })).status).toBe(400);
    const theirs = await listing(other);
    expect((await other.move(theirs._id, { type: 'count', qty: 1, take: take.id })).body.code).toBe('TAKE_CLOSED');
    expect((await other.get(`/stock-takes/${take.id}`)).status).toBe(404);
    expect((await other.post(`/stock-takes/${take.id}/finish`)).status).toBe(404);
    expect((await other.get('/stock-takes')).body.items).toEqual([]);
  });

  test('the list pages without repeats', async () => {
    const s = await makeSupplier();
    for (let i = 0; i < 3; i += 1) await s.post(`/stock-takes/${(await s.post('/stock-takes')).body.take.id}/finish`);
    const p1 = (await s.get('/stock-takes?limit=2')).body;
    const p2 = (await s.get(`/stock-takes?limit=2&cursor=${p1.nextCursor}`)).body;
    expect(new Set([...p1.items, ...p2.items].map((t) => t.id)).size).toBe(3);
    expect(p2.nextCursor).toBeNull();
    expect((await s.get('/stock-takes?cursor=junk')).status).toBe(400);
  });
});

describe('sales insights', () => {
  const now = new Date('2026-12-22T06:00:00Z');
  const sold = (s, l, qty, at, over = {}) => SupplierStockMove.collection.insertOne({
    supplierAccount: s.account._id, listing: l._id, variantId: null, title: l.title, reason: 'sold', delta: -qty, qtyAfter: 0, createdAt: new Date(at), unitCostPaise: 100000, ...over,
  });
  const old = (l) => SupplierListing.collection.updateOne({ _id: l._id }, { $set: { createdAt: new Date('2026-01-01') } });

  test('units, value at the price of the day, India days, previous period, best and slowest', async () => {
    const s = await makeSupplier();
    const other = await makeSupplier();
    const pads = await listing(s, { title: 'Pads', qty: 4, trackStock: true });
    const horn = await listing(s, { title: 'Horn', qty: 9, trackStock: true, costPaise: 5000 });
    const fresh = await listing(s, { title: 'New item', qty: 9, trackStock: true });
    await Promise.all([old(pads), old(horn)]);
    await sold(s, pads, 2, '2026-12-21T20:00:00Z');                                // 22 Dec 01:30 in India
    await sold(s, pads, 1, '2026-12-10T06:00:00Z', { unitCostPaise: 90000 });      // cheaper then
    await sold(s, horn, 1, '2026-12-10T06:00:00Z', { unitCostPaise: undefined });  // before prices were kept
    await sold(s, pads, 5, '2026-11-10T06:00:00Z');                                // previous 30 days
    await sold(s, pads, 1, '2026-12-11T06:00:00Z', { reason: 'returned', delta: 1 });
    await sold(s, pads, 9, '2026-12-11T06:00:00Z', { reason: 'damaged' });
    await sold(other, pads, 50, '2026-12-11T06:00:00Z');

    const r = await sales(s.account._id, {}, now);
    expect(r).toMatchObject({ days: 30, from: '2026-11-23', to: '2026-12-22', units: 4, valuePaise: 200000 + 90000 + 5000, estimated: true, returned: 1, previousUnits: 5 });
    expect(r.daily).toHaveLength(30);
    expect(r.daily.at(-1)).toEqual({ day: '2026-12-22', units: 2 });
    expect(r.daily.find((d) => d.day === '2026-12-10').units).toBe(2);
    expect(r.daily.reduce((n, d) => n + d.units, 0)).toBe(r.units);
    expect(r.best.map((p) => [p.title, p.units, p.onHand])).toEqual([['Pads', 3, 4], ['Horn', 1, 9]]);
    expect(r.slow.map((p) => p.title)).toEqual(['Horn', 'Pads']);
    expect(r.slow.some((p) => p.title === fresh.title)).toBe(false);

    const one = await sales(s.account._id, { listingId: String(pads._id) }, now);
    expect(one).toMatchObject({ units: 3, valuePaise: 290000, estimated: false, previousUnits: 5, best: [], slow: [] });
  });

  test('the price is kept when a sale is recorded, so a later price change does not rewrite it', async () => {
    const s = await makeSupplier();
    const l = await listing(s, { variants: [{ name: 'Red', costPaise: 70000 }, { name: 'Blue' }] });
    const [red, blue] = l.variants;
    for (const v of [red, blue]) await s.move(l._id, { type: 'in', qty: 5, variantId: String(v._id) });
    await s.move(l._id, { type: 'out', qty: 2, variantId: String(red._id) });
    await s.move(l._id, { type: 'out', qty: 1, variantId: String(blue._id) });
    await SupplierListing.updateOne({ _id: l._id }, { $set: { costPaise: 999900 } });
    const res = await s.get('/reports/sales?days=7');
    expect(res.body).toMatchObject({ units: 3, valuePaise: 2 * 70000 + 100000, estimated: false });
    noLeaks(res.body);
  });

  test("bad input is 400, another supplier's product is 404", async () => {
    const s = await makeSupplier();
    const theirs = await listing(await makeSupplier());
    expect((await s.get('/reports/sales?days=31')).status).toBe(400);
    expect((await s.get(`/reports/sales?listingId=${theirs._id}`)).status).toBe(404);
    expect((await s.get('/reports/sales')).body.daily).toHaveLength(30);
  });
});

describe('monthly statement', () => {
  const now = new Date('2026-12-22T06:00:00Z');
  let n = 0;
  const pay = (s, over = {}) => {
    n += 1;
    return PaymentRequest.create({
      number: `PR-${n}`, kind: 'supplier', status: 'paid', team: 'procurement', requestedBy: staff, requestedByName: 'Staff',
      amount: 2500.5, category: 'supplier', supplier: s.supplier._id, orderNumber: 'AB-1',
      payee: { name: 'S', method: 'bank' }, payment: { method: 'bank', reference: `UTR${n}`, paidAt: new Date('2026-11-20') }, ...over,
    });
  };
  const bill = (s, over = {}) => {
    n += 1;
    return SupplierBill.create({ number: `SB-${n}`, supplier: s.supplier._id, supplierName: s.supplier.name, billNumber: `INV-${n}`, billDate: '2026-11-05', dueDate: '9999-12-31', amountPaise: 1000000, paidPaise: 250000, createdBy: staff, ...over });
  };

  test('only money that moved in the India month; per currency; unknown amounts are null', async () => {
    const s = await makeSupplier();
    const other = await makeSupplier();
    await pay(s);
    await pay(s, { payment: { method: 'bank', reference: 'late', paidAt: new Date('2026-12-03'), transactionAt: new Date('2026-11-30T18:00:00Z') } }); // 30 Nov 23:30 IST
    await pay(s, { payment: { method: 'bank', reference: 'dec', paidAt: new Date('2026-11-30T19:00:00Z') } }); // 1 Dec 00:30 IST
    await pay(s, { currency: 'THB', amount: 9000, foreignAmount: 3500.25, credit: { amount: 100, entry: staff } });
    await pay(s, { currency: 'THB', amount: 0, foreignAmount: null });
    await pay(s, { status: 'approved' });
    await pay(other);
    await bill(s);
    await bill(s, { amountPaise: null, paidPaise: 0 });
    await bill(s, { billDate: '2026-12-01' });
    await bill(s, { status: 'cancelled' });

    const r = await statement(s.account, { month: '2026-11' }, now);
    expect(r.payments.map((p) => p.amountPaise)).toEqual([250050, 350025, null, 250050]);
    expect(r.payments.at(-1).reference).toBe('late');
    expect(r.totals).toEqual([
      { currency: 'INR', payments: 2, paidPaise: 500100, creditUsedPaise: 0, amountMissing: 0 },
      { currency: 'THB', payments: 2, paidPaise: 350025, creditUsedPaise: 10000, amountMissing: 1 },
    ]);
    expect(r).toMatchObject({ billsTotalPaise: 1000000, billsAmountMissing: 1, more: false });
    expect(r.bills).toHaveLength(2);
    expect(r.bills[0]).toMatchObject({ dueDate: '', owedPaise: 750000 });
    expect(r.owedNow).toMatchObject({ totalPaise: 1500000, amountMissing: 1 });
    noLeaks(r);
  });

  test('the PDF and CSV links open without a sign-in, and say what the screen says', async () => {
    const s = await makeSupplier();
    await pay(s, { payment: { method: 'bank', reference: '=HYPERLINK("x")', paidAt: new Date('2026-11-20') } });
    for (let i = 0; i < 60; i += 1) await bill(s);
    const csv = await s.post('/payments/statement/link', { month: '2026-11', format: 'csv' });
    const c = await open(csv.body.path);
    expect(c.status).toBe(200);
    expect(c.headers['content-type']).toMatch(/text\/csv/);
    expect(c.headers['content-disposition']).toMatch(/attachment; filename="autobacs-payments-2026-11\.csv"/);
    expect(c.body.toString()).toContain('"\'=HYPERLINK(""x"")"');
    expect(c.body.toString()).toContain('Total paid,,,,,INR,2500.50');
    const pdf = await open((await s.post('/payments/statement/link', { month: '2026-11', format: 'pdf' })).body.path);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    expect((pdf.body.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBe(2); // no stray footer pages
  });

  test('a link dies when every phone is signed out; a made-up one never works', async () => {
    const s = await makeSupplier();
    const { path } = (await s.post('/payments/statement/link', { month: '2026-11', format: 'pdf' })).body;
    await SupplierAccount.updateOne({ _id: s.account._id }, { $inc: { sessionVersion: 1 } });
    expect((await open(path)).status).toBe(401);
    expect((await open('/partner/payments/statement/file?t=abc')).status).toBe(410);
    const labelsLink = await (await makeSupplier()).post('/labels', {});
    expect(labelsLink.status).toBe(400);
  });

  test('not linked, a bad month, a future month', async () => {
    const s = await makeSupplier({ supplierId: null });
    expect((await s.get('/payments/statement?month=2026-11')).body).toEqual({ success: true, linked: false, month: '2026-11' });
    expect((await s.post('/payments/statement/link', { month: '2026-11', format: 'pdf' })).body.code).toBe('NOT_LINKED');
    expect((await s.get('/payments/statement?month=2026-13')).status).toBe(400);
    expect((await s.get('/payments/statement?month=2999-01')).status).toBe(400);
  });

  test('pure parts', () => {
    expect(cell('-12.50')).toBe('-12.50');
    expect(cell('-1+1')).toBe("'-1+1");
    expect(totalsOf([])).toEqual([]);
  });
});

test('the low-stock flag: once per crossing, and the same answer on a retry', async () => {
  const s = await makeSupplier();
  const l = await listing(s, { lowStockAt: 3 });
  expect((await s.move(l._id, { type: 'in', qty: 5 })).body.move.alert).toBeNull();
  const cross = { type: 'out', qty: 2, key: 'crossing-1' };
  expect((await s.move(l._id, cross)).body.move.alert).toBe('low');
  expect((await s.move(l._id, cross)).body).toMatchObject({ replayed: true, move: { alert: 'low' } });
  expect((await s.move(l._id, { type: 'out', qty: 1 })).body.move.alert).toBeNull();
  expect((await s.move(l._id, { type: 'out', qty: 2 })).body.move.alert).toBe('out');
});

test('a buyer-only account is refused everywhere', async () => {
  const s = await makeSupplier({ roles: { warehouse: false, buyer: true } });
  const id = '64b000000000000000000001';
  for (const path of ['/stock-takes', `/stock-takes/${id}`, '/reports/sales', '/payments/statement']) expect((await s.get(path)).status).toBe(403);
  for (const path of ['/stock-takes', `/stock-takes/${id}/finish`, '/payments/statement/link']) expect((await s.post(path)).status).toBe(403);
});

test('a take report reads only its own counts, however many moves the supplier has', async () => {
  const s = await makeSupplier();
  const take = new mongoose.Types.ObjectId();
  const row = (i) => ({ supplierAccount: s.account._id, listing: new mongoose.Types.ObjectId(), reason: 'count', delta: 0, qtyAfter: 1, createdAt: new Date(i), ...(i < 5 ? { take } : {}) });
  await SupplierStockMove.collection.insertMany(Array.from({ length: 500 }, (_, i) => row(i)));
  const e = await SupplierStockMove.collection.aggregate([ofTake(s.account._id, take), { $sort: { createdAt: 1, _id: 1 } }]).explain('executionStats');
  expect(JSON.stringify(e.queryPlanner?.winningPlan ?? e)).toContain('stock_move_take');
  expect((e.executionStats ?? e.stages[0].$cursor.executionStats).totalDocsExamined).toBe(5);
});
