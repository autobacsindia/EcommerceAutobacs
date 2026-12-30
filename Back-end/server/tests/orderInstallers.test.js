/**
 * "Customer needs an installer" over HTTP: real auth, CSRF and the real order
 * rules. Who may mark, who may record, double submits, two people at once, the
 * Operations list, the row markers, and that the order itself is never touched.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const mockQueue = { add: jest.fn(() => Promise.resolve({})) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: jest.fn(), closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Installer } = await import('../models/Installer.js');
const { default: OrderInstallerRequest } = await import('../models/OrderInstallerRequest.js');
const { default: orderInstallerRepository } = await import('../repositories/orderInstallerRepository.js');
const { orderInstallerSource } = await import('../services/hotSoup/sources.js');
const { loadHotSoupConfig } = await import('../config/hotSoup.js');
const { resolveOwner } = await import('../services/followUp/people.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const hash = await bcrypt.hash(PW, 4);
const csrfFrom = (res) => (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
let n = 0;
const make = async (role, staff) => {
  n += 1;
  const email = `oi${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, role, staff, phone: '9876543210', passwordHash: hash });
  return { user, ...(await signIn(email)) };
};
const team = (name, extra = {}) => make('staff', { team: name, isHead: false, active: true, ...extra });

let customer;
const makeOrder = (extra = {}, itemId = new mongoose.Types.ObjectId()) => Order.create({
  user: customer._id,
  items: [{ _id: itemId, product: new mongoose.Types.ObjectId(), name: 'Roof rack', quantity: 1, price: 5000 }],
  shippingAddress: { fullName: 'Made Up Customer', phone: '9000000001', addressLine1: '1 Test Road', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India' },
  subtotal: 5000, totalAmount: 5000, status: 'processing', paymentStatus: 'paid', paidAt: new Date(),
  workflow: { enteredAt: new Date(), open: true, lines: [{ itemId }] },
  ...extra,
});
const at = (o, rest = '') => `/staff/order-installers/${o._id}${rest}`;
const LIST = '/staff/order-installers';
const FOUND = { status: 'found', name: 'Ravi Auto Works', phone: '98470 12345', place: 'Edappally, Kochi', date: '2027-01-04', note: 'Two hours' };

describe('Installer needed', () => {
  let ops; let procurement; let accounts; let seller;

  beforeAll(() => dbHandler.connect());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(() => dbHandler.clearDatabase());
  beforeEach(async () => {
    customer = await User.create({ name: 'Made Up Customer', email: `c${++n}@autobacs.test`, role: 'customer', phone: '9000000001', passwordHash: hash });
    [ops, procurement, accounts, seller] = await Promise.all([
      team('operations'), team('procurement'), team('accounts'), team('sales', { gtmRole: 'lead' }),
    ]);
  });

  describe('marking an order', () => {
    it('nothing marked: an empty answer that offers the mark', async () => {
      const res = await procurement.get(at(await makeOrder()));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.body.installer).toMatchObject({ request: null, rev: 0, history: [], can: { mark: true, editNote: false, remove: false, record: false } });
    });

    it('every team that can open the order may mark it, and everyone on it sees who and when', async () => {
      const marketing = await team('marketing');
      const admin = await make('admin');
      for (const who of [procurement, accounts, ops, marketing, admin]) {
        const order = await makeOrder();
        const res = await who.post(at(order), { note: 'Wants it fitted at home' });
        expect(res.status).toBe(200);
        expect(res.body.installer.request).toMatchObject({ status: 'needed', statusLabel: 'Installer needed', note: 'Wants it fitted at home', neededBy: who.user.name });
        const seen = await accounts.get(at(order));
        expect(seen.body.installer.history).toEqual([expect.objectContaining({ by: who.user.name, note: 'Wants it fitted at home' })]);
        expect(Date.parse(seen.body.installer.request.neededAt)).toBeGreaterThan(Date.now() - 60_000);
      }
    });

    it('a seller marks their own order, never a colleague\'s (it answers "not found")', async () => {
      const other = await team('sales', { gtmRole: 'lead' });
      const order = await makeOrder({ salesUser: seller.user._id, source: 'offline' });
      expect((await other.post(at(order))).status).toBe(404);
      expect((await other.get(at(order))).status).toBe(404);
      expect((await seller.post(at(order))).status).toBe(200);
    });

    it('teams with no orders, customers and signed-out visitors are refused', async () => {
      const order = await makeOrder();
      const hr = await team('hr');
      const shopper = await make('customer');
      expect((await hr.post(at(order))).status).toBe(404);
      expect((await shopper.post(at(order))).status).toBe(403);
      expect((await request(app).get(`${BASE}${at(order)}`)).status).toBe(401);
      expect(await OrderInstallerRequest.countDocuments()).toBe(0);
    });

    it('the same tap twice, even at the same moment, is one mark', async () => {
      const order = await makeOrder();
      const both = await Promise.all([procurement.post(at(order), { note: 'Fit it' }), procurement.post(at(order), { note: 'Fit it' })]);
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      const saved = await OrderInstallerRequest.find().lean();
      expect(saved).toHaveLength(1);
      expect(saved[0].history).toHaveLength(1);
    });

    it('a second person\'s different note never replaces the first', async () => {
      const order = await makeOrder();
      await procurement.post(at(order), { note: 'First words' });
      const res = await accounts.post(at(order), { note: 'Other words' });
      expect(res.status).toBe(409);
      expect(res.body.message).toContain(procurement.user.name);
      expect((await accounts.post(at(order))).body.installer.request.note).toBe('First words');
    });

    it('a cancelled order, an unknown order, a bad id and a long note', async () => {
      const gone = await makeOrder({ status: 'cancelled' });
      expect((await procurement.post(at(gone))).status).toBe(409);
      expect((await procurement.post(at({ _id: new mongoose.Types.ObjectId() }))).status).toBe(404);
      expect((await procurement.post(at({ _id: 'nope' }))).status).toBe(404);
      expect((await procurement.post(at(await makeOrder()), { note: 'x'.repeat(501) })).status).toBe(400);
      expect((await procurement.post(at(await makeOrder()), { note: { $gt: '' } })).body.installer.request.note).toBe('');
    });
  });

  describe('correcting and taking it off', () => {
    it('anyone on the order corrects the note; an old copy is refused', async () => {
      const order = await makeOrder();
      await procurement.post(at(order), { note: 'Front rack' });
      const ok = await accounts.put(at(order, '/note'), { note: 'Rear rack', rev: 1 });
      expect(ok.body.installer).toMatchObject({ rev: 2, request: { note: 'Rear rack' } });
      expect((await procurement.put(at(order, '/note'), { note: 'Side rack', rev: 1 })).status).toBe(409);
      // The same correction sent twice is one change.
      expect((await accounts.put(at(order, '/note'), { note: 'Rear rack', rev: 1 })).body.installer.history).toHaveLength(2);
      expect((await accounts.put(at(order, '/note'), { note: 'No rev' })).status).toBe(400);
    });

    it('taking it off keeps the history, and it can be marked again from a clean start', async () => {
      const order = await makeOrder();
      await procurement.post(at(order), { note: 'Wrong order' });
      const off = await accounts.post(at(order, '/remove'), { rev: 1, reason: 'Customer fits it himself' });
      expect(off.body.installer).toMatchObject({ request: null, can: { mark: true } });
      expect(off.body.installer.history[0]).toMatchObject({ by: accounts.user.name, note: 'Customer fits it himself' });
      expect((await accounts.post(at(order, '/remove'), { rev: 1 })).status).toBe(200); // twice: already off
      const again = await procurement.post(at(order), { note: 'Now he wants it' });
      expect(again.body.installer.request).toMatchObject({ status: 'needed', note: 'Now he wants it', installer: null });
      expect(again.body.installer.history).toHaveLength(3);
    });

    it('once Operations has found someone, only Operations or the admin takes it off', async () => {
      const order = await makeOrder();
      await procurement.post(at(order));
      await ops.put(at(order, '/details'), { ...FOUND, rev: 1 });
      expect((await procurement.get(at(order))).body.installer.can.remove).toBe(false);
      expect((await procurement.post(at(order, '/remove'), { rev: 2 })).status).toBe(403);
      expect((await ops.post(at(order, '/remove'), { rev: 2 })).body.installer.request).toBeNull();
    });
  });

  describe('Operations records the installer', () => {
    let order;
    beforeEach(async () => { order = await makeOrder(); await procurement.post(at(order), { note: 'At home' }); });

    it('found → everyone on the order sees the details → done', async () => {
      const res = await ops.put(at(order, '/details'), { ...FOUND, rev: 1 });
      expect(res.status).toBe(200);
      const seen = (await procurement.get(at(order))).body.installer;
      expect(seen.request).toMatchObject({
        status: 'found', statusLabel: 'Installer found', operationsNote: 'Two hours', note: 'At home',
        installer: { name: 'Ravi Auto Works', phone: '+919847012345', place: 'Edappally, Kochi', date: '2027-01-04' },
      });
      expect(seen.can.record).toBe(false);
      expect(seen.history[0]).toMatchObject({ by: ops.user.name, team: 'operations', action: 'Installer found' });
      const done = await ops.put(at(order, '/details'), { ...FOUND, status: 'done', rev: 2 });
      expect(done.body.installer.request).toMatchObject({ status: 'done', statusLabel: 'Fitting done' });
    });

    it('no other team may record one', async () => {
      for (const who of [procurement, accounts]) {
        expect((await who.put(at(order, '/details'), { ...FOUND, rev: 1 })).status).toBe(403);
      }
      const admin = await make('admin');
      expect((await admin.put(at(order, '/details'), { ...FOUND, rev: 1 })).status).toBe(200);
    });

    it('only the name is required; a wrong phone, date or status is refused and nothing is saved', async () => {
      const bad = (body) => ops.put(at(order, '/details'), { rev: 1, ...body });
      expect((await bad({ status: 'found' })).body.message).toMatch(/name/);
      expect((await bad({ status: 'found', name: 'R', phone: '12' })).body.message).toMatch(/phone/);
      expect((await bad({ status: 'found', name: 'R', date: '2027-02-31' })).status).toBe(400);
      expect((await bad({ status: 'found', name: 'R', date: '0027-02-01' })).status).toBe(400);
      expect((await bad({ status: 'removed', name: 'R' })).status).toBe(400);
      expect((await bad({ status: 'found', name: 'R', installerId: String(new mongoose.Types.ObjectId()) })).status).toBe(400);
      expect((await OrderInstallerRequest.findById(order._id).lean()).rev).toBe(1);
      expect((await bad({ status: 'found', name: 'R' })).status).toBe(200);
    });

    it('picked from the installer list: linked, and kept as it was when the list changes', async () => {
      const known = await Installer.create({ name: 'Listed Garage', slug: 'listed-garage', lat: 9.9, lng: 76.2, phone: '+919847000000' });
      await ops.put(at(order, '/details'), { status: 'found', name: known.name, phone: known.phone, installerId: String(known._id), rev: 1 });
      await Installer.updateOne({ _id: known._id }, { name: 'Renamed Garage' });
      const { installer } = (await seen()).request;
      expect(installer).toMatchObject({ installerId: String(known._id), name: 'Listed Garage' });
      async function seen() { return (await procurement.get(at(order))).body.installer; }
    });

    it('saved twice at the same moment is one change; two different saves, one wins', async () => {
      const same = await Promise.all([1, 2].map(() => ops.put(at(order, '/details'), { ...FOUND, rev: 1 })));
      expect(same.map((r) => r.status)).toEqual([200, 200]);
      expect((await OrderInstallerRequest.findById(order._id).lean())).toMatchObject({ rev: 2, history: { length: 2 } });
      const clash = await Promise.all(['A', 'B'].map((name) => ops.put(at(order, '/details'), { ...FOUND, name, rev: 2 })));
      expect(clash.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('the installer falls through: back to looking, the old name stays in the history only', async () => {
      await ops.put(at(order, '/details'), { ...FOUND, rev: 1 });
      const res = await ops.put(at(order, '/details'), { status: 'needed', name: 'ignored', note: 'He is away', rev: 2 });
      expect(res.body.installer.request).toMatchObject({ status: 'needed', installer: null, operationsNote: 'He is away' });
      expect(res.body.installer.history[0].action).toBe('Looking for an installer again');
      expect(res.body.installer.history[1].note).toContain('Ravi Auto Works');
    });

    it('nothing to record on an order nobody marked', async () => {
      expect((await ops.put(at(await makeOrder(), '/details'), { ...FOUND, rev: 1 })).status).toBe(409);
    });
  });

  describe('the Operations list', () => {
    it('is for Operations and the admin only, and empty at first', async () => {
      for (const who of [procurement, accounts, seller]) expect((await who.get(LIST)).status).toBe(403);
      expect((await ops.get(LIST)).body).toMatchObject({ requests: [], nextCursor: null });
      expect((await (await make('admin')).get(LIST)).status).toBe(200);
    });

    it('splits by status, finds by customer, and leaves out unpaid, cancelled, removed and deleted orders', async () => {
      const [waiting, found, removed, cancelled, unpaid, deleted] = await Promise.all([
        makeOrder(), makeOrder({ shippingAddress: { fullName: 'Asha Test', phone: '9000000002', addressLine1: '2', city: 'Thrissur', state: 'Kerala', postalCode: '680001', country: 'India' } }),
        makeOrder(), makeOrder(),
        makeOrder({ salesUser: seller.user._id, source: 'offline', status: 'awaiting_payment', paymentStatus: 'pending', paidAt: undefined, workflow: undefined }),
        makeOrder(),
      ]);
      for (const o of [waiting, found, removed, cancelled, deleted]) await procurement.post(at(o));
      const early = await seller.post(at(unpaid), { note: 'Wants fitting' });
      expect(early.body.installer.waitingForPayment).toBe(true);
      await ops.put(at(found, '/details'), { ...FOUND, rev: 1 });
      await procurement.post(at(removed, '/remove'), { rev: 1 });
      await Order.updateOne({ _id: cancelled._id }, { status: 'cancelled' });
      await Order.deleteOne({ _id: deleted._id });

      const ids = async (qs) => (await ops.get(`${LIST}?${qs}`)).body.requests.map((r) => r.id);
      expect(await ids('status=needed')).toEqual([String(waiting._id)]);
      expect(await ids('status=found')).toEqual([String(found._id)]);
      expect((await ids('')).sort()).toEqual([String(waiting._id), String(found._id)].sort());
      expect(await ids('q=asha%20thrissur')).toEqual([String(found._id)]);
      expect(await ids('q=ravi')).toEqual([String(found._id)]);
      expect(await ids('q=nobody')).toEqual([]);

      // Paid now: it reaches Operations.
      await Order.updateOne({ _id: unpaid._id }, { status: 'processing', paymentStatus: 'paid' });
      expect(await ids('status=needed')).toContain(String(unpaid._id));
    });

    it('pages without repeating or missing an order', async () => {
      const orders = await Promise.all(Array.from({ length: 60 }, () => makeOrder()));
      const sameMoment = new Date();
      await OrderInstallerRequest.insertMany(orders.map((o) => ({ _id: o._id, status: 'needed', neededAt: sameMoment, neededBy: ops.user._id })));
      const seen = [];
      let cursor = '';
      do {
        const { body } = await ops.get(`${LIST}?status=needed&cursor=${cursor}`);
        expect(body.requests.length).toBeLessThanOrEqual(25);
        seen.push(...body.requests.map((r) => r.id));
        cursor = body.nextCursor;
      } while (cursor);
      expect(seen).toHaveLength(60);
      expect(new Set(seen).size).toBe(60);
    });
  });

  it('shows on the order lists, and a failed read of the markers never hides an order', async () => {
    const order = await makeOrder();
    const plain = await makeOrder();
    await procurement.post(at(order));
    const markOf = async (who, url) => new Map((await who.get(url)).body.orders.map((o) => [o.id, o.installer]));
    for (const [who, url] of [[ops, '/staff/orders/paid'], [procurement, '/staff/work?queue=procurement']]) {
      const marks = await markOf(who, url);
      expect(marks.get(String(order._id))).toBe('needed');
      expect(marks.get(String(plain._id))).toBeNull();
    }
    const broken = jest.spyOn(orderInstallerRepository, 'statusForOrders').mockRejectedValue(new Error('down'));
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await markOf(ops, '/staff/orders/paid')).size).toBe(2);
    broken.mockRestore(); quiet.mockRestore();
  });

  it('never touches the order, sends nothing, and the customer never sees it', async () => {
    const order = await makeOrder();
    const before = await Order.collection.findOne({ _id: order._id });
    mockQueue.add.mockClear();
    await procurement.post(at(order), { note: 'Secret staff note' });
    await ops.put(at(order, '/details'), { ...FOUND, rev: 1 });
    await ops.put(at(order, '/details'), { ...FOUND, status: 'done', rev: 2 });
    expect(await Order.collection.findOne({ _id: order._id })).toEqual(before);
    expect(mockQueue.add).not.toHaveBeenCalled();
    const mine = await (await signIn(customer.email)).get(`/orders/${order._id}`);
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.body)).not.toMatch(/Secret staff note|Ravi Auto Works/);
  });

  describe('whose job it is (hot soup)', () => {
    const CFG = loadHotSoupConfig({});
    const stepsNow = async () => (await orderInstallerSource.page({ after: null, limit: 50, now: new Date(), cfg: CFG }))
      .flatMap((d) => orderInstallerSource.steps(d, CFG, new Date()));

    it('is Operations\' until one is found: the head, then the members, never an admin', async () => {
      const order = await makeOrder();
      await procurement.post(at(order));
      const [step] = await stepsNow();
      expect(step).toMatchObject({ stage: 'order_installer.find', team: 'operations', candidate: null, hrefTeam: `/team/orders/${order._id}` });
      const people = (heads, members) => ({ byId: () => null, headsOf: () => heads, membersOf: () => members, admins: [{ _id: 'boss', role: 'admin' }] });
      const head = { _id: 'h', name: 'Head', role: 'staff', staff: { team: 'operations', isHead: true, active: true } };
      expect(resolveOwner(step, people([head], []))).toMatchObject({ source: 'team_head' });
      expect(resolveOwner(step, people([], [ops.user]))).toMatchObject({ source: 'team' });
      expect(resolveOwner(step, people([], []))).toMatchObject({ source: 'unassigned' });
      await ops.put(at(order, '/details'), { ...FOUND, rev: 1 });
      expect(await stepsNow()).toEqual([]);
    });

    it('is nobody\'s while the order is unpaid or after it is cancelled', async () => {
      const unpaid = await makeOrder({ salesUser: seller.user._id, source: 'offline', status: 'awaiting_payment', paymentStatus: 'pending', paidAt: undefined, workflow: undefined });
      const cancelled = await makeOrder();
      await seller.post(at(unpaid));
      await procurement.post(at(cancelled));
      await Order.updateOne({ _id: cancelled._id }, { status: 'cancelled' });
      expect(await stepsNow()).toEqual([]);
    });
  });
});
