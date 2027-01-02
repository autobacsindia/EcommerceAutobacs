/**
 * The life cycle's garage stop over HTTP: an order marked for fitting goes to the garage
 * only when the garage has said yes to the customer's day and Operations has checked the
 * product. Who checks, who may let it go and why, what a new product or a new garage
 * undoes, when the reminder starts, and that orders from before keep the old rules.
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
const files = new Map();
jest.unstable_mockModule('../services/storage/privateUploads.js', () => {
  const api = {
    resourceTypeFor: () => 'image',
    putPrivateAsset: async ({ buffer, folder, basename }) => {
      const publicId = `${folder}/${basename}`;
      files.set(publicId, buffer);
      return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
    },
    deletePrivateAsset: async ({ publicId }) => { files.delete(publicId); },
    readPrivateAsset: async (ref) => files.get(ref.publicId),
  };
  return { ...api, default: api };
});

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: OrderInstallerRequest } = await import('../models/OrderInstallerRequest.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { istDay } = await import('../utils/parcelEta.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { orderInstallerSource } = await import('../services/hotSoup/sources.js');
const { loadHotSoupConfig } = await import('../config/hotSoup.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const hash = await bcrypt.hash(PW, 4);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(64, 1)]);
const day = (plus) => istDay(Date.now() + plus * 86_400_000);
const GOOD = { rightProduct: 'ok', noDamage: 'ok', nothingMissing: 'ok', packing: 'ok' };
const BAD = { ...GOOD, noDamage: 'problem' };

let n = 0;
const make = async (role, staff) => {
  n += 1;
  const email = `ij${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, role, staff, phone: '9876543210', passwordHash: hash });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] || '';
  return {
    user,
    get: (url) => agent.get(`${BASE}${url}`),
    send: (method, url, body = {}) => agent[method](`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    upload: (url, body, photos) => {
      const req = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(body)) req.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      photos.forEach((p, i) => req.attach('photo', p, `photo${i}.png`));
      return req;
    },
  };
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
const INSTALLER = { status: 'found', name: 'Ravi', phone: '9847012345', workshop: 'Ravi Auto Works', address: '4 Made Up Lane, Edappally', place: 'Workshop gate', note: '' };
/** The life cycle is on since an hour ago; the installer journey's own switch stays off. */
const switchOn = async (enabled = true) => {
  await FeatureFlag.findOneAndUpdate({ app: 'team-panel', key: 'life-cycle' }, { enabled, updatedAt: new Date(Date.now() - 3_600_000) }, { upsert: true, timestamps: false });
  await cacheService.delete(featureCacheKey('team-panel')); // as the switch page does
};


