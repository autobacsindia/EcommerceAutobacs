/**
 * Scan-to-check lookup and one-barcode-per-product (Autobacs Partner).
 *
 * What must hold: a scan finds the supplier's own product by exact barcode or
 * SKU (product or variant, case ignored) and says which variant; never a
 * partial match, never another supplier's product, never a withdrawn one; a
 * barcode cannot be used twice by one supplier (create, edit, variants, the
 * same product's variants, the spreadsheet import), but two suppliers may share
 * one and a withdrawn product's code can be reused.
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
const { signSupplierToken } = await import('../middleware/supplierAuth.js');

const P = '/api/v1/partner';
let seq = 0;
async function makeSupplier() {
  seq += 1;
  const email = `b${seq}@example.test`;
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
const create = (s, over) => s.post('/listings', { title: 'Wiper blade', costPaise: 45000, gstPct: 18, availability: 'in', ...over });

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('GET /partner/lookup', () => {
  test('exact barcode or SKU, case and spaces ignored, with the matched variant', async () => {
    const s = await makeSupplier();
    const plain = await create(s, { barcode: '8901234567890', sku: 'OS-H4', openingQty: 3, mrpPaise: 349900 });
    expect(plain.status).toBe(201);
    const wb = await create(s, { title: 'Wiper', variants: [{ name: '16 inch', sku: 'WB-16', barcode: '2000000000011' }, { name: '22 inch', sku: 'WB-22' }] });
    expect(wb.status).toBe(201);

    let r = await s.get('/lookup?code=8901234567890');
    expect(r.status).toBe(200);
    expect(r.body.matches).toHaveLength(1);
    expect(r.body.matches[0].variantId).toBeNull();
    expect(r.body.matches[0].listing).toMatchObject({ title: 'Wiper blade', mrpPaise: 349900, stock: expect.objectContaining({ qty: 3 }) });

    r = await s.get('/lookup?code=os-h4');
    expect(r.body.matches.map((m) => m.listing.id)).toEqual([plain.body.listing.id]);

    r = await s.get(`/lookup?code=${encodeURIComponent(' wb-22 ')}`);
    expect(r.body.matches[0].variantId).toBe(wb.body.listing.variants[1].id);
    r = await s.get('/lookup?code=2000000000011');
    expect(r.body.matches[0].variantId).toBe(wb.body.listing.variants[0].id);
  });

  test('no partial matches, no regex tricks, no other supplier, no withdrawn', async () => {
    const s = await makeSupplier();
    const other = await makeSupplier();
    await create(other, { barcode: '1111222233334' });
    const mine = await create(s, { barcode: '8901234567890' });
    for (const code of ['890123', '.*', '8901234567890.*', '1111222233334']) {
      const r = await s.get(`/lookup?code=${encodeURIComponent(code)}`);
      expect(r.status).toBe(200);
      expect(r.body.matches).toEqual([]);
    }
    await SupplierListing.updateOne({ _id: mine.body.listing.id }, { status: 'withdrawn' });
    expect((await s.get('/lookup?code=8901234567890')).body.matches).toEqual([]);
  });

  test('code is required; signed-out is refused', async () => {
    const s = await makeSupplier();
    expect((await s.get('/lookup')).status).toBe(400);
    expect((await request(app).get(`${P}/lookup?code=1234`)).status).toBe(401);
  });
});

describe('one barcode per product', () => {
  test('create, edit and variants refuse a code already used; other suppliers may share it', async () => {
    const s = await makeSupplier();
    const first = await create(s, { barcode: 'ABC-1234' });
    expect(first.status).toBe(201);
    let r = await create(s, { title: 'Copy', barcode: 'abc-1234' });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('BARCODE_TAKEN');
    expect(r.body.message).toMatch(/Wiper blade/);

    r = await create(s, { title: 'Variant set', variants: [{ name: 'A', barcode: 'ABC-1234' }] });
    expect([r.status, r.body.code]).toEqual([409, 'BARCODE_TAKEN']);
    r = await create(s, { title: 'Variant set', variants: [{ name: 'A', barcode: '5555' }, { name: 'B', barcode: '5555' }] });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/twice/);
    r = await create(s, { title: 'Variant set', barcode: '6666', variants: [{ name: 'A', barcode: '6666' }] });
    expect(r.status).toBe(409);

    const second = await create(s, { title: 'Second', barcode: '7777' });
    r = await s.patch(`/listings/${second.body.listing.id}`, { barcode: 'ABC-1234' });
    expect(r.status).toBe(409);
    // Saving a product with its own unchanged barcode is fine.
    r = await s.patch(`/listings/${first.body.listing.id}`, { barcode: 'ABC-1234', title: 'Renamed' });
    expect(r.status).toBe(200);

    const other = await makeSupplier();
    expect((await create(other, { barcode: 'ABC-1234' })).status).toBe(201);
  });

  test('a withdrawn product\'s barcode can be used again', async () => {
    const s = await makeSupplier();
    const old = await create(s, { barcode: '4004' });
    await SupplierListing.updateOne({ _id: old.body.listing.id }, { status: 'withdrawn' });
    expect((await create(s, { title: 'Again', barcode: '4004' })).status).toBe(201);
  });
});
