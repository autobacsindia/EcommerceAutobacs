/**
 * Procurement's read-only view of supplier stock (services/procurementPartners/stock.js)
 * and the inventory block on the listing review screen.
 *
 * What must hold:
 *   - procurement / admin only (signed out 401, other team 403)
 *   - GET /stock lists TRACKED, non-withdrawn listings across suppliers, newest change first,
 *     with company names; ?account= narrows to one supplier; ?stock=low|out|ok filters by level
 *   - keyset paging: no row twice, none skipped; a bad cursor is 400
 *   - GET /listings/:id shows the supplier's inventory (codes, fitment, variants WITH cost),
 *     stock level and the last moves; /listings/:id/stock-moves pages the full history
 *   - reading never changes the storefront Product (stock, price untouched)
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierStockMove } = await import('../models/SupplierStockMove.js');
const { PAGE_SIZE } = await import('../services/procurementPartners/shared.js');

const BASE = '/api/v1';
const P = '/procurement/partners';
const PW = 'SecurePass123!';
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  return { get: (url) => agent.get(`${BASE}${P}${url}`) };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return signIn(email);
};
const team = (t) => ({ team: t, isHead: false, active: true });
const account = async (companyName) => {
  n += 1;
  return SupplierAccount.create({
    email: `s${n}@sup.test`, emailKey: `s${n}@sup.test`, passwordHash: 'x', companyName, contactName: 'Ravi', phone: '9876543210', status: 'approved',
  });
};
const listing = (acc, over = {}) => SupplierListing.create({
  supplierAccount: acc._id, title: 'Brake pad', costPaise: 50000, gstPct: 18, status: 'live', trackStock: true, qty: 10, ...over,
});

describe('procurement sees supplier stock (read-only)', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let proc;
  beforeEach(async () => { proc = await makeUser('Priya', 'staff', team('procurement')); });

  test('only procurement / admin can read it', async () => {
    expect((await request(app).get(`${BASE}${P}/stock`)).status).toBe(401);
    const acc = await makeUser('Acc', 'staff', team('accounts'));
    expect((await acc.get('/stock')).status).toBe(403);
    const admin = await makeUser('Boss', 'admin');
    expect((await admin.get('/stock')).status).toBe(200);
  });

  test('lists tracked, non-withdrawn products across suppliers with names; filters by supplier and level', async () => {
    const a = await account('Sharma Auto');
    const b = await account('Kochi Parts');
    const ok = await listing(a, { title: 'OK part', qty: 10, lowStockAt: 3 });
    const low = await listing(a, { title: 'Low part', qty: 2, lowStockAt: 3 });
    const out = await listing(b, { title: 'Out part', qty: 0 });
    const variants = await listing(b, { title: 'Wiper', qty: 0, lowStockAt: 5, variants: [{ name: '16"', qty: 2 }, { name: '18"', qty: 1 }] });
    await listing(a, { title: 'Untracked', trackStock: false, qty: 0 });
    await listing(b, { title: 'Gone', status: 'withdrawn', qty: 0 });

    const all = await proc.get('/stock');
    expect(all.status).toBe(200);
    expect(all.body.items.map((r) => r.title).sort()).toEqual(['Low part', 'OK part', 'Out part', 'Wiper']);
    const wiper = all.body.items.find((r) => r.id === String(variants._id));
    expect(wiper).toMatchObject({ companyName: 'Kochi Parts', stock: { tracked: true, qty: 3, lowAt: 5, state: 'low' } });
    expect(wiper.variants).toEqual([{ name: '16"', sku: '', qty: 2 }, { name: '18"', sku: '', qty: 1 }]);

    const ids = async (q) => (await proc.get(`/stock?${q}`)).body.items.map((r) => r.id).sort();
    expect(await ids(`account=${a._id}`)).toEqual([String(ok._id), String(low._id)].sort());
    expect(await ids('stock=low')).toEqual([String(low._id), String(variants._id)].sort());
    expect(await ids('stock=out')).toEqual([String(out._id)]);
    expect(await ids('stock=ok')).toEqual([String(ok._id)]);
    expect(await ids('stock=nonsense')).toHaveLength(4); // unknown filter = all
    expect((await proc.get('/stock?account=nope')).status).toBe(404); // shared requireId: a bad id is "not found"
  });

  test('keyset pages: every row once, newest change first; bad cursor 400', async () => {
    const a = await account('Sharma Auto');
    const total = PAGE_SIZE + 5;
    const base = Date.now();
    const docs = [];
    for (let i = 0; i < total; i += 1) docs.push({ supplierAccount: a._id, title: `Part ${i}`, costPaise: 100, gstPct: 18, status: 'live', trackStock: true, qty: i });
    const made = await SupplierListing.insertMany(docs);
    // Two share one updatedAt so the _id tie-break is exercised.
    await Promise.all(made.map((d, i) => SupplierListing.collection.updateOne({ _id: d._id }, { $set: { updatedAt: new Date(base - Math.min(i, total - 2) * 1000) } })));

    const first = await proc.get('/stock');
    expect(first.body.items).toHaveLength(PAGE_SIZE);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await proc.get(`/stock?after=${first.body.nextCursor}`);
    expect(second.body.items).toHaveLength(5);
    expect(second.body.nextCursor).toBeNull();
    const seen = [...first.body.items, ...second.body.items].map((r) => r.id);
    expect(new Set(seen).size).toBe(total);
    const times = [...first.body.items, ...second.body.items].map((r) => r.updatedAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect((await proc.get('/stock?after=garbage')).status).toBe(400);
  });

  test('listing review shows the inventory, stock and recent moves; history pages; storefront untouched', async () => {
    const { default: Product } = await import('../models/Product.js');
    const product = await Product.collection.insertOne({ name: 'Brake pad', slug: 'brake-pad', price: 999, stock: 'in', isActive: true });
    const a = await account('Sharma Auto');
    const l = await listing(a, {
      productId: product.insertedId, sku: 'BP-1', barcode: '8901', hsnCode: '8708', mrpPaise: 150000, warrantyMonths: 6, weightGrams: 900,
      fitment: [{ make: 'Maruti', model: 'Swift', yearFrom: 2018 }], qty: 0, lowStockAt: 2,
      variants: [{ name: 'Front', sku: 'BP-1F', costPaise: 52000, qty: 4 }, { name: 'Rear', qty: 0 }],
    });
    const at = Date.now();
    await SupplierStockMove.collection.insertMany(Array.from({ length: PAGE_SIZE + 3 }, (_, i) => ({
      supplierAccount: a._id, listing: l._id, title: 'Brake pad', reason: 'received', delta: 1, qtyAfter: i + 1, createdAt: new Date(at - i * 1000),
    })));

    const res = await proc.get(`/listings/${l._id}`);
    expect(res.status).toBe(200);
    const { inventory, stock, recentMoves } = res.body.listing;
    expect(inventory).toMatchObject({ sku: 'BP-1', barcode: '8901', hsnCode: '8708', mrpPaise: 150000, warrantyMonths: 6, weightGrams: 900 });
    expect(inventory.fitment).toEqual([{ make: 'Maruti', model: 'Swift', yearFrom: 2018, yearTo: null }]);
    expect(inventory.variants.map((v) => [v.name, v.costPaise, v.qty])).toEqual([['Front', 52000, 4], ['Rear', null, 0]]);
    expect(stock).toEqual({ tracked: true, qty: 4, lowAt: 2, state: 'ok' });
    expect(recentMoves).toHaveLength(10);
    expect(recentMoves[0].qtyAfter).toBe(1); // newest first

    const p1 = await proc.get(`/listings/${l._id}/stock-moves`);
    expect(p1.body.items).toHaveLength(PAGE_SIZE);
    const p2 = await proc.get(`/listings/${l._id}/stock-moves?after=${p1.body.nextCursor}`);
    expect(p2.body.items).toHaveLength(3);
    expect(p2.body.nextCursor).toBeNull();
    expect((await proc.get('/listings/aaaaaaaaaaaaaaaaaaaaaaaa/stock-moves')).status).toBe(404);

    const after = await Product.collection.findOne({ _id: product.insertedId });
    expect(after).toMatchObject({ price: 999, stock: 'in' });
  });

  test('an untracked listing shows no moves and an untracked stock level', async () => {
    const a = await account('Sharma Auto');
    const l = await listing(a, { trackStock: false, qty: 0 });
    const res = await proc.get(`/listings/${l._id}`);
    expect(res.body.listing.stock.state).toBe('untracked');
    expect(res.body.listing.recentMoves).toEqual([]);
  });
});
