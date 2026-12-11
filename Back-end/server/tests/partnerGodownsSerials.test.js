/**
 * Godowns and serial numbers on the supplier's own stock (Autobacs Partner).
 *
 * What must hold:
 *   godowns — stock from before godowns sits in the main godown; units at each
 *   godown never go below 0; a transfer keeps the total; a godown with stock
 *   cannot close; nothing new goes into a closed one; names are unique; a
 *   retried transfer moves once; the spreadsheet import counts the TOTAL
 *   serials — on only while the product has no stock; then every move names its
 *   serials and in-stock serials at a godown always equal the count there; a
 *   serial is never in stock twice; retries change nothing twice; lookup gives
 *   status, warranty end and history, and only to the owner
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
const { default: SupplierSerial } = await import('../models/SupplierSerial.js');
const { default: SupplierStockMove } = await import('../models/SupplierStockMove.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { qtyAt, shift, byGodown } = await import('../services/supplierPortal/godownStock.js');
const { warrantyUntil, serialKey } = await import('../services/supplierPortal/serials.js');

const P = '/api/v1/partner';
let seq = 0;
async function makeSupplier() {
  seq += 1;
  const email = `g${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), reviewedAt: new Date(),
  });
  const bearer = `Bearer ${signSupplierToken(account)}`;
  const as = (r) => r.set('Authorization', bearer);
  return {
    account,
    get: (path) => as(request(app).get(`${P}${path}`)),
    post: (path, body) => as(request(app).post(`${P}${path}`)).send(body),
    patch: (path, body) => as(request(app).patch(`${P}${path}`)).send(body),
    move: (id, body) => as(request(app).post(`${P}/listings/${id}/stock`)).send(body),
  };
}
const listing = (account, over) => SupplierListing.create({
  supplierAccount: account._id, title: 'Dash cam', costPaise: 300000, gstPct: 18, availability: 'in', warrantyMonths: 12, ...over,
});
async function addGodown(s, name) {
  const res = await s.post('/godowns', { name });
  expect(res.status).toBe(201);
  return res.body.godowns.find((g) => g.name === name).id;
}
const at = (view, godownId, variantId = null) => view.godownStock.find((g) => g.godownId === godownId && g.variantId === variantId)?.qty || 0;

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('godown arithmetic (pure)', () => {
  const g1 = '64b000000000000000000001';
  const g2 = '64b000000000000000000002';
  const l = { qty: 10, godownStock: [{ godown: g1, variantId: null, qty: 3 }] };
  test('the main godown holds the total minus the others', () => {
    expect(qtyAt(l, null, null)).toBe(7);
    expect(qtyAt(l, null, g1)).toBe(3);
    expect(qtyAt(l, null, g2)).toBe(0);
  });
  test('shift adds, removes and drops empty rows; the main godown has no row', () => {
    expect(shift(l.godownStock, null, g1, -3)).toEqual([]);
    expect(shift(l.godownStock, null, g2, 2)).toEqual([...l.godownStock, { godown: g2, variantId: null, qty: 2 }]);
    expect(shift(l.godownStock, null, null, 5)).toEqual(l.godownStock);
    expect(() => shift(l.godownStock, null, g1, -4)).toThrow();
  });
  test('stock from before godowns is all in the main godown', () => {
    expect(byGodown({ qty: 4 })).toEqual([{ godownId: 'main', variantId: null, qty: 4 }]);
  });
  test('warranty end keeps the day, or the month end', () => {
    expect(warrantyUntil(new Date('2026-01-31T10:00:00Z'), 1)).toBe('2026-02-28');
    expect(warrantyUntil(new Date('2026-12-10T10:00:00Z'), 12)).toBe('2027-12-10');
    expect(warrantyUntil(null, 12)).toBeNull();
    expect(serialKey(' ab 12-x ')).toBe('AB12-X');
  });
});

describe('godowns', () => {
  test('add, rename, unique names (any case), main cannot close', async () => {
    const s = await makeSupplier();
    let res = await s.get('/godowns');
    expect(res.body.godowns).toEqual([{ id: 'main', name: 'Main godown', main: true, active: true, units: 0 }]);
    const kochi = await addGodown(s, 'Kochi');
    expect((await s.post('/godowns', { name: 'kochi ' })).status).toBe(409);
    expect((await s.patch('/godowns/main', { name: 'KOCHI' })).status).toBe(409);
    res = await s.patch('/godowns/main', { name: 'Shop' });
    expect(res.body.godowns[0].name).toBe('Shop');
    expect((await s.patch('/godowns/main', { active: false })).status).toBe(400);
    res = await s.patch(`/godowns/${kochi}`, { name: 'Kochi store' });
    expect(res.body.godowns[1].name).toBe('Kochi store');
    expect((await s.patch('/godowns/64b000000000000000000009', { name: 'x' })).status).toBe(404);
  });

  test('at most 10 extra godowns', async () => {
    const s = await makeSupplier();
    for (let i = 0; i < 10; i += 1) await addGodown(s, `G${i}`);
    expect((await s.post('/godowns', { name: 'One more' })).status).toBe(409);
  });

  test('stock moves per godown; out cannot exceed what that godown holds', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await listing(s.account, { qty: 5, trackStock: true }); // counted before godowns
    let res = await s.move(a._id, { type: 'in', qty: 4, godown: kochi });
    expect(res.status).toBe(200);
    expect(res.body.listing.stock.qty).toBe(9);
    expect(at(res.body.listing, 'main')).toBe(5);
    expect(at(res.body.listing, kochi)).toBe(4);
    expect(res.body.move).toMatchObject({ godownId: kochi, toGodownId: null, delta: 4 });

    res = await s.move(a._id, { type: 'out', qty: 5, godown: kochi }); // the total has 9, Kochi only 4
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'NOT_ENOUGH_STOCK', have: 4 });

    res = await s.move(a._id, { type: 'count', qty: 1, godown: kochi });
    expect(res.body.listing.stock.qty).toBe(6);
    expect(at(res.body.listing, kochi)).toBe(1);
    expect(at(res.body.listing, 'main')).toBe(5);

    res = await s.get('/godowns');
    expect(res.body.godowns.map((g) => g.units)).toEqual([5, 1]);
  });

  test('a transfer keeps the total, is not a sale, and a retry moves once', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await listing(s.account, { qty: 10, trackStock: true });
    const body = { type: 'transfer', qty: 3, toGodown: kochi, key: 'transfer-key-1' };
    const first = await s.move(a._id, body);
    expect(first.status).toBe(200);
    const again = await s.move(a._id, body);
    expect(again.body.replayed).toBe(true);
    expect(again.body.listing.stock.qty).toBe(10);
    expect(at(again.body.listing, 'main')).toBe(7);
    expect(at(again.body.listing, kochi)).toBe(3);
    expect(first.body.move).toMatchObject({ reason: 'transfer', delta: 0, qty: 3, godownId: 'main', toGodownId: kochi });
    expect(await SupplierStockMove.countDocuments({ reason: 'transfer' })).toBe(1);

    expect((await s.move(a._id, { type: 'transfer', qty: 1, godown: kochi, toGodown: kochi })).status).toBe(400);
    expect((await s.move(a._id, { type: 'transfer', qty: 4, godown: kochi, toGodown: 'main' })).status).toBe(409);
    expect((await s.move(a._id, { type: 'in', qty: 1, toGodown: kochi })).status).toBe(400);
    expect((await s.move(a._id, { type: 'in', qty: 1, godown: '64b000000000000000000009' })).body.code).toBe('UNKNOWN_GODOWN');

    const report = await s.get('/reports/stock');
    expect(report.body.moved).toMatchObject({ received: 0, sold: 0, found: 0, missing: 0 });
  });

  test('variants are kept apart per godown', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await listing(s.account, { variants: [{ name: '64 GB', qty: 2 }, { name: '128 GB', qty: 0 }], trackStock: true });
    const [v1, v2] = a.variants.map((v) => String(v._id));
    let res = await s.move(a._id, { type: 'transfer', qty: 2, variantId: v1, toGodown: kochi });
    expect(at(res.body.listing, kochi, v1)).toBe(2);
    res = await s.move(a._id, { type: 'out', qty: 1, variantId: v2, godown: kochi });
    expect(res.status).toBe(409);
  });

  test('a godown with stock cannot close; a closed one takes nothing in; reopen works', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await listing(s.account, { qty: 2, trackStock: true });
    await s.move(a._id, { type: 'transfer', qty: 2, toGodown: kochi });
    let res = await s.patch(`/godowns/${kochi}`, { active: false });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('GODOWN_HAS_STOCK');
    await s.move(a._id, { type: 'transfer', qty: 2, godown: kochi, toGodown: 'main' });
    res = await s.patch(`/godowns/${kochi}`, { active: false });
    expect(res.body.godowns[1].active).toBe(false);
    expect((await s.move(a._id, { type: 'in', qty: 1, godown: kochi })).body.code).toBe('GODOWN_CLOSED');
    expect((await s.move(a._id, { type: 'transfer', qty: 1, toGodown: kochi })).body.code).toBe('GODOWN_CLOSED');
    await s.patch(`/godowns/${kochi}`, { active: true });
    expect((await s.move(a._id, { type: 'in', qty: 1, godown: kochi })).status).toBe(200);
  });

  test("another supplier's godown id is unknown", async () => {
    const s = await makeSupplier();
    const other = await makeSupplier();
    const theirs = await addGodown(other, 'Theirs');
    const a = await listing(s.account, { qty: 1, trackStock: true });
    expect((await s.move(a._id, { type: 'in', qty: 1, godown: theirs })).body.code).toBe('UNKNOWN_GODOWN');
    expect((await s.patch(`/godowns/${theirs}`, { name: 'x' })).status).toBe(404);
  });

  test('the spreadsheet stock number is the total across godowns', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await listing(s.account, { sku: 'DC-1', skuKey: 'dc-1', qty: 5, trackStock: true });
    await s.move(a._id, { type: 'transfer', qty: 3, toGodown: kochi });
    const csv = 'sku,title,cost,gst,stock\nDC-1,Dash cam,3000,18,10\n';
    const res = await s.post('/listings/import', { csv, apply: true });
    expect(res.body.rows[0]).toMatchObject({ saved: true });
    const view = (await s.get(`/listings/${a._id}`)).body.listing;
    expect(view.stock.qty).toBe(10);
    expect(at(view, kochi)).toBe(3);
    expect(at(view, 'main')).toBe(7);

    const low = await s.post('/listings/import', { csv: 'sku,title,cost,gst,stock\nDC-1,Dash cam,3000,18,2\n', apply: true });
    expect(low.body.rows[0].saved).toBe(false);
    expect(low.body.rows[0].error).toMatch(/other godowns/);
  });
});

describe('serial numbers', () => {
  async function tracked(s, over) {
    const a = await listing(s.account, over);
    const res = await s.post(`/listings/${a._id}/serial-tracking`, { on: true });
    expect(res.status).toBe(200);
    expect(res.body.listing.serialTracked).toBe(true);
    return a;
  }

  test('turns on only while the product has no stock', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { qty: 2, trackStock: true });
    expect((await s.post(`/listings/${a._id}/serial-tracking`, { on: true })).body.code).toBe('HAS_STOCK');
    const b = await tracked(s);
    await s.move(b._id, { type: 'in', serials: ['S1'] });
    expect((await s.post(`/listings/${b._id}/serial-tracking`, { on: false })).body.code).toBe('HAS_STOCK');
  });

  test('every move names its serials; the count follows them', async () => {
    const s = await makeSupplier();
    const a = await tracked(s);
    expect((await s.move(a._id, { type: 'in', qty: 2 })).body.code).toBe('SERIALS_REQUIRED');
    expect((await s.move(a._id, { type: 'in', qty: 3, serials: ['A1', 'A2'] })).body.code).toBe('SERIAL_COUNT');
    expect((await s.move(a._id, { type: 'in', serials: ['A1', 'a 1'] })).body.code).toBe('DUPLICATE_SERIAL');

    const res = await s.move(a._id, { type: 'in', serials: ['A1', 'A2', 'A3'] });
    expect(res.status).toBe(200);
    expect(res.body.listing.stock.qty).toBe(3);
    expect(res.body.move.serials).toEqual(['A1', 'A2', 'A3']);
    expect(await SupplierSerial.countDocuments({ status: 'in_stock' })).toBe(3);

    // The same serial cannot be received again — not on this product, nor on another.
    const again = await s.move(a._id, { type: 'in', serials: ['a1'] });
    expect(again.status).toBe(409);
    expect(again.body.problems).toEqual([{ serial: 'a1', reason: 'EXISTS' }]);
    const b = await tracked(s, { title: 'Battery' });
    expect((await s.move(b._id, { type: 'in', serials: ['A2'] })).body.code).toBe('SERIAL_PROBLEM');

    // A plain product refuses serials.
    const plain = await listing(s.account, { title: 'Mat' });
    expect((await s.move(plain._id, { type: 'in', serials: ['X'] })).body.code).toBe('SERIALS_NOT_TRACKED');
  });

  test('sell, look up (warranty + history), return; only in-stock serials can leave', async () => {
    const s = await makeSupplier();
    const a = await tracked(s);
    await s.move(a._id, { type: 'in', serials: ['A1', 'A2'] });
    expect((await s.move(a._id, { type: 'out', serials: ['ZZ'] })).body.problems[0].reason).toBe('NOT_IN_STOCK_HERE');
    let res = await s.move(a._id, { type: 'out', reason: 'sold', serials: ['a1'] });
    expect(res.body.listing.stock.qty).toBe(1);
    expect((await s.move(a._id, { type: 'out', serials: ['A1'] })).status).toBe(409); // already sold

    res = await s.get('/serials?q=a 1');
    expect(res.body.serial).toMatchObject({ serial: 'A1', status: 'sold', title: 'Dash cam', godownId: 'main', warrantyMonths: 12 });
    expect(res.body.serial.warrantyUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.serial.history.map((h) => h.reason)).toEqual(['sold', 'received']);

    expect((await s.move(a._id, { type: 'in', reason: 'returned', serials: ['A2'] })).body.problems[0].reason).toBe('EXISTS');
    res = await s.move(a._id, { type: 'in', reason: 'returned', serials: ['A1'] });
    expect(res.body.listing.stock.qty).toBe(2);
    expect((await SupplierSerial.findOne({ serialKey: 'A1' }).lean()).status).toBe('in_stock');

    const other = await makeSupplier();
    expect((await other.get('/serials?q=A1')).body.serial).toBeNull();
    expect((await other.get(`/listings/${a._id}/serials`)).status).toBe(404);
  });

  test('transfer moves the serials; they can then only leave from the new godown', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await tracked(s);
    await s.move(a._id, { type: 'in', serials: ['A1', 'A2'] });
    let res = await s.move(a._id, { type: 'transfer', toGodown: kochi, serials: ['A2'] });
    expect(at(res.body.listing, kochi)).toBe(1);
    expect((await s.move(a._id, { type: 'out', serials: ['A2'] })).status).toBe(409); // not at main
    res = await s.move(a._id, { type: 'out', godown: kochi, serials: ['A2'] });
    expect(res.status).toBe(200);
    expect((await s.get('/serials?q=A2')).body.serial.history.map((h) => [h.reason, h.godownName, h.toGodownName]))
      .toEqual([['sold', 'Kochi', ''], ['transfer', 'Main godown', 'Kochi'], ['received', 'Main godown', '']]);
  });

  test('a count marks the absent ones missing, adds new ones, and finds missing ones again', async () => {
    const s = await makeSupplier();
    const kochi = await addGodown(s, 'Kochi');
    const a = await tracked(s);
    await s.move(a._id, { type: 'in', serials: ['A1', 'A2', 'A3'] });
    await s.move(a._id, { type: 'transfer', toGodown: kochi, serials: ['A3'] });
    // A3 is in stock at Kochi: counting it at main is refused (move it instead).
    expect((await s.move(a._id, { type: 'count', serials: ['A1', 'A3'] })).body.problems[0].reason).toBe('ELSEWHERE');

    let res = await s.move(a._id, { type: 'count', serials: ['A1', 'N9'] });
    expect(res.body.move.delta).toBe(0);
    expect(at(res.body.listing, 'main')).toBe(2);
    expect((await SupplierSerial.findOne({ serialKey: 'A2' }).lean()).status).toBe('missing');
    expect((await SupplierSerial.findOne({ serialKey: 'N9' }).lean()).status).toBe('in_stock');

    res = await s.move(a._id, { type: 'count', serials: ['A1', 'N9', 'A2'] });
    expect(res.body.move.delta).toBe(1);
    expect((await SupplierSerial.findOne({ serialKey: 'A2' }).lean()).status).toBe('in_stock');

    // An empty count is allowed: nothing on the shelf.
    res = await s.move(a._id, { type: 'count', godown: kochi, serials: [] });
    expect(at(res.body.listing, kochi)).toBe(0);
    expect(res.body.listing.stock.qty).toBe(3);

    // Invariant: in-stock serials at each godown == the count there.
    const inStock = await SupplierSerial.countDocuments({ listing: a._id, status: 'in_stock' });
    expect(inStock).toBe(res.body.listing.stock.qty);
  });

  test('a retried receive (same key) records the serials once', async () => {
    const s = await makeSupplier();
    const a = await tracked(s);
    const body = { type: 'in', serials: ['R1', 'R2'], key: 'serial-key-01' };
    await s.move(a._id, body);
    const again = await s.move(a._id, body);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(again.body.listing.stock.qty).toBe(2);
    expect(await SupplierSerial.countDocuments({})).toBe(2);
  });

  test("a product's in-stock serials page by cursor", async () => {
    const s = await makeSupplier();
    const a = await tracked(s);
    await s.move(a._id, { type: 'in', serials: ['P1', 'P2', 'P3'] });
    const one = await s.get(`/listings/${a._id}/serials?limit=2`);
    expect(one.body.items.map((x) => x.serial)).toEqual(['P1', 'P2']);
    const two = await s.get(`/listings/${a._id}/serials?limit=2&cursor=${one.body.nextCursor}`);
    expect(two.body.items.map((x) => x.serial)).toEqual(['P3']);
    expect(two.body.nextCursor).toBeNull();
    expect((await s.get(`/listings/${a._id}/serials?status=lost`)).status).toBe(400);
  });

  test('the serial lookup reads one index entry', async () => {
    const s = await makeSupplier();
    const a = await tracked(s);
    await s.move(a._id, { type: 'in', serials: Array.from({ length: 40 }, (_, i) => `X${i}`) });
    await SupplierSerial.syncIndexes();
    const plan = await SupplierSerial.find({ supplierAccount: s.account._id, serialKey: 'X7' }).explain('executionStats');
    const stats = plan.executionStats || plan[0]?.executionStats;
    expect(JSON.stringify(plan)).toContain('supplier_serial_key');
    expect(stats.totalDocsExamined).toBeLessThanOrEqual(1);
  });
});
