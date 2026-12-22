/**
 * One QR per unit of a serial-tracked product (Autobacs Partner, 2026-12-22).
 *
 * What must hold:
 *   - receiving with makeCodes gives each unit its own code in the same
 *     transaction as the count; a retry (or a double tap) returns the SAME codes
 *     and adds the stock once; it needs a key
 *   - a unit label is made only from the supplier's OWN units: by receive, by
 *     product (in stock only) or picked; the link carries no more access than that
 *   - scanning a code finds the exact unit, whatever its symbols, and nobody else's
 *   - a buyer-only account cannot reach any of it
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
const { newUnitCodes, serialKey } = await import('../services/supplierPortal/serials.js');
const { normalizeRequest, qrRuns } = await import('../services/supplierPortal/labels.js');

const P = '/api/v1/partner';
let seq = 0;
async function makeSupplier(over = {}) {
  seq += 1;
  const email = `u${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), reviewedAt: new Date(), ...over,
  });
  const as = (r) => r.set('Authorization', `Bearer ${signSupplierToken(account)}`);
  return {
    account,
    get: (path) => as(request(app).get(`${P}${path}`)),
    post: (path, body) => as(request(app).post(`${P}${path}`)).send(body),
    move: (id, body) => as(request(app).post(`${P}/listings/${id}/stock`)).send(body),
  };
}
const listing = (s, over) => SupplierListing.create({
  supplierAccount: s.account._id, title: 'Dash cam', costPaise: 300000, gstPct: 18, availability: 'in', serialTracked: true, ...over,
});
const receive = (s, id, qty, key = `receive-key-${qty}`) => s.move(id, { type: 'in', qty, makeCodes: true, key });
const open = (path) => request(app).get(`/api/v1${path}`).buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});
const pageCount = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('pure parts', () => {
  test('unit codes are distinct, readable and valid serials', () => {
    const codes = newUnitCodes(500);
    expect(new Set(codes.map((c) => c.key)).size).toBe(500);
    codes.forEach((c) => expect(c.serial).toMatch(/^U-[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}$/));
    expect(codes[0].key).toBe(serialKey(codes[0].serial));
  });
  test('QR runs cover exactly the dark modules, one row each', () => {
    const { size, runs } = qrRuns('U-7K3M9-QX2AB');
    expect(size).toBeGreaterThanOrEqual(21);
    expect(runs[0]).toEqual([0, 0, 7]); // top edge of the finder pattern
    runs.forEach(([x, y, n]) => { expect(x + n).toBeLessThanOrEqual(size); expect(y).toBeLessThan(size); });
  });
  const id = '64b000000000000000000001';
  test.each([
    [{ units: {} }], [{ units: { moveId: id, listingId: id } }], [{ units: { ids: [] } }], [{ units: { ids: ['x'] } }],
    [{ units: { moveId: { $ne: null } } }], [{ units: [] }], [{ units: { moveId: id }, items: [{ listingId: id }] }],
  ])('%j is refused', (input) => {
    expect(() => normalizeRequest(input)).toThrow(expect.objectContaining({ status: 400, code: 'BAD_ITEM' }));
  });
  test('at most 100 picked units; an unknown code kind is refused; old requests stay barcodes', () => {
    const ids = Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(24, '0'));
    expect(() => normalizeRequest({ units: { ids } })).toThrow(expect.objectContaining({ code: 'TOO_MANY_ITEMS' }));
    expect(() => normalizeRequest({ code: 'aztec', items: [{ listingId: id }] })).toThrow(expect.objectContaining({ code: 'BAD_FORMAT' }));
    expect(normalizeRequest({ items: [{ listingId: id }] }).code).toBe('bar');
  });
});

describe('receive with new unit codes', () => {
  test('N units, N codes, count and serials agree', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    const res = await receive(s, l._id, 5);
    expect(res.status).toBe(200);
    expect(res.body.move).toMatchObject({ reason: 'received', delta: 5, qty: 5 });
    expect(res.body.move.serials).toHaveLength(5);
    expect(res.body.listing.stock.qty).toBe(5);
    expect(await SupplierSerial.countDocuments({ listing: l._id, status: 'in_stock' })).toBe(5);
  });

  test('a retry returns the same codes and adds nothing', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    const first = await receive(s, l._id, 3, 'same-key-123');
    const again = await receive(s, l._id, 3, 'same-key-123');
    expect(again.body.replayed).toBe(true);
    expect(again.body.move.serials).toEqual(first.body.move.serials);
    expect(await SupplierSerial.countDocuments({ listing: l._id })).toBe(3);
  });

  test('two at the same moment with one key (double tap) receive once', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    const [a, b] = await Promise.all([receive(s, l._id, 4, 'double-tap-1'), receive(s, l._id, 4, 'double-tap-1')]);
    // The loser either replays or is told to try again; it never adds a second set.
    expect([a.status, b.status]).toContain(200);
    expect(await SupplierSerial.countDocuments({ listing: l._id })).toBe(4);
    expect(await SupplierStockMove.countDocuments({ listing: l._id })).toBe(1);
    const retry = await receive(s, l._id, 4, 'double-tap-1');
    expect(retry.body).toMatchObject({ replayed: true });
  });

  test.each([
    ['no key', { type: 'in', qty: 2, makeCodes: true }, 'INVALID_FIELD'],
    ['not a receive', { type: 'out', qty: 2, makeCodes: true, key: 'abcdefgh1' }, 'INVALID_FIELD'],
    ['a return', { type: 'in', reason: 'returned', qty: 2, makeCodes: true, key: 'abcdefgh1' }, 'INVALID_FIELD'],
    ['codes and serials', { type: 'in', serials: ['A1'], makeCodes: true, key: 'abcdefgh1' }, 'INVALID_FIELD'],
    ['over the limit', { type: 'in', qty: 501, makeCodes: true, key: 'abcdefgh1' }, 'INVALID_FIELD'],
  ])('%s is refused', async (_n, body, code) => {
    const s = await makeSupplier();
    const l = await listing(s);
    const res = await s.move(l._id, body);
    expect([res.status, res.body.code]).toEqual([400, code]);
    expect(await SupplierSerial.countDocuments({})).toBe(0);
  });

  test('a product that does not track serials is told so', async () => {
    const s = await makeSupplier();
    const l = await listing(s, { serialTracked: false });
    expect((await receive(s, l._id, 2)).body.code).toBe('SERIALS_NOT_TRACKED');
  });
});

describe('unit QR labels', () => {
  test('print one receive: a label per unit, on A4 and on a roll', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    const { move } = (await receive(s, l._id, 30)).body;
    let res = await s.post('/labels', { format: 'a4-24', units: { moveId: move.id } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ labels: 30, pages: 2 });
    const pdf = await open(res.body.path);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    expect(pageCount(pdf.body)).toBe(2);
    res = await s.post('/labels', { format: 'roll-50x25', units: { moveId: move.id } });
    expect(res.body).toMatchObject({ labels: 30, pages: 30 });
  });

  test('by product prints what is in stock; picked units print exactly those', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    const { move } = (await receive(s, l._id, 4)).body;
    await s.move(l._id, { type: 'out', serials: [move.serials[0]], key: 'sell-one-1' });
    expect((await s.post('/labels', { units: { listingId: String(l._id) } })).body.labels).toBe(3);
    const one = await SupplierSerial.findOne({ serialKey: move.serials[0] });
    const res = await s.post('/labels', { units: { ids: [String(one._id)] } });
    expect(res.body.labels).toBe(1);
    expect((await open(res.body.path)).status).toBe(200);
  });

  test('100 picked units still make a link the file route accepts', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    await receive(s, l._id, 100);
    const ids = (await SupplierSerial.find({ listing: l._id })).map((u) => String(u._id));
    const res = await s.post('/labels', { format: 'a4-65', units: { ids } });
    expect(res.body.labels).toBe(100);
    expect((await open(res.body.path)).status).toBe(200);
  });

  test("another supplier's receive, product or unit prints nothing", async () => {
    const mine = await makeSupplier();
    const other = await makeSupplier();
    const l = await listing(other);
    const { move } = (await receive(other, l._id, 2)).body;
    const unit = await SupplierSerial.findOne({ listing: l._id });
    for (const units of [{ moveId: move.id }, { listingId: String(l._id) }, { ids: [String(unit._id)] }]) {
      const res = await mine.post('/labels', { units });
      expect([res.status, res.body.code]).toEqual([400, 'NO_ITEMS']);
    }
  });

  test('a product QR: allowed where the same code is too long as bars', async () => {
    const s = await makeSupplier();
    const l = await listing(s, { serialTracked: false, sku: 'VERY-LONG-SKU-FOR-A-SMALL-LABEL-2026/12' });
    const items = [{ listingId: String(l._id), copies: 2 }];
    expect((await s.post('/labels', { format: 'a4-65', items })).body.code).toBe('LABELS_NOT_READY');
    const res = await s.post('/labels', { format: 'a4-65', code: 'qr', items });
    expect(res.body.labels).toBe(2);
    expect((await open(res.body.path)).status).toBe(200);
  });
});

describe('scanning a unit', () => {
  test('finds the exact unit, with symbols a barcode cannot hold', async () => {
    const s = await makeSupplier();
    const l = await listing(s);
    await s.move(l._id, { type: 'in', serials: ['SN#12:3/A'], key: 'odd-serial-1' });
    const res = await s.get(`/lookup?code=${encodeURIComponent('sn#12:3/a')}`);
    expect(res.status).toBe(200);
    expect(res.body.matches).toEqual([]);
    expect(res.body.unit).toMatchObject({ serial: 'SN#12:3/A', status: 'in_stock', listingId: String(l._id), godownId: 'main' });
  });

  test('a product code still finds the product, with unit null; spaces in a SKU do not matter', async () => {
    const s = await makeSupplier();
    const l = await listing(s, { serialTracked: false, sku: 'WB 18_HY/2' });
    const res = await s.get(`/lookup?code=${encodeURIComponent('wb18_hy/2')}`);
    expect(res.body.matches.map((m) => m.listing.id)).toEqual([String(l._id)]);
    expect(res.body.unit).toBeNull();
  });

  test("another supplier's unit is not found", async () => {
    const mine = await makeSupplier();
    const other = await makeSupplier();
    const l = await listing(other);
    const { move } = (await receive(other, l._id, 1)).body;
    expect((await mine.get(`/lookup?code=${move.serials[0]}`)).body.unit).toBeNull();
  });

  test('a buyer-only account is refused by the server', async () => {
    const s = await makeSupplier({ roles: { warehouse: false, buyer: true } });
    expect((await s.get('/lookup?code=U-1')).status).toBe(403);
    expect((await s.post('/labels', { units: { listingId: '64b000000000000000000001' } })).status).toBe(403);
  });
});
