/**
 * Autobacs Partner — the "Updates" feed (services/supplierPortal/notifications.js).
 *
 * What must hold:
 *   - derived from the records: account review, product reviews, enquiries sent to
 *     MY linked supplier, payments PAID to it — nothing from other suppliers
 *   - only the last FEED_DAYS days; newest first; bounded by FEED_MAX
 *   - unread = newer than notificationsSeenAt; "seen" only moves forward and is idempotent
 *   - not linked → only account + product events (no enquiries / payments)
 *   - no forbidden key (supplierId, margin, staff names…) in any response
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
const { default: SupplierListing } = await import('../models/SupplierListing.js');
const { default: SupplierEnquiry } = await import('../models/SupplierEnquiry.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { FORBIDDEN_SUPPLIER_KEYS } = await import('../utils/supplierPortalView.js');
const { feed, FEED_DAYS } = await import('../services/supplierPortal/notifications.js');

const P = '/api/v1/partner';
const FORBIDDEN = new Set([...FORBIDDEN_SUPPLIER_KEYS, 'requestedByName', 'createdByName', 'description', 'payee', 'customer']);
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

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => {
  const leaks = responses.flatMap((r) => forbiddenPaths(r.body).map((p) => `${r.url} ${p}`));
  responses.length = 0;
  expect(leaks).toEqual([]);
  await dbHandler.clearDatabase();
});
afterAll(async () => { await dbHandler.closeDatabase(); });

const staff = new mongoose.Types.ObjectId();
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY);
let seq = 0;
async function makeSupplier({ linked = true, ...over } = {}) {
  seq += 1;
  const s = linked ? await Supplier.create({ name: `Sharma ${seq}`, nameKey: `sharma ${seq}`, payment: { method: 'none' } }) : null;
  const email = `n${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), supplierId: s?._id ?? null, reviewedAt: ago(2), reviewedByName: 'Staff Person', ...over,
  });
  return { supplier: s, account, api: as(signSupplierToken(account)) };
}
const listing = (account, over) => SupplierListing.create({
  supplierAccount: account._id, title: 'Brake pads', costPaise: 100000, gstPct: 18, availability: 'in', ...over,
});
let n = 0;
const enquiry = (s, over = {}) => {
  n += 1;
  return SupplierEnquiry.create({
    ref: `ENQ-${n}`, items: [{ name: 'Pads', qty: 1 }, { name: 'Wipers', qty: 2 }], suppliers: [{ supplier: s._id, name: s.name }],
    createdBy: staff, createdByName: 'Staff Person', ...over,
  });
};
const paid = (s, over = {}) => {
  n += 1;
  return PaymentRequest.create({
    number: `PR-${n}`, kind: 'supplier', status: 'paid', team: 'procurement', requestedBy: staff, requestedByName: 'Staff',
    amount: 1800, category: 'supplier', supplier: s._id, description: 'internal', payment: { method: 'bank', paidAt: ago(1), reference: 'U1' }, ...over,
  });
};

describe('partner Updates feed', () => {
  test('merges account, product, enquiry and payment events, newest first, mine only', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    await listing(me.account, { status: 'live', reviewedAt: ago(1.5), reviewNote: 'internal reason' });
    await listing(me.account, { status: 'changes_requested', reviewedAt: ago(0.5), reviewNote: 'Add a box photo' });
    await listing(me.account, { status: 'draft' });
    await listing(other.account, { status: 'live', reviewedAt: ago(0.1) });
    await enquiry(me.supplier);
    await enquiry(other.supplier);
    await paid(me.supplier);
    await paid(me.supplier, { status: 'approved', payment: {} });
    await paid(other.supplier);

    const res = await me.api.get('/notifications');
    expect(res.status).toBe(200);
    const kinds = res.body.notifications.map((x) => x.kind);
    expect(kinds).toEqual(['enquiry', 'listing', 'payment', 'listing', 'account']);
    const fix = res.body.notifications.find((x) => x.title === 'Product needs a fix');
    expect(fix).toMatchObject({ note: 'Add a box photo', target: { type: 'listing' } });
    // A live product's internal review note is not shown.
    expect(res.body.notifications.find((x) => x.title === 'Product is live').note).toBe('');
    expect(res.body.notifications.find((x) => x.kind === 'payment').body).toBe('₹1,800 sent (PR-' + (n - 2) + ').');
    expect(res.body.notifications.find((x) => x.kind === 'enquiry').body).toMatch(/2 items/);
    expect(res.body.unread).toBe(5);
    expect(res.body.seenAt).toBeNull();
  });

  test(`only the last ${FEED_DAYS} days`, async () => {
    const me = await makeSupplier({ reviewedAt: ago(FEED_DAYS + 5) });
    await listing(me.account, { status: 'live', reviewedAt: ago(FEED_DAYS + 1) });
    await enquiry(me.supplier, { createdAt: ago(FEED_DAYS + 1) });
    // Raised long ago, paid inside the window: shown.
    await paid(me.supplier, { createdAt: ago(FEED_DAYS + 20), payment: { method: 'bank', paidAt: ago(3) } });
    const res = await me.api.get('/notifications');
    expect(res.body.notifications.map((x) => x.kind)).toEqual(['payment']);
  });

  test('an enquiry asks for a price only while MY answer is missing', async () => {
    const me = await makeSupplier();
    const other = await makeSupplier();
    const row = (s, repliedAt = null) => ({ supplier: s._id, name: s.name, repliedAt });
    const open = await enquiry(me.supplier, { suppliers: [row(other.supplier, ago(1)), row(me.supplier)], status: 'replied' });
    const replied = await enquiry(me.supplier, { suppliers: [row(other.supplier), row(me.supplier, ago(1))], status: 'replied' });
    const closed = await enquiry(me.supplier, { status: 'closed', closedAt: new Date() });
    const rows = (await me.api.get('/notifications')).body.notifications;
    const bodyOf = (e) => rows.find((x) => x.id === `enquiry:${e._id}`).body;
    expect(bodyOf(open)).toMatch(/reply with your price\.$/);
    expect(bodyOf(replied)).toMatch(/you replied\.$/);
    expect(bodyOf(closed)).toMatch(/closed\.$/);
  });

  test('seen: unread drops to 0, repeats are harmless, and the marker never moves back', async () => {
    const me = await makeSupplier();
    await enquiry(me.supplier);
    expect((await me.api.get('/notifications')).body.unread).toBe(2);
    expect((await me.api.post('/notifications/seen')).status).toBe(200);
    await me.api.post('/notifications/seen');
    const after = await me.api.get('/notifications');
    expect(after.body.unread).toBe(0);
    const first = (await SupplierAccount.findById(me.account._id).lean()).notificationsSeenAt;
    // An older "now" (a slow request landing late) cannot move it back.
    const { markSeen } = await import('../services/supplierPortal/notifications.js');
    await markSeen(me.account, new Date(first.getTime() - DAY));
    expect((await SupplierAccount.findById(me.account._id).lean()).notificationsSeenAt.getTime()).toBe(first.getTime());
    await enquiry(me.supplier);
    expect((await me.api.get('/notifications')).body.unread).toBe(1);
  });

  test('not linked → account and product events only', async () => {
    const me = await makeSupplier({ linked: false });
    await listing(me.account, { status: 'rejected', reviewedAt: ago(1), reviewNote: 'Duplicate' });
    const res = await me.api.get('/notifications');
    expect(res.body.notifications.map((x) => x.kind)).toEqual(['listing', 'account']);
  });

  test('bounded: never more than FEED_MAX rows', async () => {
    const me = await makeSupplier();
    for (let i = 0; i < 60; i += 1) await enquiry(me.supplier, { createdAt: ago(i / 10) });
    const out = await feed(me.account);
    expect(out.notifications.length).toBeLessThanOrEqual(50);
  });

  test('signed out → 401; a suspended supplier can still read', async () => {
    expect((await request(app).get(`${P}/notifications`)).status).toBe(401);
    const me = await makeSupplier({ status: 'suspended' });
    expect((await me.api.get('/notifications')).status).toBe(200);
  });
});
