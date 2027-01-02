/**
 * Order claims over HTTP (routes/orderClaims.js → services/orderClaimService.js): a GTM
 * seller claims a website order, the marketing head approves it, and the order's Roav
 * Points come from the ordinary ledger. Auth, CSRF, Mongo (transactions) are real.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);
process.env.INCENTIVES_START_MONTH = '2020-01';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, enqueueMetaLeadSheetWrite: () => Promise.resolve(), closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: OrderClaim } = await import('../models/OrderClaim.js');
const { default: IncentiveLedgerEntry } = await import('../models/IncentiveLedgerEntry.js');
const { processOrderById, runSweep } = await import('../services/incentives/ledgerService.js');

const BASE = '/api/v1/order-claims';
const PW = 'SecurePass123!';
const oid = () => new mongoose.Types.ObjectId();
let n = 0;

async function makeUser(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  const login = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(login.status).toBe(200);
  const csrf = (login.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return {
    user,
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}

async function makeOrder(over = {}, { paid = true } = {}) {
  const now = new Date();
  const order = await Order.create({
    user: oid(), source: 'web',
    items: [
      { product: oid(), name: 'Roof rack', price: 30000, quantity: 1 },
      { product: oid(), name: 'Floor mats', price: 10000, quantity: 1 },
    ],
    shippingAddress: { fullName: 'Ravi', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    guestEmail: 'ravi@example.com', subtotal: 40000, tax: 6101.69, totalAmount: 40000, status: 'processing',
    paymentStatus: paid ? 'paid' : 'pending', ...(paid && { paidAt: now }), listDate: now, ...over,
  });
  if (paid) {
    await mongoose.connection.db.collection('payments').insertOne({
      order: order._id, amount: 40000, paymentGateway: 'razorpay', gatewayPaymentId: `pay_${oid()}`, status: 'completed', createdAt: now,
    });
  }
  return order;
}
const id = (o) => String(o._id);
const tail = (o) => id(o).slice(-8).toUpperCase();
const rows = (o) => IncentiveLedgerEntry.find({ order: o._id }).lean();
const sum = (r) => r.reduce((a, x) => a + x.centi, 0) / 100;
const send = (s, body) => s.post('', { claimId: String(oid()), ...body });
const claimed = async (s, body) => (await send(s, body).expect(201)).body.claim;

describe('Order claims', () => {
  let admin; let head; let mktMember; let nevin; let asha; let support; let accounts;
  beforeAll(async () => {
    await dbHandler.connect();
    await IncentiveLedgerEntry.init();
    await OrderClaim.init();
  });
  beforeEach(async () => {
    await Promise.all([
      OrderClaim.deleteMany({}), Order.collection.deleteMany({}), IncentiveLedgerEntry.collection.deleteMany({}),
      mongoose.connection.db.collection('payments').deleteMany({}),
    ]);
    admin = await makeUser('Owner', 'admin');
    head = await makeUser('Mkt Head', 'staff', { team: 'marketing', isHead: true, active: true });
    mktMember = await makeUser('Mkt Member', 'staff', { team: 'marketing', active: true });
    nevin = await makeUser('Nevin', 'staff', { team: 'sales', subRole: 'lead', active: true });
    asha = await makeUser('Asha', 'staff', { team: 'sales', subRole: 'executive', active: true });
    support = await makeUser('Support', 'staff', { team: 'sales', subRole: 'support', active: true });
    accounts = await makeUser('Accounts', 'staff', { team: 'accounts', active: true });
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  describe('who may do what', () => {
    test('GTM sellers send; the marketing head and the admin decide; nobody else does either', async () => {
      const can = async (s) => { const { canSubmit, canDecide } = (await s.get('/policy').expect(200)).body; return [canSubmit, canDecide]; };
      expect(await can(nevin)).toEqual([true, false]);
      expect(await can(asha)).toEqual([true, false]);
      expect(await can(head)).toEqual([false, true]);
      expect(await can(admin)).toEqual([false, true]);
      for (const s of [support, mktMember, accounts]) expect(await can(s)).toEqual([false, false]);
      for (const s of [support, head, admin, accounts]) await send(s, { note: 'mine' }).expect(403);
      await request(app).get(`${BASE}/policy`).expect(401);
    });

    test('a salesperson cannot decide, not even a colleague\'s claim, and sees only their own', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order) });
      for (const s of [nevin, asha, mktMember, accounts]) {
        await s.post(`/${c.id}/approve`, { orderId: id(order) }).expect(403);
        await s.post(`/${c.id}/reject`, { reason: 'because' }).expect(403);
        await s.post(`/${c.id}/orders`).expect(403);
        await s.get('').expect(403);
      }
      expect((await asha.get('/mine').expect(200)).body.claims).toEqual([]);
      expect((await nevin.get('/mine').expect(200)).body.claims).toHaveLength(1);
    });

    test('nobody approves their own claim', async () => {
      const order = await makeOrder();
      const own = await OrderClaim.create({ _id: oid(), submittedBy: head.user._id, submittedByName: 'Mkt Head', order: order._id });
      await head.post(`/${own._id}/approve`, { orderId: id(order) }).expect(403);
      await head.post(`/${own._id}/reject`, { reason: 'because' }).expect(403);
      expect((await head.get('').expect(200)).body.waitingCount).toBe(0);
    });
  });

  describe('sending a claim', () => {
    test('every field is optional, but a completely empty form is refused', async () => {
      await send(nevin, {}).expect(400);
      await send(nevin, { customerName: '  ', note: '\n' }).expect(400);
      for (const body of [{ customerName: 'Ravi' }, { customerPhone: '+91 98123 45678' }, { customerEmail: 'a@b.in' }, { orderRef: 'not sure' }, { note: 'He called at noon' }]) {
        expect((await claimed(nevin, body)).status).toBe('waiting');
      }
    });

    test('a wrong phone or email is explained; objects are not accepted as text', async () => {
      await send(nevin, { customerPhone: '12345' }).expect(400);
      await send(nevin, { customerEmail: 'nope' }).expect(400);
      await send(nevin, { customerName: { $gt: '' } }).expect(400);
      await nevin.post('', { note: 'x' }).expect(400); // no claimId
    });

    test('finds the order by every way its number is written, and by phone', async () => {
      const order = await makeOrder();
      const old = await makeOrder({ wpId: 54321, shippingAddress: { ...order.toObject().shippingAddress, phone: '+919800000001' } });
      for (const orderRef of [tail(order), `#${tail(order)}`, `AB-${tail(order)}`, `ab ${tail(order).toLowerCase()}`, id(order)]) {
        const { body } = await nevin.post('/match', { orderRef }).expect(200);
        expect(body).toMatchObject({ by: 'order', orders: [{ id: id(order), customer: 'Ravi', block: null }] });
        expect(JSON.stringify(body)).not.toMatch(/9812345678|ravi@example|1 Road/);
      }
      expect((await nevin.post('/match', { orderRef: '#54321' })).body.orders[0].id).toBe(id(old));
      expect((await nevin.post('/match', { phone: '98123 45678' })).body).toMatchObject({ by: 'phone', orders: [{ id: id(order) }] });
      expect((await nevin.post('/match', { phone: '09800000001' })).body.orders[0].id).toBe(id(old));
      expect((await nevin.post('/match', { orderRef: 'DEADBEEF', phone: '9000000000' })).body).toMatchObject({ by: null, orders: [] });
      await head.post('/match', { orderRef: tail(order) }).expect(403);
    });

    // The short number is the end of the order's id, so about 1 in 256 starts with AB itself.
    test('finds an order whose own number starts with AB, with or without the prefix', async () => {
      const order = await makeOrder({ _id: new mongoose.Types.ObjectId('6956f0a1c2d3e4f5abfdcbf9') });
      for (const orderRef of ['ABFDCBF9', 'abfdcbf9', '#ABFDCBF9', 'AB-ABFDCBF9', 'ABABFDCBF9', 'ab abfdcbf9', id(order), `AB-${id(order)}`]) {
        const { body } = await nevin.post('/match', { orderRef }).expect(200);
        expect({ orderRef, by: body.by, ids: body.orders.map((o) => o.id) }).toEqual({ orderRef, by: 'order', ids: [id(order)] });
      }
    });

    test('an old website number is still found with the AB prefix', async () => {
      const five = await makeOrder({ wpId: 54321 });
      const six = await makeOrder({ wpId: 123456 });
      for (const [orderRef, o] of [['54321', five], ['AB-54321', five], ['AB54321', five], ['AB-123456', six], ['ab 123456', six]]) {
        const { body } = await nevin.post('/match', { orderRef }).expect(200);
        expect({ orderRef, ids: body.orders.map((x) => x.id) }).toEqual({ orderRef, ids: [id(o)] });
      }
    });

    test('an order ID links the order; no match, or only a phone, is accepted without one', async () => {
      const order = await makeOrder();
      expect((await claimed(nevin, { orderRef: tail(order) })).order.id).toBe(id(order));
      expect((await claimed(asha, { orderRef: 'DEADBEEF' })).order).toBeNull();
      expect((await claimed(asha, { customerPhone: '9812345678' })).order).toBeNull();
      expect((await claimed(asha, { customerPhone: '9812345678', orderId: id(order) })).order.id).toBe(id(order));
    });

    test('an order that does not match the typed details cannot be slipped in', async () => {
      const order = await makeOrder();
      await send(nevin, { customerName: 'Ravi', orderId: id(order) }).expect(409);
    });

    test('a double click or a retry is one claim', async () => {
      const claimId = String(oid());
      const res = await Promise.all([1, 2, 3].map(() => nevin.post('', { claimId, customerName: 'Ravi' })));
      expect(res.map((r) => r.status).sort()).toEqual([200, 200, 201]);
      expect(await OrderClaim.countDocuments()).toBe(1);
      await asha.post('', { claimId, customerName: 'Other' }).expect(409); // someone else's id leaks nothing
    });

    test('the same order twice, or an order already mine, is refused', async () => {
      const order = await makeOrder();
      await claimed(nevin, { orderRef: tail(order) });
      await send(nevin, { orderRef: tail(order) }).expect(409);
      const mine = await makeOrder({ salesUser: nevin.user._id });
      await send(nevin, { orderRef: tail(mine) }).expect(409);
    });
  });

  describe('approving', () => {
    test('credits the order, adds the ledger\'s own points once, and shows them to the salesperson', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order), customerPhone: '9812345678' });
      expect(await rows(order)).toHaveLength(0); // nothing before approval
      const { orders: [offer] } = (await head.post(`/${c.id}/orders`).expect(200)).body;
      expect(offer).toMatchObject({ id: id(order), phoneMatches: true, block: null, estimate: { paymentChecked: true } });
      expect(await rows(order)).toHaveLength(0); // the estimate saves nothing

      const { body } = await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(200);
      expect(body).toMatchObject({ changed: true, claim: { status: 'approved', points: offer.estimate.points, decidedByName: 'Mkt Head' } });
      expect(offer.estimate.points).toBeGreaterThan(0);

      const saved = await Order.findById(order._id).lean();
      expect(String(saved.salesUser)).toBe(id(nevin.user));
      expect(saved.salesAttribution).toHaveLength(1);
      expect(saved.salesAttribution[0]).toMatchObject({ byName: 'Mkt Head', toName: 'Nevin', changeId: `claim:${c.id}` });
      expect(saved.totalAmount).toBe(40000);

      // The same points as an order the salesperson sold in the panel.
      const sold = await makeOrder({ salesUser: asha.user._id });
      await processOrderById(sold._id);
      expect(sum(await rows(sold))).toBe(body.claim.points);

      // The sweep and a second click add nothing.
      const before = await rows(order);
      await runSweep({ log: { error: () => {} } });
      expect((await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(200)).body.changed).toBe(false);
      expect(await rows(order)).toHaveLength(before.length);
      expect((await nevin.get('/mine')).body.claims[0]).toMatchObject({ status: 'approved', points: body.claim.points });
    });

    test('a double click and a race with reject both end in one decision', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order) });
      const res = await Promise.all([1, 2].map(() => head.post(`/${c.id}/approve`, { orderId: id(order) })));
      expect(res.map((r) => r.status)).toEqual([200, 200]);
      expect((await Order.findById(order._id).lean()).salesAttribution).toHaveLength(1);

      const other = await makeOrder();
      const d = await claimed(nevin, { orderRef: tail(other) });
      await Promise.all([head.post(`/${d.id}/approve`, { orderId: id(other) }), admin.post(`/${d.id}/reject`, { reason: 'Not his' })]);
      const [claim, o] = await Promise.all([OrderClaim.findById(d.id).lean(), Order.findById(other._id).lean()]);
      expect(claim.status !== 'waiting').toBe(true);
      expect(!!o.salesUser).toBe(claim.status === 'approved'); // the two never disagree
    });

    // Found by a red CI run: the second click read the claim as waiting, then read the
    // order after the first click had credited it, and was told "already credited".
    test('the second click of a double click gets the same answer even when it reads in between', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order) });

      // Hold the second click right after it has read the claim as still waiting.
      const real = OrderClaim.findById.bind(OrderClaim);
      let sawWaiting; let release;
      const read = new Promise((resolve) => { sawWaiting = resolve; });
      const firstDone = new Promise((resolve) => { release = resolve; });
      const spy = jest.spyOn(OrderClaim, 'findById').mockImplementationOnce((claimId) => ({
        session: () => ({
          lean: async () => {
            const claim = await real(claimId).lean();
            sawWaiting(claim.status);
            await firstDone;
            return claim;
          },
        }),
      }));
      try {
        const second = head.post(`/${c.id}/approve`, { orderId: id(order) }).then((r) => r);
        expect(await read).toBe('waiting');
        const first = await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(200);
        const points = await rows(order);
        release();
        const late = await second;
        expect(late.status).toBe(200);
        expect([first.body.changed, late.body.changed]).toEqual([true, false]);
        expect(late.body.claim).toMatchObject({ status: 'approved', points: first.body.claim.points });
        expect((await Order.findById(order._id).lean()).salesAttribution).toHaveLength(1);
        expect(points.length).toBeGreaterThan(0);
        expect(await rows(order)).toHaveLength(points.length); // credited once
      } finally {
        release();
        spy.mockRestore();
      }
    });

    test('an order credited to the same salesperson another way still refuses the waiting claim', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order) });
      await Order.updateOne({ _id: order._id }, { salesUser: nevin.user._id });
      const res = await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(409);
      expect(res.body.message).toMatch(/already credited to this salesperson/);
      expect((await OrderClaim.findById(c.id).lean()).status).toBe('waiting');
    });

    test('two salespeople, one order: both shown, only one credited', async () => {
      const order = await makeOrder();
      const a = await claimed(nevin, { orderRef: tail(order) });
      const b = await claimed(asha, { orderRef: tail(order) });
      const list = (await head.get('?status=waiting').expect(200)).body;
      expect(list.waitingCount).toBe(2);
      expect(list.claims.find((c) => c.id === a.id).alsoClaimedBy).toEqual(['Asha']);
      const res = await Promise.all([a, b].map((c) => head.post(`/${c.id}/approve`, { orderId: id(order) })));
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
      const loser = res[0].status === 409 ? a : b;
      expect((await OrderClaim.findById(loser.id).lean()).status).toBe('waiting');
      expect(new Set((await rows(order)).map((r) => r.earnerKey)).size).toBe(1);
      const left = (await head.get('?status=waiting')).body.claims[0];
      expect(left.order.block).toMatchObject({ code: 'credited' });
      expect((await head.post(`/${loser.id}/reject`, { reason: 'The other person took the call' }).expect(200)).body.claim.status).toBe('rejected');
    });

    test('an order that cannot earn is refused with the reason', async () => {
      const cases = [
        [{ salesUser: asha.user._id }, {}, /already credited to Asha/],
        [{ status: 'cancelled' }, {}, /cancelled/],
        [{ paymentStatus: 'refunded' }, {}, /refunded/],
        [{}, { paid: false }, /not paid yet/],
        [{ source: 'offline' }, {}, /not a website order/],
      ];
      for (const [over, opts, text] of cases) {
        const order = await makeOrder(over, opts);
        const c = await claimed(nevin, { orderRef: tail(order) }); // still accepted as a claim
        const { orders: [offer] } = (await head.post(`/${c.id}/orders`)).body;
        expect(offer.block.text).toMatch(text);
        expect(offer.estimate).toBeNull();
        const res = await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(409);
        expect(res.body.message).toMatch(text);
        expect((await OrderClaim.findById(c.id).lean()).status).toBe('waiting');
        expect(await rows(order)).toHaveLength(0);
      }
    });

    test('an unpaid order can be approved once it is paid', async () => {
      const order = await makeOrder({}, { paid: false });
      const c = await claimed(nevin, { orderRef: tail(order) });
      await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(409);
      await Order.updateOne({ _id: order._id }, { paymentStatus: 'paid', paidAt: new Date() });
      await mongoose.connection.db.collection('payments').insertOne({ order: order._id, amount: 40000, paymentGateway: 'razorpay', gatewayPaymentId: `pay_${oid()}`, status: 'completed', createdAt: new Date() });
      expect((await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(200)).body.claim.points).toBeGreaterThan(0);
    });

    test('a claim without an order: the head finds and links it; no order, no approval', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { customerName: 'Ravi' });
      expect((await head.post(`/${c.id}/orders`)).body.orders).toEqual([]);
      await head.post(`/${c.id}/approve`, {}).expect(400);
      expect((await head.post(`/${c.id}/orders`, { search: tail(order) })).body.orders[0].id).toBe(id(order));
      expect((await head.post(`/${c.id}/orders`, { search: '9812345678' })).body.orders[0].id).toBe(id(order));
      expect((await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(200)).body.claim).toMatchObject({ status: 'approved', order: { id: id(order) } });
    });

    test('someone who left GTM is not credited', async () => {
      const order = await makeOrder();
      const c = await claimed(asha, { orderRef: tail(order) });
      await User.updateOne({ _id: asha.user._id }, { 'staff.active': false });
      await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(409);
      await User.updateOne({ _id: asha.user._id }, { 'staff.active': true });
      expect((await Order.findById(order._id).lean()).salesUser).toBeNull();
    });

    test('a later refund, and a cheaper product, lower the points like any other sale', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order) });
      const full = (await head.post(`/${c.id}/approve`, { orderId: id(order) })).body.claim.points;
      const shown = async () => (await nevin.get('/mine')).body.claims[0].points;

      await Order.collection.updateOne({ _id: order._id }, {
        $set: { priceCorrections: [{ _id: oid(), sequence: 1, lineId: order.items[0]._id, units: 1, amountPaise: 1000000, reason: 'product_changed', status: 'paid', paidAt: new Date() }] },
      });
      await processOrderById(order._id);
      const cheaper = await shown();
      expect(cheaper).toBeLessThan(full);
      expect(cheaper).toBeGreaterThan(0);

      await Order.collection.updateOne({ _id: order._id }, { $set: { paymentStatus: 'refunded' } });
      await processOrderById(order._id);
      expect(await shown()).toBe(0);
    });

    test('moved to someone else afterwards with "Sold by": the claim says so', async () => {
      const order = await makeOrder();
      const c = await claimed(nevin, { orderRef: tail(order) });
      await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(200);
      await Order.updateOne({ _id: order._id }, { salesUser: asha.user._id });
      await processOrderById(order._id);
      expect((await nevin.get('/mine')).body.claims[0]).toMatchObject({ movedTo: 'Asha', points: 0 });
    });
  });

  test('rejecting needs a reason, the salesperson sees it, and may send again', async () => {
    const order = await makeOrder();
    const c = await claimed(nevin, { orderRef: tail(order) });
    await head.post(`/${c.id}/reject`, { reason: ' ' }).expect(400);
    await head.post(`/${c.id}/reject`, { reason: 'Customer says nobody called' }).expect(200);
    expect((await nevin.get('/mine?status=rejected')).body.claims[0]).toMatchObject({ status: 'rejected', reason: 'Customer says nobody called', points: null });
    await head.post(`/${c.id}/approve`, { orderId: id(order) }).expect(409); // final
    await claimed(nevin, { orderRef: tail(order) });
  });

  test('lists are pages of a cursor, newest first', async () => {
    for (let i = 0; i < 5; i += 1) await claimed(nevin, { customerName: `C${i}` });
    const one = (await head.get('?limit=3').expect(200)).body;
    const two = (await head.get(`?limit=3&cursor=${one.nextCursor}`).expect(200)).body;
    expect([...one.claims, ...two.claims].map((c) => c.customerName)).toEqual(['C4', 'C3', 'C2', 'C1', 'C0']);
    expect(two.nextCursor).toBeNull();
    await head.get('?cursor=bad').expect(400);
    await head.get('?status=bad').expect(400);
  });
});
