/**
 * The supplier's stock report (GET /partner/reports/stock, services/supplierPortal/reports.js).
 *
 * What must hold:
 *   - signed-in suppliers only (401), and only their own rows and moves
 *   - "what you have now": counted, not-withdrawn products; one row per variant;
 *     value = qty × cost (a variant without its own cost uses the product's)
 *   - "what moved": per-reason totals inside the range only, top sellers
 *   - dates are India days; bad / reversed / too-long / future ranges are 400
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
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierStockMove } = await import('../models/SupplierStockMove.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { parseRange, istToday, onHandRows } = await import('../services/supplierPortal/reports.js');

const P = '/api/v1/partner';
let seq = 0;
async function makeSupplier() {
  seq += 1;
  const email = `r${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), reviewedAt: new Date(),
  });
  const bearer = `Bearer ${signSupplierToken(account)}`;
  return {
    account,
    report: (q = '') => request(app).get(`${P}/reports/stock${q}`).set('Authorization', bearer),
    move: (id, body) => request(app).post(`${P}/listings/${id}/stock`).set('Authorization', bearer).send(body),
  };
}
const listing = (account, over) => SupplierListing.create({
  supplierAccount: account._id, title: 'Brake pads', costPaise: 100000, gstPct: 18, availability: 'in', ...over,
});

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('date range (India days)', () => {
  const now = new Date('2026-12-09T20:00:00Z'); // 10 Dec 01:30 in India

  test('defaults to this month so far, in India time', () => {
    expect(istToday(now)).toBe('2026-12-10');
    const r = parseRange({}, now);
    expect(r.fromDay).toBe('2026-12-01');
    expect(r.toDay).toBe('2026-12-10');
    expect(r.start.toISOString()).toBe('2026-11-30T18:30:00.000Z'); // 1 Dec 00:00 IST
    expect(r.end.toISOString()).toBe('2026-12-10T18:30:00.000Z'); // 11 Dec 00:00 IST, exclusive
  });

  test.each([
    [{ from: '2026-02-30' }, 'from'],
    [{ from: 'yesterday' }, 'from'],
    [{ to: '2026-13-01' }, 'to'],
    [{ from: '2026-12-05', to: '2026-12-01' }, 'from'],
    [{ from: '2025-01-01', to: '2026-12-01' }, 'from'],
    [{ from: '2026-12-11', to: '2026-12-20' }, 'from'],
  ])('rejects %j', (q, field) => {
    expect(() => parseRange(q, now)).toThrow(expect.objectContaining({ status: 400, extra: { field } }));
  });
});

test('a variant without its own cost is valued at the product cost', () => {
  const rows = onHandRows([{ _id: 'a', title: 'Mat', sku: 'MAT', costPaise: 500, lowStockAt: 3, variants: [
    { name: 'Black', sku: 'MAT-B', qty: 2, costPaise: 700 },
    { name: 'Beige', sku: '', qty: 0 },
  ] }]);
  expect(rows).toEqual([
    expect.objectContaining({ variant: 'Black', sku: 'MAT-B', qty: 2, costPaise: 700, valuePaise: 1400, state: 'low' }),
    expect.objectContaining({ variant: 'Beige', sku: 'MAT', qty: 0, costPaise: 500, valuePaise: 0, state: 'low' }),
  ]);
});

describe('GET /partner/reports/stock', () => {
  test('needs a signed-in supplier', async () => {
    const res = await request(app).get(`${P}/reports/stock`);
    expect(res.status).toBe(401);
  });

  test('what you have now: own counted products only, valued at cost', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const pads = await listing(me.account, { title: 'Brake pads', sku: 'BP-1', lowStockAt: 5 });
    await listing(me.account, { title: 'Never counted' });
    const gone = await listing(me.account, { title: 'Withdrawn one' });
    const theirs = await listing(other.account, { title: 'Not mine' });
    expect((await me.move(pads._id, { type: 'in', qty: 4, key: 'k-pads-0001' })).status).toBe(200);
    expect((await me.move(gone._id, { type: 'in', qty: 9, key: 'k-gone-0001' })).status).toBe(200);
    await SupplierListing.updateOne({ _id: gone._id }, { status: 'withdrawn' });
    expect((await other.move(theirs._id, { type: 'in', qty: 50, key: 'k-them-0001' })).status).toBe(200);

    const res = await me.report();
    expect(res.status).toBe(200);
    expect(res.body.onHand).toEqual(expect.objectContaining({ products: 1, units: 4, valuePaise: 400000, low: 1, out: 0, more: false }));
    expect(res.body.onHand.rows).toEqual([expect.objectContaining({ title: 'Brake pads', sku: 'BP-1', qty: 4, valuePaise: 400000, state: 'low' })]);
  });

  test('what moved: totals per reason and top sellers, inside the range only', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const pads = await listing(me.account, { title: 'Brake pads' });
    const mats = await listing(me.account, { title: 'Floor mats' });
    const theirs = await listing(other.account, { title: 'Not mine' });
    await me.move(pads._id, { type: 'in', qty: 10, key: 'k-a-000001' });
    await me.move(pads._id, { type: 'out', qty: 3, key: 'k-a-000002' });
    await me.move(pads._id, { type: 'out', qty: 1, reason: 'damaged', key: 'k-a-000003' });
    await me.move(pads._id, { type: 'count', qty: 4, key: 'k-a-000004' }); // 6 → 4: 2 missing
    await me.move(mats._id, { type: 'in', qty: 2, key: 'k-b-000001' });
    await me.move(mats._id, { type: 'out', qty: 2, key: 'k-b-000002' });
    await me.move(mats._id, { type: 'count', qty: 1, key: 'k-b-000003' }); // 0 → 1: 1 found
    await other.move(theirs._id, { type: 'in', qty: 99, key: 'k-c-000001' });
    await other.move(theirs._id, { type: 'out', qty: 50, key: 'k-c-000002' });
    // A sale from last year must not count (raw insert: timestamps would overwrite createdAt).
    await SupplierStockMove.collection.insertOne({
      supplierAccount: me.account._id, listing: pads._id, variantId: null, title: 'Brake pads', variantName: '',
      reason: 'sold', delta: -40, qtyAfter: 0, note: '', createdAt: new Date('2025-06-01T06:00:00Z'),
    });

    const res = await me.report();
    expect(res.status).toBe(200);
    expect(res.body.moved).toEqual({ received: 12, sold: 5, returned: 0, damaged: 1, found: 1, missing: 2 });
    expect(res.body.topSold).toEqual([
      expect.objectContaining({ title: 'Brake pads', qty: 3 }),
      expect.objectContaining({ title: 'Floor mats', qty: 2 }),
    ]);
  });

  test('a bad range is a 400 with the field', async () => {
    const me = await makeSupplier();
    const res = await me.report('?from=2026-12-05&to=2026-12-01');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_FIELD');
  });
});

describe('cost (measured with explain)', () => {
  // The report must read only this supplier's moves in the range, through the
  // stock_move_owner index — never a collection scan across every supplier.
  test('what-moved reads one supplier\'s in-range moves through the index', async () => {
    await SupplierStockMove.syncIndexes();
    await SupplierListing.syncIndexes();
    const me = await makeSupplier();
    const other = await makeSupplier();
    const pads = await listing(me.account, { title: 'Brake pads' });
    const old = new Date('2025-01-01T00:00:00Z');
    const now = new Date();
    const doc = (account, l, createdAt, i) => ({ supplierAccount: account._id, listing: l._id, variantId: null, title: 'x', variantName: '', reason: 'sold', delta: -1, qtyAfter: 0, note: '', key: `seed-${String(account._id).slice(-6)}-${i}`, createdAt });
    await SupplierStockMove.collection.insertMany([
      ...Array.from({ length: 40 }, (_, i) => doc(me.account, pads, now, i)),
      ...Array.from({ length: 200 }, (_, i) => doc(me.account, pads, old, 1000 + i)),
      ...Array.from({ length: 400 }, (_, i) => doc(other.account, pads, now, 2000 + i)),
    ]);
    const { parseRange: range } = await import('../services/supplierPortal/reports.js');
    const r = range({});
    const plan = await SupplierStockMove.aggregate([
      { $match: { supplierAccount: me.account._id, createdAt: { $gte: r.start, $lt: r.end } } },
      { $group: { _id: '$reason', n: { $sum: 1 } } },
    ]).explain('executionStats');
    const text = JSON.stringify(plan);
    expect(text).toContain('stock_move_owner');
    expect(text).not.toContain('COLLSCAN');
    const examined = [...text.matchAll(/"totalDocsExamined":(\d+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...examined)).toBeLessThanOrEqual(40);
  });

  test('what-you-have reads only this supplier\'s products', async () => {
    await SupplierListing.syncIndexes();
    const me = await makeSupplier();
    const other = await makeSupplier();
    await SupplierListing.insertMany(Array.from({ length: 30 }, (_, i) => ({ supplierAccount: other.account._id, title: `t${i}`, costPaise: 100, gstPct: 18, availability: 'in', trackStock: true, qty: 1 })));
    await SupplierListing.insertMany(Array.from({ length: 5 }, (_, i) => ({ supplierAccount: me.account._id, title: `m${i}`, costPaise: 100, gstPct: 18, availability: 'in', trackStock: true, qty: 1 })));
    const { default: repo } = await import('../repositories/supplierListingRepository.js');
    const plan = await repo.model.find({ supplierAccount: me.account._id, trackStock: true, status: { $in: ['draft', 'submitted', 'changes_requested', 'live', 'rejected'] } })
      .sort({ _id: 1 }).limit(2001).explain('executionStats');
    const stats = plan.executionStats ?? plan[0]?.executionStats;
    expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
    expect(stats.totalDocsExamined).toBeLessThanOrEqual(5);
  });
});
