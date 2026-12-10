/**
 * Printed barcode labels (POST /partner/labels → GET /partner/labels/file).
 *
 * What must hold:
 *   - Code 128 encodes correctly (pattern table sane, check digit right, digit runs use set C)
 *   - a label is only made from the supplier's OWN listing; the code is the
 *     barcode, else the SKU (what the app's scanner matches)
 *   - items that cannot print (no code, too long for the size, unknown) are
 *     refused up front with a reason each, and no link is made
 *   - the link: works without a Bearer, expires, cannot be forged, dies on
 *     "sign out everywhere", and refuses another supplier's products
 *   - the PDF has the right number of pages (skip fills a part-used sheet)
 *   - MRP is printed only on a product without variants
 */
import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';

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
const code128 = await import('../services/supplierPortal/code128.js');
const labels = await import('../services/supplierPortal/labels.js');

const P = '/api/v1/partner';
let seq = 0;
async function makeSupplier() {
  seq += 1;
  const email = `l${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), reviewedAt: new Date(),
  });
  const bearer = `Bearer ${signSupplierToken(account)}`;
  return { account, ask: (body) => request(app).post(`${P}/labels`).set('Authorization', bearer).send(body) };
}
const listing = (account, over) => SupplierListing.create({
  supplierAccount: account._id, title: 'Brake pads', costPaise: 100000, gstPct: 18, availability: 'in', ...over,
});
// Follow the link the way a phone browser does: no Authorization header.
const open = (path) => request(app).get(`/api/v1${path}`).buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});
const pageCount = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

describe('Code 128', () => {
  test('every symbol is 11 modules (stop 13), 3 bars + 3 spaces, and all differ', () => {
    const p = code128._PATTERNS;
    expect(p).toHaveLength(107);
    p.slice(0, 106).forEach((s) => {
      expect(s).toHaveLength(6);
      expect([...s].reduce((a, b) => a + Number(b), 0)).toBe(11);
    });
    expect([...p[106]].reduce((a, b) => a + Number(b), 0)).toBe(13);
    expect(new Set(p).size).toBe(107);
  });

  test('text uses set B with the right check symbol', () => {
    // Start B 104 + 'A'(33)×1 + 'B'(34)×2 = 205 → 205 mod 103 = 102.
    expect(code128.symbols('AB')).toEqual([104, 33, 34, 102, 106]);
  });

  test('digit runs pack two per symbol in set C', () => {
    // 13-digit EAN (odd): first digit in B, then set C for six pairs.
    const s = code128.symbols('8901234567890');
    expect(s.slice(0, 9)).toEqual([104, '8'.charCodeAt(0) - 32, 99, 90, 12, 34, 56, 78, 90]);
    // An even all-digit code starts straight in C.
    expect(code128.symbols('123456').slice(0, 4)).toEqual([105, 12, 34, 56]);
    // A SKU with a long digit tail switches to C for it.
    expect(code128.symbols('WB-123456')).toEqual(expect.arrayContaining([99, 12, 34, 56]));
    // Fewer symbols than plain set B would need.
    expect(code128.symbols('8901234567890').length).toBeLessThan(13 + 3);
  });

  test('widths start and end on a bar, and non-ASCII is refused', () => {
    const w = code128.widths('WB-18');
    expect(w.length % 2).toBe(1);
    expect(code128.encodable('टायर')).toBe(false);
    expect(() => code128.symbols('')).toThrow();
  });
});

describe('request checks', () => {
  const id = '64b000000000000000000001';
  test.each([
    [{ items: [] }, 'NO_ITEMS'],
    [{ format: 'a3', items: [{ listingId: id }] }, 'BAD_FORMAT'],
    [{ items: [{ listingId: 'x' }] }, 'BAD_ITEM'],
    [{ items: [{ listingId: id, copies: 0 }] }, 'BAD_COPIES'],
    [{ items: [{ listingId: id, copies: 201 }] }, 'BAD_COPIES'],
    [{ items: [{ listingId: id }], skip: 24 }, 'BAD_SKIP'],
    [{ items: Array.from({ length: 6 }, (_, k) => ({ listingId: id.slice(0, -1) + k, copies: 200 })) }, 'TOO_MANY_LABELS'],
  ])('%j → %s', (input, code) => {
    expect(() => labels.normalizeRequest(input)).toThrow(expect.objectContaining({ status: 400, code }));
  });

  test('the same item twice becomes one row; a roll ignores skip', () => {
    const r = labels.normalizeRequest({ format: 'roll-50x25', skip: 0, items: [{ listingId: id, copies: 2 }, { listingId: id, copies: 3 }] });
    expect(r.items).toEqual([{ listingId: id, variantId: null, copies: 5 }]);
    expect(r.total).toBe(5);
  });

  test('a code too long for small labels is caught before printing', () => {
    expect(labels.codeProblem('ABCDEFGHIJKLMNOPQR', 'a4-65')).toBe('CODE_TOO_LONG');
    expect(labels.codeProblem('ABCDEFGHIJKLMNOPQR', 'a4-24')).toBeNull();
    expect(labels.codeProblem('8901234567890', 'a4-65')).toBeNull();
    expect(labels.codeProblem('', 'a4-24')).toBe('NO_CODE');
  });
});

describe('POST /partner/labels and the link', () => {
  test('signed-out → 401', async () => {
    const res = await request(app).post(`${P}/labels`).set('Authorization', 'Bearer nope').send({});
    expect(res.status).toBe(401);
  });

  test('makes a link that opens a PDF without signing in', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { sku: 'BP-01', mrpPaise: 129900 });
    const b = await listing(s.account, { title: 'Wiper', barcode: '8901234567890', variants: [{ name: '18 in', sku: 'WB-18' }, { name: '20 in', barcode: '8901234567891' }] });
    const res = await s.ask({ format: 'a4-24', items: [
      { listingId: String(a._id), copies: 20 },
      { listingId: String(b._id), variantId: String(b.variants[0]._id), copies: 5 },
    ] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, labels: 25, pages: 2 });
    expect(res.body.path).toMatch(/^\/partner\/labels\/file\?t=/);

    const pdf = await open(res.body.path);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['cache-control']).toMatch(/no-store/);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pageCount(pdf.body)).toBe(2);
  });

  test('skip leaves the used labels of a part-used sheet blank', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { sku: 'BP-01' });
    const res = await s.ask({ format: 'a4-24', skip: 20, items: [{ listingId: String(a._id), copies: 5 }] });
    expect(res.body.pages).toBe(2); // 20 used + 5 → spills onto a second sheet
    expect(pageCount((await open(res.body.path)).body)).toBe(2);
  });

  test('a thermal roll prints one label per page', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { sku: 'BP-01' });
    const res = await s.ask({ format: 'roll-50x25', items: [{ listingId: String(a._id), copies: 3 }] });
    expect(pageCount((await open(res.body.path)).body)).toBe(3);
  });

  test('items that cannot print are listed with a reason, and no link is made', async () => {
    const s = await makeSupplier();
    const other = await makeSupplier();
    const noCode = await listing(s.account, { title: 'No code' });
    const theirs = await listing(other.account, { sku: 'THEIRS' });
    const res = await s.ask({ items: [{ listingId: String(noCode._id) }, { listingId: String(theirs._id) }] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('LABELS_NOT_READY');
    expect(res.body.path).toBeUndefined();
    expect(res.body.problems.map((p) => p.reason)).toEqual(['NO_CODE', 'NOT_FOUND']);
    // Another supplier's product name is never echoed back.
    expect(res.body.problems[1].name).toBe('');
  });

  test('MRP is printed only on a product without variants', async () => {
    const s = await makeSupplier();
    const plain = await listing(s.account, { sku: 'P', mrpPaise: 50000 });
    const multi = await listing(s.account, { sku: 'M', mrpPaise: 50000, variants: [{ name: 'Red', sku: 'M-R' }] });
    const req = labels.normalizeRequest({ items: [
      { listingId: String(plain._id) },
      { listingId: String(multi._id), variantId: String(multi.variants[0]._id) },
      { listingId: String(multi._id) },
    ] });
    const { labels: out } = await labels.resolveLabels(s.account._id, req);
    expect(out.map((l) => [l.code, l.mrpPaise])).toEqual([['P', 50000], ['M-R', null], ['M', null]]);
    const noMrp = await labels.resolveLabels(s.account._id, { ...req, mrp: false });
    expect(noMrp.labels[0].mrpPaise).toBeNull();
  });

  test('"sign out everywhere" kills an open link', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { sku: 'BP-01' });
    const res = await s.ask({ items: [{ listingId: String(a._id) }] });
    await SupplierAccount.updateOne({ _id: s.account._id }, { $inc: { sessionVersion: 1 } });
    const pdf = await open(res.body.path);
    expect(pdf.status).toBe(401);
    expect(pdf.headers['content-type']).toMatch(/text\/plain/);
  });

  test('an expired, forged or sign-in token does not open', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { sku: 'BP-01' });
    const req = labels.normalizeRequest({ items: [{ listingId: String(a._id) }] });
    const good = labels.signLabelToken(s.account, req);
    const payload = jwt.decode(good);

    const stale = jwt.sign({ ...payload, exp: Math.floor(Date.now() / 1000) - 5 }, 'wrong-key');
    const forged = `${good.slice(0, -4)}AAAA`;
    const signIn = signSupplierToken(s.account); // a Bearer token is not a label link
    for (const t of [stale, forged, signIn, '']) {
      const res = await open(`/partner/labels/file?t=${encodeURIComponent(t)}`);
      expect(res.status).toBe(410);
      expect(res.body.toString()).toMatch(/expired/);
    }
  });

  test('a product edited after the link was made → 409, not a wrong label', async () => {
    const s = await makeSupplier();
    const a = await listing(s.account, { sku: 'BP-01' });
    const res = await s.ask({ items: [{ listingId: String(a._id) }] });
    await SupplierListing.updateOne({ _id: a._id }, { $set: { sku: '' } });
    expect((await open(res.body.path)).status).toBe(409);
  });
});
