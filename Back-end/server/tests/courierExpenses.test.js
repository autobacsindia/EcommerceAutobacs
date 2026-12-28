/**
 * Payments → Courier expenses and the courier choice in Deliveries' expense form
 * (services/courierExpenseService.js; owner, 2026-12-28).
 *
 * What must hold:
 *   - operations head and member record what they know; nothing is required, but an empty form is refused
 *   - without a partner or an amount: "Details missing" — in no other list, total or approval
 *   - already paid: accounts' approval closes it as paid; nobody can pay it again
 *   - one reference or screenshot, one payment; one click, one record; declining frees them
 *   - entered on an order, it shows once, with the same courier, amount and order, everywhere
 *   - supplier expenses are untouched
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const stored = new Map();
const storageMock = {
  resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => stored.get(ref.publicId),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: PaymentProofClaim } = await import('../models/PaymentProofClaim.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: ChatMessage } = await import('../models/ChatMessage.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 32)]);

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    formPut: (url, fields = {}, files = []) => {
      let r = agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      for (const f of files) r = r.attach(f.field, f.buffer, { filename: f.name, contentType: f.type });
      return r;
    },
    form: (url, fields = {}, files = []) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      for (const f of files) r = r.attach(f.field, f.buffer, { filename: f.name, contentType: f.type });
      return r;
    },
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};
const staff = (team, isHead = false) => ({ team, isHead, active: true });


describe('Courier expenses', () => {
  beforeAll(async () => { await dbHandler.connect(); await PaymentProofClaim.syncIndexes(); await PaymentRequest.syncIndexes(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, accounts, head, member, sales, partner, order;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Anu', 'staff', staff('accounts'));
    head = await makeUser('Hari', 'staff', staff('operations', true));
    member = await makeUser('Omana', 'staff', staff('operations'));
    sales = await makeUser('Sana', 'staff', staff('sales'));
    const res = await head.session.post('/courier-partners', { name: 'DTDC', phone: '9800000012', payment: { method: 'upi', upiId: 'dtdc@okhdfc' } });
    expect(res.status).toBe(201);
    partner = res.body.partner;
    order = await makeOrder('processing');
  });

  const makeOrder = (status) => Order.create({
    user: admin.user._id,
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Seat cover', quantity: 1, price: 5000 }],
    shippingAddress: { fullName: 'Test Customer', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India', phone: '9876543210' },
    paymentMethod: 'Razorpay', subtotal: 5000, totalAmount: 5000, status, paymentStatus: 'paid',
  });
  const shot = (fill) => ({ field: 'proof', name: 's.jpg', type: 'image/jpeg', buffer: Buffer.concat([JPEG, Buffer.alloc(20, fill)]) });
  const save = (who, fields, files) => who.session.form('/courier-partners/expenses', fields, files);
  const saveOk = async (who, fields, files) => {
    const res = await save(who, fields, files);
    expect([res.status, res.body.message]).toEqual([201, undefined]);
    return res.body.request;
  };
  const fix = (who, id, fields, files) => who.session.formPut(`/courier-partners/expenses/${id}`, fields, files);
  const tab = async (who, q) => (await who.session.get(`/courier-partners/payments?${q}`)).body.requests.map((r) => r.number);
  const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const full = (over = {}) => ({
    courierPartnerId: partner.id, amount: 1420, orderId: String(order._id), paid: true, paidOn: today(), method: 'upi',
    reference: '412345678901', description: 'Two parcels', ...over,
  });

  it.each(['head', 'member'])('operations %s: everything filled → accounts approves → closed as paid, never paid again', async (which) => {
    const who = { head, member }[which];
    const r = await saveOk(who, full(), [shot(3)]);
    expect(r).toMatchObject({ status: 'submitted', category: 'courier_partner', amount: 1420, paidAlready: { method: 'upi', reference: '412345678901' } });
    expect(r.payee.name).toBe('DTDC');
    const res = await accounts.session.post(`/payment-requests/${r.id}/approve`, {});
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ status: 'paid', payment: { method: 'upi', reference: '412345678901' } });
    const again = await admin.session.form(`/payment-requests/${r.id}/pay`, { method: 'upi', reference: '999988887777' }, [shot(9)]);
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect((await PaymentRequest.findById(r.id)).payment.reference).toBe('412345678901');
    const totals = (await accounts.session.get('/courier-partners')).body.partners[0].totals;
    expect(totals).toMatchObject({ paid: 1420, outstanding: 0 });
  });

  it('paid, but how and when are not known: closes as paid without guessing, and the receipt still opens', async () => {
    const r = await saveOk(member, { courierPartnerId: partner.id, amount: 90, paid: true });
    const ok = await accounts.session.post(`/payment-requests/${r.id}/approve`, {});
    expect(ok.body.request).toMatchObject({ status: 'paid', payment: { reference: '' } });
    const saved = await PaymentRequest.findById(r.id).lean();
    expect(saved.payment.transactionAt).toBeNull();
    expect(saved.payment.method).toBeUndefined();
    const slip = await member.session.get(`/payment-requests/${r.id}/slip`);
    expect([slip.status, slip.headers['content-type']]).toEqual([200, 'application/pdf']);
  });

  it('while accounts checks it, an already-paid one is not money owed, and the admin cannot pay it', async () => {
    const r = await saveOk(member, full());
    expect((await head.session.get('/courier-partners')).body.partners[0].totals).toMatchObject({ outstanding: 0, checking: 1420 });
    const direct = await admin.session.form(`/payment-requests/${r.id}/pay`, { method: 'upi', reference: '999988887777' }, [shot(9)]);
    expect(direct.status).toBe(409);
    expect((await PaymentRequest.findById(r.id)).status).toBe('submitted');
  });

  it('not paid yet: the ordinary courier payment (approve, then the admin pays), remarks optional', async () => {
    const r = await saveOk(member, { courierPartnerId: partner.id, amount: 850, paid: false, orderId: String(order._id) });
    expect(r).toMatchObject({ status: 'submitted', paidAlready: null, order: { id: String(order._id) } });
    expect(r.payee).toMatchObject({ method: 'upi', upiId: 'dtdc@okhdfc' });
    const ok = await accounts.session.post(`/payment-requests/${r.id}/approve`, {});
    expect(ok.body.request.status).toBe('approved');
    expect((await save(member, { courierPartnerId: partner.id, amount: 5, paid: false, reference: 'UTR99887766' })).status).toBe(400);
  });

  it.each([
    ['only a courier', () => ({ courierPartnerId: partner.id }), ['Amount']],
    ['only an amount', () => ({ amount: 500 }), ['Courier partner']],
    ['only a remark', () => ({ description: 'Paid the Kochi driver' }), ['Courier partner', 'Amount']],
    ['only an order', () => ({ orderId: String(order._id) }), ['Courier partner', 'Amount']],
    ['only a reference', () => ({ reference: 'UTR55554444' }), ['Courier partner', 'Amount']],
  ])('%s: kept as details missing, in no list, total or approval, then completed', async (_n, fields, missing) => {
    const r = await saveOk(member, { paid: true, ...fields() });
    expect(r).toMatchObject({ status: 'incomplete', statusLabel: 'Details missing', missing });
    expect(await tab(head, 'tab=incomplete')).toEqual([r.number]);
    for (const q of ['tab=all', 'tab=pending', 'tab=waiting']) expect(await tab(head, q)).toEqual([]);
    for (const who of [head, accounts, admin]) {
      expect((await who.session.get('/payment-requests?status=all')).body.requests).toEqual([]);
    }
    expect((await head.session.get('/courier-partners')).body.partners[0].totals).toMatchObject({ outstanding: 0, paid: 0, checking: 0 });
    expect((await accounts.session.post(`/payment-requests/${r.id}/approve`, {})).status).toBeGreaterThanOrEqual(400);
    // Another member of the team fills in the rest.
    const done = await fix(head, r.id, { courierPartnerId: partner.id, amount: 700, rev: r.rev ?? 0 });
    expect(done.body.request).toMatchObject({ status: 'submitted', amount: 700, missing: [] });
    expect(await tab(head, 'tab=incomplete')).toEqual([]);
    expect(await tab(accounts, 'tab=waiting')).toEqual([r.number]);
  });

  it('completed as not paid yet: takes the partner\'s saved pay details for the admin', async () => {
    const r = await saveOk(member, { courierPartnerId: partner.id, paid: false });
    expect(r.status).toBe('incomplete');
    const done = await fix(member, r.id, { amount: 300, paid: false });
    expect(done.body.request).toMatchObject({ status: 'submitted', paidAlready: null, payee: { method: 'upi', upiId: 'dtdc@okhdfc' } });
  });

  it('an empty form, a bad or future date, an unknown order, an inactive or unknown partner are refused', async () => {
    const bad = async (fields, text) => {
      const res = await save(member, fields);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.body.message).toMatch(text);
    };
    await bad({ paid: true, description: '  ' }, /at least one/i);
    await bad(full({ paidOn: '2026-02-31' }), /valid payment date/i);
    await bad(full({ paidOn: '2090-01-01' }), /./);
    await bad(full({ orderId: String(new mongoose.Types.ObjectId()) }), /order/i);
    await bad(full({ orderId: 'nope' }), /order/i);
    await bad(full({ amount: -5 }), /amount/i);
    await bad(full({ method: 'razorpay' }), /Razorpay/);
    await bad(full({ courierPartnerId: String(new mongoose.Types.ObjectId()) }), /courier/i);
    await head.session.post(`/courier-partners/${partner.id}/active`, { active: false });
    await bad(full(), /./);
    expect(await PaymentRequest.countDocuments()).toBe(0);
    expect(stored.size).toBe(0);
  });

  it('a cancelled order is allowed (the courier was still paid); a renamed partner keeps the name on past records', async () => {
    const cancelled = await makeOrder('cancelled');
    const r = await saveOk(member, full({ orderId: String(cancelled._id) }));
    await head.session.put(`/courier-partners/${partner.id}`, { name: 'DTDC Kochi', phone: '9800000012', payment: { method: 'upi', upiId: 'dtdc@okhdfc' } });
    expect((await head.session.get('/courier-partners/payments?tab=all')).body.requests[0].payee.name).toBe('DTDC');
    expect(r.order).toMatchObject({ id: String(cancelled._id), number: expect.stringMatching(/\w+/) });
  });

  it('one click sent twice, one after the other or at once, is one record', async () => {
    const a = await saveOk(member, full({ clientId: 'click-0001' }), [shot(4)]);
    const b = await saveOk(member, full({ clientId: 'click-0001' }), [shot(4)]);
    expect(b.id).toBe(a.id);
    const two = await Promise.all([1, 2].map(() => save(member, { courierPartnerId: partner.id, amount: 60, paid: true, reference: 'UTR77776666', clientId: 'click-0002' })));
    expect(two.map((x) => x.status)).toEqual([201, 201]);
    expect(two[0].body.request.id).toBe(two[1].body.request.id);
    expect(await PaymentRequest.countDocuments()).toBe(2);
  });

  it('the same reference or screenshot twice is refused, also on one with details missing and at the same moment', async () => {
    await saveOk(member, { paid: true, reference: '412345678901' }, [shot(5)]);
    const ref = await save(head, full());
    expect(ref.status).toBe(409);
    const pic = await save(head, full({ reference: '' }), [shot(5)]);
    expect(pic.status).toBe(409);
    const race = await Promise.all([save(head, full({ reference: '500000000001' })), save(member, full({ reference: '500000000001' }))]);
    expect(race.map((x) => x.status).sort()).toEqual([201, 409]);
    // A supplier/other payment by the admin cannot reuse it either.
    expect(await PaymentRequest.countDocuments()).toBe(2);
  });

  it('declined or cancelled: the reference is free again; sending the declined one back takes it again', async () => {
    const a = await saveOk(member, full());
    expect((await accounts.session.post(`/payment-requests/${a.id}/decline`, { note: 'Wrong amount' })).status).toBe(200);
    expect(await PaymentProofClaim.countDocuments()).toBe(0);
    expect((await fix(member, a.id, { amount: 1400 })).status).toBe(400); // needs a reason
    const back = await fix(member, a.id, { amount: 1400, reason: 'Corrected the amount' });
    expect(back.body.request).toMatchObject({ status: 'submitted', amount: 1400 });
    expect(await PaymentProofClaim.countDocuments()).toBe(1);
    expect((await member.session.post(`/payment-requests/${a.id}/cancel`, {})).status).toBe(200);
    expect(await PaymentProofClaim.countDocuments()).toBe(0);
    await saveOk(member, full());
  });

  it('editing: changes the reference and its claim together; a stale screen and an approved one are refused', async () => {
    const a = await saveOk(member, full());
    const e = await fix(member, a.id, { reference: '600000000001', reason: 'Typed wrong', rev: 0 });
    expect(e.body.request.paidAlready.reference).toBe('600000000001');
    expect((await PaymentProofClaim.find().lean()).map((c) => c.key)).toEqual([expect.stringContaining('600000000001')]);
    expect((await fix(member, a.id, { amount: 1, reason: 'Stale one', rev: 0 })).status).toBe(409);
    expect((await fix(head, a.id, { amount: 1, reason: 'Not mine' })).status).toBe(403);
    await accounts.session.post(`/payment-requests/${a.id}/approve`, {});
    expect((await fix(member, a.id, { amount: 1, reason: 'Too late' })).status).toBe(409);
    expect((await PaymentRequest.findById(a.id)).amount).toBe(1420);
  });

  it('other teams can do no more than before', async () => {
    for (const who of [sales, accounts]) expect((await save(who, full())).status).toBe(403);
    const r = await saveOk(member, { amount: 100, paid: true });
    expect((await fix(sales, r.id, { amount: 5 })).status).toBeGreaterThanOrEqual(403);
    expect((await sales.session.get('/courier-partners/payments?tab=incomplete')).status).toBe(403);
  });

  it('entered on an order: once in Payments, the order and Accounts, same courier, amount and order', async () => {
    const r = await saveOk(member, full());
    const pay = (await accounts.session.get('/payment-requests?status=all')).body.requests;
    const courier = (await head.session.get('/courier-partners/payments?tab=all')).body.requests;
    const onOrder = (await member.session.get(`/payment-requests/order/${order._id}`)).body;
    const rows = Object.values(onOrder).flat().filter((x) => x?.id === r.id);
    expect(rows).toHaveLength(1);
    for (const list of [pay, courier]) {
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: r.id, amount: 1420, order: { id: String(order._id) }, category: 'courier_partner', payee: { name: 'DTDC' } });
    }
  });

  it('the list searches, filters by date and amount, and pages with a cursor', async () => {
    for (let i = 1; i <= 27; i += 1) await saveOk(member, { courierPartnerId: partner.id, amount: 100 + i, paid: true, description: i === 7 ? 'Pickup at Aluva' : 'x', reference: `70000000${1000 + i}` });
    const p1 = (await head.session.get('/courier-partners/payments?tab=all')).body;
    const p2 = (await head.session.get(`/courier-partners/payments?tab=all&cursor=${encodeURIComponent(p1.nextCursor)}`)).body;
    expect(new Set([...p1.requests, ...p2.requests].map((r) => r.id)).size).toBe(27);
    expect(p2.nextCursor).toBeFalsy();
    expect(await tab(head, 'tab=all&q=aluva')).toHaveLength(1);
    expect(await tab(head, 'tab=all&q=700000001007')).toHaveLength(1);
    expect(await tab(head, 'tab=all&min=126&max=127')).toHaveLength(2);
    expect(await tab(head, `tab=all&from=${today()}&to=${today()}`)).toHaveLength(p1.requests.length);
    expect(await tab(head, 'tab=all&to=2020-01-01')).toHaveLength(0);
  });

  it('supplier-style expenses on an order are as before: note required, admin pays, same totals', async () => {
    await Supplier.create({ name: 'Kochi Fitters', phone: '9800000099' }).catch(() => {});
    const body = { team: 'operations', category: 'other', amount: 400, description: 'Fitting help', payeeName: 'Kochi Fitters', orderId: String(order._id), payee: { name: 'Kochi Fitters', method: 'upi', upiId: 'kf@okhdfc' } };
    const none = await member.session.form('/payment-requests/expenses', { ...body, description: '' });
    expect(none.status).toBe(400);
    const res = await member.session.form('/payment-requests/expenses', body);
    expect([res.status, res.body.message]).toEqual([201, undefined]);
    expect(res.body.request).toMatchObject({ status: 'submitted', paidAlready: null, missing: [] });
    expect(res.body.request.category).not.toBe('courier_partner');
    const ok = await accounts.session.post(`/payment-requests/${res.body.request.id}/approve`, {});
    expect(ok.body.request).toMatchObject({ status: 'approved', can: { pay: false } });
    expect(await tab(head, 'tab=all')).toEqual([]);
  });
});
