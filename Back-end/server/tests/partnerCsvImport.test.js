/**
 * Bulk add / edit from a CSV (services/supplierPortal/csvImport.js).
 *
 * What must hold:
 *   - preview writes NOTHING and lists every row's action (add / update by SKU) and problems
 *   - apply is refused (nothing saved) while any row has a problem
 *   - apply goes through the normal create / update: new rows are drafts, a live product's
 *     cost change opens a price review, Product price / stock never change
 *   - money is read as digits ("1,800.50" → 180050), never floats
 *   - the same file applied twice changes nothing the second time (SKU is the identity;
 *     an equal stock count adds no history row)
 *   - limits: missing sku column, unknown columns, duplicate SKU in the file, too many rows,
 *     withdrawn product, stock on a product with variants; only approved suppliers; owner-scoped
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierStockMove } = await import('../models/SupplierStockMove.js');
const { default: SupplierPriceReview } = await import('../models/SupplierPriceReview.js');
const { default: Product } = await import('../models/Product.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { IMPORT_MAX_ROWS } = await import('../config/supplierPortal.js');

const P = '/api/v1/partner';
const as = (token) => ({
  get: (url) => request(app).get(`${P}${url}`).set('Authorization', `Bearer ${token}`),
  post: (url, body = {}) => request(app).post(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body),
});

beforeAll(async () => {
  await dbHandler.connect();
  await SupplierListing.syncIndexes();
  await SupplierStockMove.syncIndexes();
});
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

let seq = 0;
async function supplier(over = {}) {
  seq += 1;
  const email = `csv${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), ...over,
  });
  return { account, api: as(signSupplierToken(account)) };
}
const HEADER = 'SKU,Title,Brand,Cost,GST,MRP,Stock,Low stock at';
const csv = (...lines) => [HEADER, ...lines].join('\n');

describe('CSV import', () => {
  test('preview: per-row action and problems, nothing written', async () => {
    const { api, account } = await supplier();
    await SupplierListing.create({ supplierAccount: account._id, title: 'Old pads', sku: 'BP-1', skuKey: 'bp-1', costPaise: 100000, gstPct: 18, status: 'draft' });
    const file = csv(
      'BP-1,Brake pads front,Bosch,"1,800.50",28,3499,5,2',
      'WB-24,Wiper 24 in,Bosch,450,18,,,',
      ',No sku,,100,18,,,',
      'X-1,Hi,,100,18,,,', // title too short
      'X-2,Bad cost,,12.345,18,,,',
      'X-3,Bad gst,,100,7,,,',
      'wb-24,Dup sku,,100,18,,,',
    );
    const r = await api.post('/listings/import', { csv: file });
    expect(r.status).toBe(200);
    expect(r.body.applied).toBe(false);
    expect(r.body.summary).toEqual({ rows: 7, create: 1, update: 1, withErrors: 5 });
    const byLine = Object.fromEntries(r.body.rows.map((x) => [x.line, x]));
    expect(byLine[2]).toMatchObject({ sku: 'BP-1', action: 'update', errors: [], stock: 5 });
    expect(byLine[3]).toMatchObject({ sku: 'WB-24', action: 'create', errors: [] });
    expect(byLine[4].errors[0]).toMatch(/SKU is empty/);
    expect(byLine[5].errors[0]).toMatch(/Title/);
    expect(byLine[6].errors[0]).toMatch(/Cost must be rupees/);
    expect(byLine[7].errors[0]).toMatch(/GST/);
    expect(byLine[8].errors[0]).toMatch(/Same SKU as line 3/);
    expect(await SupplierListing.countDocuments()).toBe(1);
    expect((await SupplierListing.findOne({ sku: 'BP-1' }).lean()).title).toBe('Old pads');

    const refused = await api.post('/listings/import', { csv: file, apply: true });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('IMPORT_HAS_ERRORS');
    expect(await SupplierListing.countDocuments()).toBe(1);
  });

  test('apply: adds drafts, updates by SKU, counts stock; running it again changes nothing', async () => {
    const { api, account } = await supplier();
    const old = await SupplierListing.create({ supplierAccount: account._id, title: 'Old pads', sku: 'BP-1', skuKey: 'bp-1', costPaise: 100000, gstPct: 18, status: 'draft', trackStock: true, qty: 9 });
    const file = csv('BP-1,Brake pads front,Bosch,"1,800.50",28,3499,5,2', 'WB-24,Wiper 24 in,Bosch,450,18,,3,');
    const r = await api.post('/listings/import', { csv: file, apply: true });
    expect(r.status).toBe(200);
    expect(r.body.summary).toMatchObject({ rows: 2, create: 1, update: 1, saved: 2, failed: 0 });
    const pads = await SupplierListing.findById(old._id).lean();
    expect(pads).toMatchObject({ title: 'Brake pads front', brand: 'Bosch', costPaise: 180050, gstPct: 28, mrpPaise: 349900, lowStockAt: 2, qty: 5, status: 'draft' });
    const wiper = await SupplierListing.findOne({ supplierAccount: account._id, sku: 'WB-24' }).lean();
    expect(wiper).toMatchObject({ title: 'Wiper 24 in', costPaise: 45000, gstPct: 18, status: 'draft', qty: 3, trackStock: true });
    const movesAfterFirst = await SupplierStockMove.countDocuments();
    expect(movesAfterFirst).toBe(2); // count on BP-1, opening on WB-24

    const again = await api.post('/listings/import', { csv: file, apply: true });
    expect(again.body.summary).toMatchObject({ create: 0, update: 2, saved: 2 });
    expect(await SupplierListing.countDocuments()).toBe(2);
    expect(await SupplierStockMove.countDocuments()).toBe(movesAfterFirst);
    expect((await SupplierListing.findById(old._id).lean()).rev).toBe(pads.rev);
  });

  test('a live product: cost change goes to price review; the website product is untouched', async () => {
    const { api, account } = await supplier();
    const product = await Product.create({ name: 'Pads', slug: `pads-${seq}`, price: 3000, stock: 'in', description: 'Pads', sku: `P-${seq}` });
    await SupplierListing.create({
      supplierAccount: account._id, title: 'Pads', sku: 'BP-9', skuKey: 'bp-9', costPaise: 150000, gstPct: 18, status: 'live', productId: product._id, liveAt: new Date(),
    });
    const r = await api.post('/listings/import', { csv: 'sku,cost\nBP-9,1600', apply: true });
    expect(r.status).toBe(200);
    expect(r.body.rows[0]).toMatchObject({ saved: true, action: 'update' });
    expect(await SupplierPriceReview.countDocuments({ status: 'pending' })).toBe(1);
    const after = await Product.findById(product._id).lean();
    expect(after).toMatchObject({ price: 3000, stock: 'in' });
  });

  test('refusals: file shape, withdrawn product, stock on variants, other supplier, not approved', async () => {
    const { api, account } = await supplier();
    expect((await api.post('/listings/import', { csv: 'title,cost\nA thing,100' })).body.code).toBe('BAD_CSV'); // no sku column
    expect((await api.post('/listings/import', { csv: 'sku,colour\nA,red' })).body.code).toBe('BAD_CSV');
    expect((await api.post('/listings/import', { csv: 'sku,title' })).body.code).toBe('BAD_CSV');
    expect((await api.post('/listings/import', { csv: '' })).status).toBe(400);
    expect((await api.post('/listings/import', { csv: 'sku,title', extra: 1 })).body.code).toBe('UNKNOWN_FIELDS');
    const many = ['sku,title,cost,gst', ...Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `S${i},Thing ${i},100,18`)].join('\n');
    expect((await api.post('/listings/import', { csv: many })).body.code).toBe('TOO_LARGE');

    await SupplierListing.create({ supplierAccount: account._id, title: 'Gone', sku: 'G-1', skuKey: 'g-1', costPaise: 100, gstPct: 18, status: 'withdrawn' });
    await SupplierListing.create({ supplierAccount: account._id, title: 'Wipers', sku: 'V-1', skuKey: 'v-1', costPaise: 100, gstPct: 18, status: 'draft', variants: [{ name: '16"', qty: 1 }] });
    const r = await api.post('/listings/import', { csv: 'sku,stock\nG-1,1\nV-1,4' });
    expect(r.body.rows[0].errors[0]).toMatch(/withdrawn/);
    expect(r.body.rows[1].errors[0]).toMatch(/variants/);

    // Another supplier's SKU is just a new product for this one (owner-scoped).
    const other = await supplier();
    const o = await other.api.post('/listings/import', { csv: 'sku,title,cost,gst\nV-1,Their wiper,100,18' });
    expect(o.body.rows[0]).toMatchObject({ action: 'create', errors: [] });

    const suspended = await supplier({ status: 'suspended' });
    expect((await suspended.api.post('/listings/import', { csv: 'sku,title,cost,gst\nA-1,A thing,100,18' })).status).toBe(403);
  });
});