describe('Order life cycle: nothing goes to the garage unchecked', () => {
  let ops; let proc; let gtm; let head; let admin; let order;

  beforeAll(() => dbHandler.connect());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(() => { files.clear(); return dbHandler.clearDatabase(); });
  beforeEach(async () => {
    await switchOn();
    customer = await User.create({ name: 'Made Up Customer', email: `gc${++n}@autobacs.test`, role: 'customer', phone: '9000000001', passwordHash: hash });
    [ops, proc, gtm, head, admin] = await Promise.all([team('operations'), team('procurement'), team('sales', { gtmRole: 'lead' }), team('procurement', { isHead: true }), make('admin')]);
    order = await makeOrder();
  });

  const read = async (o = order) => (await admin.get(at(o))).body.installer;
  const step = async (who, name, body = {}, { photos = [], o = order } = {}) => {
    const payload = { rev: (await read(o)).rev, requestId: `req-${++n}-abcdef`, ...body };
    return photos.length ? who.upload(at(o, `/journey/${name}`), payload, photos) : who.send('post', at(o, `/journey/${name}`), payload);
  };
  const ok = async (...args) => {
    const res = await step(...args);
    expect([args[1], res.status, res.body.message]).toEqual([args[1], 200, undefined]);
    return res.body.installer;
  };
  const refused = async (status, words, ...args) => {
    const res = await step(...args);
    expect([res.status, res.body.message]).toEqual([status, expect.stringMatching(words)]);
  };
  const find = async (extra = {}) => {
    const res = await ops.send('put', at(order, '/details'), { ...INSTALLER, ...extra, rev: (await read()).rev });
    expect([res.status, res.body.message]).toEqual([200, undefined]);
    return res.body.installer;
  };
  const mark = (o = order) => ops.send('post', at(o), {});
  const confirmGarage = async () => {
    await find();
    await ok(gtm, 'customer', { date: day(2) });
    return ok(ops, 'agree', { date: day(2) });
  };
  const jobs = (i) => i.journey.waiting.map((w) => `${w.team}:${w.key}`);
  const arrive = (who = ops) => [who, 'arrived', { date: day(0) }];

  it('waits for the garage, the customer’s day and the check, then goes all the way', async () => {
    await mark();
    await refused(409, /Find the installer/, ...arrive());
    await find();
    await refused(409, /GTM has not confirmed/, ...arrive());
    await ok(gtm, 'customer', { date: day(2) });
    await refused(409, /Confirm the date with the garage/, ...arrive());
    await ok(ops, 'agree', { date: day(2) });
    await refused(409, /Check the product and add photos/, ...arrive());
    let i = await read();
    expect([i.journey.lifeCycle, i.journey.can.arrived, jobs(i)]).toEqual([true, false, ['operations:before']]);
    i = await ok(ops, 'before', { answers: GOOD }, { photos: [PNG] });
    expect(i.history[0].action).toBe('Checked when it reached us: good');
    expect(jobs(i)).toEqual(['operations:arrived']);
    await ok(...arrive());
    await ok(proc, 'after', { answers: GOOD }, { photos: [PNG] });
    await ok(ops, 'fitted', { date: day(0) });
    expect(jobs(await ok(ops, 'handover', { date: day(0) }))).toEqual([]);
  });

  it('Procurement covers the check; GTM cannot do it; nobody skips it from that form', async () => {
    await mark();
    await refused(403, /another team/, gtm, 'before', { answers: GOOD }, { photos: [PNG] });
    for (const who of [ops, head, admin]) await refused(403, /Check the product first/, who, 'before', { skipped: 'true', note: 'No time' });
    const i = await ok(proc, 'before', { answers: GOOD }, { photos: [PNG] });
    expect(i.journey.before.by).toBe(proc.user.name);
  });

  it('a check after the parcel left the supplier is not a late one', async () => {
    await mark();
    await Order.collection.updateOne({ _id: order._id }, { $set: { status: 'shipped' } });
    expect((await ok(ops, 'before', { answers: GOOD }, { photos: [PNG] })).journey.before.late).toBe(false);
  });

  it('damage on arrival stops it, tells GTM, and a replacement is checked again', async () => {
    await mark();
    await confirmGarage();
    let i = await ok(ops, 'before', { answers: BAD, note: 'Scratched lid' }, { photos: [PNG] });
    expect(i.journey.problem.points).toMatch(/when it reached us/);
    await refused(409, /Close the open problem/, ...arrive());
    await refused(409, /Close the open problem/, head, 'release', { note: 'Send it' });
    await new Promise((r) => { setTimeout(r, 300); });
    expect(await WorkspaceNotification.countDocuments({ user: gtm.user._id, body: /problem reported/i })).toBe(1);
    i = await ok(proc, 'resolve', { how: 'replaced', note: 'New one coming' });
    expect([i.journey.before, jobs(i)]).toEqual([null, ['operations:before']]);
    await refused(409, /Check the product and add photos/, ...arrive());
  });

  it('only a head or an admin lets it go, with a reason everyone reads', async () => {
    await mark();
    await find();
    for (const who of [ops, proc, gtm]) await refused(403, /another team/, who, 'release', { note: 'Please' });
    await refused(400, /Write why/, head, 'release', { note: ' ' });
    let i = await ok(head, 'release', { note: 'Supplier sent it straight to the garage' });
    expect(i.journey.release).toMatchObject({ by: head.user.name, note: 'Supplier sent it straight to the garage' });
    expect(i.history[0].action).toBe('Allowed the product to go to the garage');
    expect(jobs(i)).toEqual(['sales:customer', 'operations:arrived']);
    await refused(409, /Nothing is holding/, admin, 'release', { note: 'Again' });
    await ok(...arrive());
    // The garage check still happens, and the fitting still needs the customer's day.
    await ok(proc, 'after', { answers: GOOD }, { photos: [PNG] });
    await refused(409, /GTM has not confirmed/, ops, 'fitted', { date: day(0) });
    i = await read();
    expect(i.journey.release).not.toBeNull();
  });

  it('leave to send it was for that garage: another garage asks again', async () => {
    await mark();
    await find();
    await ok(admin, 'release', { note: 'Urgent' });
    const i = await find({ name: 'Suma', workshop: 'Suma Car Care', address: '9 Other Road' });
    expect(i.journey.release).toBeNull();
    await refused(409, /GTM has not confirmed/, ...arrive());
  });

  it('two people at once: one check is saved', async () => {
    await mark();
    const rev = (await read()).rev;
    const both = await Promise.all([ops, proc].map((who) => who.upload(at(order, '/journey/before'), { rev, requestId: `req-${++n}-abcdef`, answers: GOOD }, [PNG])));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(files.size).toBe(1);
  });

  it('an order from before the start date, or marked while it is off, keeps the old rules', async () => {
    const old = await makeOrder();
    await Order.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 3 * 3_600_000) } });
    await mark(old);
    expect((await read(old)).journey).toBeNull();
    await switchOn(false);
    await mark();
    expect((await read()).journey).toBeNull();
    expect((await OrderInstallerRequest.findById(order._id).lean()).lifeCycle).toBe(false);
  });

  it('turned off half way: the record keeps its rules, so nothing is lost', async () => {
    await mark();
    await confirmGarage();
    await switchOn(false);
    await refused(409, /Check the product and add photos/, ...arrive());
  });

  it('the check is asked for only once the goods can be here', async () => {
    await mark();
    const cfg = await loadHotSoupConfig();
    const stages = async () => (await orderInstallerSource.page({ after: null, limit: 50, now: new Date(), cfg })).flatMap((r) => orderInstallerSource.steps(r, cfg, new Date()));
    const keys = async () => (await stages()).map((s) => s.stage.replace('order_installer.', ''));
    const left = (at2, delivered) => Order.collection.updateOne({ _id: order._id }, { $set: { shipments: [{ _id: new mongoose.Types.ObjectId(), status: 'shipped', lines: [], shippedAt: at2, deliveredAt: delivered }] } });
    expect(await keys()).toEqual(expect.arrayContaining(['find', 'customer']));
    expect(await keys()).not.toContain('before');
    await left(new Date());
    expect(await keys()).not.toContain('before');
    await left(new Date(), new Date());
    const check = (await stages()).find((s) => s.stage === 'order_installer.before');
    expect(check).toMatchObject({ team: 'operations', acceptTeams: ['operations', 'procurement'] });
    await left(new Date(Date.now() - 4 * 86_400_000));
    expect(await keys()).toContain('before');
  });
});
