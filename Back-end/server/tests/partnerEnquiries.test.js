/**
 * Autobacs Partner — enquiries procurement sent a supplier (routes/partner.js,
 * services/supplierPortal/enquiries.js).
 *
 * What must hold:
 *   - an account sees ONLY enquiries addressed to its linked Supplier; not linked → empty + linked:false
 *   - another supplier's enquiry is 404 (list, detail, reply)
 *   - the view never carries other suppliers, their quotes, best pick, staff names, product ids
 *   - the target price shows only when procurement chose to show it
 *   - a reply replaces only THIS supplier's quotes, marks repliedVia 'app', status → replied;
 *     the same reply twice keeps the first repliedAt (idempotent)
 *   - a closed enquiry refuses a reply (409); a suspended supplier may read but not reply
 *   - bodies are allow-lists; a "yes" without a price is refused
 *   - keyset pages: no row repeated or skipped
 *   - EVERY response passes the FORBIDDEN_SUPPLIER_KEYS deep scan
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
const { default: SupplierEnquiry } = await import('../models/SupplierEnquiry.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { FORBIDDEN_SUPPLIER_KEYS } = await import('../utils/supplierPortalView.js');

const P = '/api/v1/partner';
const FORBIDDEN = new Set([...FORBIDDEN_SUPPLIER_KEYS, 'best', 'phone', 'createdByName', 'closedByName', 'suppliers', 'photos', 'chosenSupplier']);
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
  put: (url, body = {}) => track(request(app).put(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body)),
});

beforeAll(async () => { await dbHandler.connect(); await SupplierEnquiry.syncIndexes(); });
afterEach(async () => {
  const leaks = responses.flatMap((r) => forbiddenPaths(r.body).map((p) => `${r.url} ${p}`));
  responses.length = 0;
  expect(leaks).toEqual([]);
  await dbHandler.clearDatabase();
});
afterAll(async () => { await dbHandler.closeDatabase(); });

let seq = 0;
async function makeSupplier(status = 'approved', { linked = true } = {}) {
  seq += 1;
  const s = linked ? await Supplier.create({ name: `Sharma Auto ${seq}`, nameKey: `sharma auto ${seq}`, phone: '9876500000', payment: { method: 'none' } }) : null;
  const email = `s${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi',
    phone: '9876543210', status, emailVerifiedAt: new Date(), supplierId: s?._id ?? null,
  });
  return { supplier: s, account, api: as(signSupplierToken(account)) };
}

const staffId = new mongoose.Types.ObjectId();
let eseq = 0;
async function makeEnquiry(suppliers, over = {}) {
  eseq += 1;
  return SupplierEnquiry.create({
    ref: `ENQ-${eseq}`,
    items: [
      { name: 'Brake pads', qty: 4, unit: 'sets', partNo: 'BP-1', targetPaise: 150000, product: new mongoose.Types.ObjectId() },
      { name: 'Wiper blade', qty: 10, targetPaise: 30000 },
    ],
    suppliers: suppliers.map((s) => ({
      supplier: s._id, name: s.name, phone: s.phone,
      quotes: [], note: 'other supplier note',
    })),
    notes: 'Urgent for a Hilux', deliverTo: 'Kochi warehouse', contactName: 'Anu',
    createdBy: staffId, createdByName: 'Staff Person', ...over,
  });
}

const answer = (e, over = {}) => ({
  quotes: [
    { itemId: String(e.items[0]._id), unitPaise: 140000, gstRate: 18, available: 'yes', dispatchDays: 2, ...over },
    { itemId: String(e.items[1]._id), available: 'no' },
  ],
  note: 'Can ship tomorrow',
});

describe('partner enquiries — list and detail', () => {
  test('shows only enquiries addressed to my supplier record, newest first, open by default', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const mine = await makeEnquiry([me.supplier, other.supplier]);
    await makeEnquiry([other.supplier]);
    await makeEnquiry([me.supplier], { status: 'closed', closedAt: new Date() });

    const res = await me.api.get('/enquiries');
    expect(res.status).toBe(200);
    expect(res.body.linked).toBe(true);
    expect(res.body.enquiries.map((e) => e.id)).toEqual([String(mine._id)]);
    expect(res.body.enquiries[0]).toMatchObject({ ref: mine.ref, state: 'waiting', itemCount: 2 });

    const closed = await me.api.get('/enquiries?filter=closed');
    expect(closed.body.enquiries).toHaveLength(1);
    expect(closed.body.enquiries[0].state).toBe('closed');
    const all = await me.api.get('/enquiries?filter=all');
    expect(all.body.enquiries).toHaveLength(2);
  });

  test('an account procurement has not linked sees an empty list, not an error', async () => {
    const me = await makeSupplier('approved', { linked: false });
    const res = await me.api.get('/enquiries');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enquiries: [], nextCursor: null, linked: false });
  });

  test('detail hides other suppliers and the target price unless procurement shows it', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const hidden = await makeEnquiry([me.supplier, other.supplier]);
    const res = await me.api.get(`/enquiries/${hidden._id}`);
    expect(res.status).toBe(200);
    expect(res.body.enquiry.items[0]).toMatchObject({ name: 'Brake pads', qty: 4, unit: 'sets', partNo: 'BP-1', targetPaise: null });
    expect(res.body.enquiry).toMatchObject({ notes: 'Urgent for a Hilux', deliverTo: 'Kochi warehouse', contactName: 'Anu' });
    expect(res.body.enquiry.reply).toEqual({ note: 'other supplier note', quotes: [] });
    expect(JSON.stringify(res.body)).not.toContain(other.supplier.name);

    const shown = await makeEnquiry([me.supplier], { showTargetPrice: true });
    const res2 = await me.api.get(`/enquiries/${shown._id}`);
    expect(res2.body.enquiry.items[0].targetPaise).toBe(150000);
  });

  test("another supplier's enquiry is 404, and a bad id is 404", async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const theirs = await makeEnquiry([other.supplier]);
    expect((await me.api.get(`/enquiries/${theirs._id}`)).status).toBe(404);
    expect((await me.api.put(`/enquiries/${theirs._id}/reply`, answer(theirs))).status).toBe(404);
    expect((await me.api.get('/enquiries/not-an-id')).status).toBe(404);
  });

  test('keyset pages: every enquiry exactly once, ties on createdAt broken by _id', async () => {
    const me = await makeSupplier();
    const same = new Date('2026-11-20T10:00:00Z');
    const made = [];
    for (let i = 0; i < 7; i += 1) made.push(await makeEnquiry([me.supplier]));
    await SupplierEnquiry.updateMany({ _id: { $in: made.slice(0, 4).map((e) => e._id) } }, { $set: { createdAt: same } }, { timestamps: false });
    const seen = [];
    let cursor = '';
    for (let guard = 0; guard < 10; guard += 1) {
      const res = await me.api.get(`/enquiries?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      expect(res.status).toBe(200);
      seen.push(...res.body.enquiries.map((e) => e.id));
      if (!res.body.nextCursor) break;
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  test('a junk cursor or limit is a 400, and a signed-out call is 401', async () => {
    const me = await makeSupplier();
    expect((await me.api.get('/enquiries?cursor=junk')).body.code).toBe('BAD_CURSOR');
    expect((await me.api.get('/enquiries?limit=500')).status).toBe(400);
    expect((await me.api.get('/enquiries?filter=weird')).status).toBe(400);
    expect((await request(app).get(`${P}/enquiries`)).status).toBe(401);
  });

  test('the list query uses the supplier index (no collection scan)', async () => {
    const me = await makeSupplier();
    await makeEnquiry([me.supplier]);
    const plan = await SupplierEnquiry.find({ 'suppliers.supplier': me.supplier._id, status: { $in: ['sent', 'replied'] } })
      .sort({ createdAt: -1, _id: -1 }).limit(21).explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('supplier_enquiry_supplier');
  });
});

describe('partner enquiries — reply', () => {
  test('saves my answer only, marks it as from the app, and moves the enquiry to replied', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const e = await makeEnquiry([me.supplier, other.supplier]);
    const res = await me.api.put(`/enquiries/${e._id}/reply`, answer(e));
    expect(res.status).toBe(200);
    expect(res.body.enquiry.state).toBe('replied');
    expect(res.body.enquiry.reply.quotes).toEqual([
      { itemId: String(e.items[0]._id), unitPaise: 140000, gstRate: 18, gstIncluded: false, available: 'yes', dispatchDays: 2, note: '' },
      { itemId: String(e.items[1]._id), unitPaise: null, gstRate: null, gstIncluded: false, available: 'no', dispatchDays: null, note: '' },
    ]);

    const raw = await SupplierEnquiry.findById(e._id).lean();
    expect(raw.status).toBe('replied');
    const mine = raw.suppliers.find((r) => String(r.supplier) === String(me.supplier._id));
    const theirs = raw.suppliers.find((r) => String(r.supplier) === String(other.supplier._id));
    expect(mine).toMatchObject({ repliedVia: 'app', note: 'Can ship tomorrow' });
    expect(mine.repliedAt).toBeInstanceOf(Date);
    expect(mine.sentAt).toBeInstanceOf(Date);
    expect(theirs.quotes).toEqual([]);
    expect(theirs.repliedAt).toBeNull();
  });

  test('the same reply twice keeps the first repliedAt; a changed reply replaces the quotes', async () => {
    const me = await makeSupplier();
    const e = await makeEnquiry([me.supplier]);
    await me.api.put(`/enquiries/${e._id}/reply`, answer(e));
    const first = (await SupplierEnquiry.findById(e._id).lean()).suppliers[0].repliedAt;
    await me.api.put(`/enquiries/${e._id}/reply`, answer(e));
    const res = await me.api.put(`/enquiries/${e._id}/reply`, answer(e, { unitPaise: 120000 }));
    expect(res.body.enquiry.reply.quotes[0].unitPaise).toBe(120000);
    const raw = (await SupplierEnquiry.findById(e._id).lean()).suppliers[0];
    expect(raw.repliedAt.getTime()).toBe(first.getTime());
    expect(raw.quotes).toHaveLength(2);
  });

  test('"cannot supply any" is a valid reply (all items no, no price needed)', async () => {
    const me = await makeSupplier();
    const e = await makeEnquiry([me.supplier]);
    const res = await me.api.put(`/enquiries/${e._id}/reply`, {
      quotes: e.items.map((i) => ({ itemId: String(i._id), available: 'no' })),
    });
    expect(res.status).toBe(200);
    expect(res.body.enquiry.reply.quotes.every((q) => q.available === 'no' && q.unitPaise === null)).toBe(true);
  });

  test('refuses: closed enquiry 409, yes without a price, unknown fields, foreign item, duplicates', async () => {
    const me = await makeSupplier();
    const e = await makeEnquiry([me.supplier]);
    const item = String(e.items[0]._id);
    const bad = async (body) => (await me.api.put(`/enquiries/${e._id}/reply`, body)).body;
    expect((await bad({ quotes: [{ itemId: item, available: 'yes' }] })).code).toBe('INVALID_FIELD');
    expect((await bad({ quotes: [{ itemId: item, available: 'no' }], price: 1 })).code).toBe('UNKNOWN_FIELDS');
    expect((await bad({ quotes: [{ itemId: item, available: 'no', sellingPrice: 5 }] })).code).toBe('UNKNOWN_FIELDS');
    expect((await bad({ quotes: [{ itemId: String(new mongoose.Types.ObjectId()), available: 'no' }] })).code).toBe('INVALID_FIELD');
    expect((await bad({ quotes: [{ itemId: item, available: 'no' }, { itemId: item, available: 'no' }] })).code).toBe('INVALID_FIELD');
    expect((await bad({ quotes: [{ itemId: item, available: 'yes', unitPaise: 10.5 }] })).code).toBe('INVALID_FIELD');
    expect((await bad({ quotes: [{ itemId: item, available: 'yes', unitPaise: 100, gstRate: 7 }] })).code).toBe('INVALID_FIELD');
    expect((await bad({ quotes: [] })).code).toBe('INVALID_FIELD');
    expect((await SupplierEnquiry.findById(e._id).lean()).suppliers[0].repliedAt).toBeNull();

    await SupplierEnquiry.updateOne({ _id: e._id }, { $set: { status: 'closed' } });
    const res = await me.api.put(`/enquiries/${e._id}/reply`, answer(e));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ENQUIRY_CLOSED');
  });

  test('a suspended supplier can read but not reply', async () => {
    const me = await makeSupplier('suspended');
    const e = await makeEnquiry([me.supplier]);
    expect((await me.api.get(`/enquiries/${e._id}`)).status).toBe(200);
    const res = await me.api.put(`/enquiries/${e._id}/reply`, answer(e));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('SUPPLIER_STATUS');
  });
});
