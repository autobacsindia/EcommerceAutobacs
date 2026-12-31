/**
 * The installer journey over HTTP: real sign-in, CSRF, order rules and photo uploads.
 * Who may do each step, every step that may not be skipped, what a change of date,
 * installer or a damaged product undoes, two people at once, the same form twice, and
 * that the order is never written. Storage is a fake; nothing leaves the machine.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';
import { officeHoursOn } from '../config/officeHours.js';

jest.setTimeout(120000);

const mockQueue = { add: jest.fn(() => Promise.resolve({})) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: jest.fn(), closeQueues: () => Promise.resolve(),
}));
const files = new Map();
let failStore = false;
jest.unstable_mockModule('../services/storage/privateUploads.js', () => {
  const api = {
    resourceTypeFor: () => 'image',
    putPrivateAsset: async ({ buffer, folder, basename }) => {
      if (failStore) throw new Error('storage down');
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
const { default: emailHandler } = await import('../services/emailHandler.js');
const { INSTALLER_EMAIL_JOB, emailInstallerDate } = await import('../services/installerJourney/customerMessage.js');
const { DEFAULT_WORDING } = await import('../utils/installerMessage.js');
const { stagesOf, pointsTo } = await import('../services/installerJourney/rules.js');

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
const LIST = '/staff/order-installers';
const INSTALLER = { status: 'found', name: 'Ravi', phone: '9847012345', workshop: 'Ravi Auto Works', address: '4 Made Up Lane, Edappally', place: 'Workshop gate', note: '' };
const switchOn = async (enabled = true, key = 'installer-journey') => {
  await FeatureFlag.findOneAndUpdate({ app: 'team-panel', key }, { enabled }, { upsert: true });
  await cacheService.delete(featureCacheKey('team-panel')); // as the switch page does
};

describe('Installer journey', () => {
  let ops; let proc; let gtm; let admin; let order;

  beforeAll(() => dbHandler.connect());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(() => { files.clear(); failStore = false; return dbHandler.clearDatabase(); });
  beforeEach(async () => {
    await switchOn();
    customer = await User.create({ name: 'Made Up Customer', email: `jc${++n}@autobacs.test`, role: 'customer', phone: '9000000001', passwordHash: hash });
    [ops, proc, gtm, admin] = await Promise.all([team('operations'), team('procurement'), team('sales', { gtmRole: 'lead' }), make('admin')]);
    order = await makeOrder();
  });

  const read = async (o = order) => (await admin.get(at(o))).body.installer;
  /** One step from the latest copy, with a fresh request id, as the screens send it. */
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
    const before = await OrderInstallerRequest.findById(order._id).lean();
    const res = await step(...args);
    expect([res.status, res.body.message]).toEqual([status, expect.stringMatching(words)]);
    expect(await OrderInstallerRequest.findById(order._id).lean()).toEqual(before);
  };
  const mark = (o = order) => ops.send('post', at(o), { note: 'Fit at a workshop' });
  const find = async (extra = {}, o = order) => {
    const res = await ops.send('put', at(o, '/details'), { ...INSTALLER, ...extra, rev: (await read(o)).rev });
    expect([res.status, res.body.message]).toEqual([200, undefined]);
    return res.body.installer;
  };
  const states = (i) => i.journey.stages.map((s) => s.state).join(' ');
  const jobs = (i) => i.journey.waiting.map((w) => `${w.team}:${w.key}`);
  const upToFrom = (last) => upTo(last, true);
  const upTo = async (last, marked = false) => {
    const DATE = day(2);
    const path = {
      mark: () => (marked ? null : mark()), find: () => find(), customer: () => ok(gtm, 'customer', { date: DATE }), agree: () => ok(ops, 'agree', { date: DATE }),
      before: () => ok(proc, 'before', { answers: GOOD }, { photos: [PNG] }), arrived: () => ok(ops, 'arrived', { date: day(0) }),
      after: () => ok(proc, 'after', { answers: GOOD }, { photos: [PNG] }), fitted: () => ok(ops, 'fitted', { date: day(0) }), handover: () => ok(ops, 'handover', { date: day(0) }),
    };
    for (const [name, run] of Object.entries(path)) {
      await run();
      if (name === last) break;
    }
    return read();
  };

  it('walks all ten stages, two teams working at once, and never writes the order', async () => {
    const before = await Order.collection.findOne({ _id: order._id });
    await mark();
    let i = await read();
    expect(i.journey.stages).toHaveLength(10);
    expect(states(i)).toBe('done now later now later later later later later later');
    expect(jobs(i)).toEqual(['operations:find', 'sales:customer', 'procurement:before']); // nobody waits for the other

    await ok(gtm, 'customer', { date: day(2), note: 'After 10 am' }); // GTM first, no installer yet
    i = await find();
    expect(states(i)).toBe('done done done done done now later now later later');
    i = await ok(ops, 'agree', { date: day(2) });
    expect(i.request.installer.date).toBe(day(2));
    await ok(proc, 'before', { answers: GOOD }, { photos: [PNG] });
    await ok(ops, 'arrived', { date: day(0) });
    i = await ok(proc, 'after', { answers: GOOD }, { photos: [PNG, PNG] });
    expect(states(i)).toBe('done done done done done done done done now later');
    expect(jobs(i)).toEqual(['operations:fitted']);
    i = await ok(ops, 'fitted', { date: day(0) });
    expect(i.request.status).toBe('done');
    i = await ok(ops, 'handover', { date: day(0), note: 'Customer collected it' });
    expect(states(i)).toBe(Array(10).fill('done').join(' '));
    expect(jobs(i)).toEqual([]);
    expect(i.history).toHaveLength(9);
    expect(i.history[0]).toMatchObject({ action: 'Vehicle delivered to the customer', by: ops.user.name, team: 'operations' });
    expect(await Order.collection.findOne({ _id: order._id })).toEqual(before);
    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  it('no date is agreed until the customer has somewhere to go', async () => {
    await mark();
    await find({ workshop: '', address: '', place: '' });
    await ok(gtm, 'customer', { date: day(2) });
    expect((await read()).journey.waiting[0]).toMatchObject({ key: 'find', text: 'Add the workshop’s address' });
    await refused(409, /address first/, ops, 'agree', { date: day(2) });
    await find();
    await ok(ops, 'agree', { date: day(2) });
  });

  it('no step can be skipped, whoever tries', async () => {
    await mark();
    await refused(409, /Find the installer first/, admin, 'agree', { date: day(2) });
    await refused(409, /Find the installer first/, admin, 'arrived');
    await refused(409, /delivered to the installer first/, admin, 'after', { answers: GOOD, note: 'x' });
    await refused(409, /Find the installer first/, admin, 'fitted');
    await refused(409, /installation as completed first/, admin, 'handover');
    await find();
    await refused(409, /GTM has not confirmed/, ops, 'agree', { date: day(2) });
    await ok(gtm, 'customer', { date: day(2) });
    await refused(409, /Confirm the date with the installer/, ops, 'fitted');
    await ok(ops, 'agree', { date: day(2) });
    await refused(409, /delivered to the installer first/, ops, 'fitted');
    await ok(ops, 'arrived');
    await refused(409, /Procurement has not checked/, ops, 'fitted');
    await refused(409, /check before dispatch first/, proc, 'after', { answers: GOOD, note: 'x' });
    // Too late to look before dispatch: only the reason can be written, even with a full checklist.
    await refused(400, /why the product was not checked/, proc, 'before', { answers: GOOD });
    await ok(proc, 'before', { note: 'It left before this list existed' });
    await ok(proc, 'after', { answers: GOOD, note: 'Installer confirmed on a call' });
    // The old form cannot jump to done either.
    const jump = await ops.send('put', at(order, '/details'), { ...INSTALLER, status: 'done', rev: (await read()).rev });
    expect(jump.status).toBe(409);
    await ok(ops, 'fitted');
  });

  it('each step belongs to its team', async () => {
    await upTo('find');
    const accounts = await team('accounts');
    for (const [who, name] of [[ops, 'customer'], [proc, 'customer'], [gtm, 'agree'], [proc, 'ask'], [ops, 'before'], [gtm, 'arrived'], [ops, 'after'], [proc, 'fitted'], [gtm, 'handover'], [accounts, 'customer'], [accounts, 'problem']]) {
      await refused(403, /another team/, who, name, { date: day(2) });
    }
    const seen = (await accounts.get(at(order))).body.installer.journey; // still sees all of it
    expect(seen.stages).toHaveLength(10);
    expect(Object.values(seen.can).some(Boolean)).toBe(false);
    expect((await read()).journey.waiting.some((w) => w.mine)).toBe(false); // admin is never handed a step
  });

  it('GTM: any member calls for an order nobody sold; a sold order stays with its seller and the head', async () => {
    expect((await gtm.get(at(order))).status).toBe(404); // not marked: not theirs
    await mark();
    expect((await gtm.get(at(order))).status).toBe(200);
    const [other, head] = await Promise.all([team('sales', { gtmRole: 'lead' }), team('sales', { isHead: true })]);
    const sold = await makeOrder({ salesUser: gtm.user._id, source: 'offline' });
    await mark(sold);
    expect((await other.get(at(sold))).status).toBe(404);
    expect((await step(other, 'customer', { date: day(2) }, { o: sold })).status).toBe(404);
    const ids = async (who) => (await who.get(`${LIST}?tab=mine`)).body.requests.map((r) => r.id).sort();
    expect(await ids(other)).toEqual([String(order._id)]);
    expect(await ids(gtm)).toEqual([String(order._id), String(sold._id)].sort());
    expect(await ids(head)).toEqual([String(order._id), String(sold._id)].sort());
    expect((await step(head, 'customer', { date: day(2) }, { o: sold })).status).toBe(200);
  });

  it('another customer date: the installer has to agree again; the same date keeps the agreement', async () => {
    await upTo('agree');
    let i = await ok(gtm, 'customer', { date: day(2), note: 'Confirmed again' });
    expect(i.journey.agreed).not.toBeNull();
    i = await ok(gtm, 'customer', { date: day(5) });
    expect(i.journey.agreed).toBeNull();
    expect(i.request.installer.date).toBe('');
    expect(i.history[0]).toMatchObject({ action: 'Customer changed the date', note: `${day(2)} → ${day(5)}` });
    await refused(409, /just changed/, ops, 'agree', { date: day(2) }); // the date still on an old screen
    await refused(400, /passed/, gtm, 'customer', { date: day(-1) });
    await refused(400, /real date/, gtm, 'customer', { date: '2027-02-31' });
  });

  it('the installer cannot make it: Operations asks for another date, with a reason', async () => {
    await upTo('customer');
    await refused(400, /why another date/, ops, 'ask');
    const i = await ok(ops, 'ask', { note: 'He is away that day' });
    expect(i.journey).toMatchObject({ customer: null, ask: { note: 'He is away that day' } });
    expect(jobs(i)).toContain('sales:customer');
    await refused(409, /already asking/, ops, 'ask', { note: 'again' });
    expect((await ok(gtm, 'customer', { date: day(6) })).journey.ask).toBeNull();
  });

  describe('changing the installer', () => {
    const NEW = { name: 'Asha', phone: '9847099999', workshop: 'Asha Motors', address: '9 Other Lane' };

    it('before the product arrived: only the agreement goes', async () => {
      await upTo('before');
      const i = await find(NEW);
      expect(i.journey).toMatchObject({ agreed: null, customer: { date: day(2) }, before: { skipped: false }, rounds: [] });
      expect(i.request.installer).toMatchObject({ workshop: 'Asha Motors', date: '' });
    });

    it('after it arrived: the product starts again at the new workshop, and the old proof is kept', async () => {
      await upTo('after');
      const i = await find(NEW);
      expect(i.journey).toMatchObject({ agreed: null, before: null, arrived: null, after: null });
      expect(i.journey.rounds).toEqual([expect.objectContaining({ why: 'installer_changed', installerName: 'Ravi', after: expect.objectContaining({ photos: [expect.any(Object)] }) })]);
      const photo = i.journey.rounds[0].after.photos[0].id;
      expect((await proc.get(at(order, `/journey/photos/${photo}`))).status).toBe(200);
    });

    it('a new phone number is the same workshop: nothing about the product is lost', async () => {
      await upTo('after');
      const i = await find({ phone: '9847011111' });
      expect(i.journey).toMatchObject({ agreed: null, after: { photos: [expect.any(Object)] }, rounds: [] });
    });

    it('a note changes nothing else, and an old phone app does not wipe the workshop', async () => {
      await upTo('after');
      const { workshop, address, ...oldForm } = INSTALLER;
      const res = await ops.send('put', at(order, '/details'), { ...oldForm, note: 'Has a lift', rev: (await read()).rev });
      expect(res.body.installer).toMatchObject({ request: { installer: { workshop, address, date: day(2) } }, journey: { agreed: { date: day(2) } } });
      const dated = await ops.send('put', at(order, '/details'), { ...oldForm, date: day(9), rev: (await read()).rev });
      expect([dated.status, dated.body.message]).toEqual([409, expect.stringMatching(/comes from the customer/)]);
    });
  });

  describe('the product checks', () => {
    it('need every line, words and a photo for a problem, and a photo or a reason when it is good', async () => {
      await upTo('agree');
      await refused(400, /every line/, proc, 'before', { answers: { ...GOOD, packing: undefined }, note: 'x' });
      await refused(400, /every line/, proc, 'before', { answers: 'not json', note: 'x' });
      await refused(400, /Add a photo of the product/, proc, 'before', { answers: GOOD });
      await refused(400, /what is wrong/, proc, 'before', { answers: BAD }, { photos: [PNG] });
      await refused(400, /photo of the problem/, proc, 'before', { answers: BAD, note: 'Dent' });
      await refused(400, /not a photo/, proc, 'before', { answers: GOOD }, { photos: [Buffer.from('<html>')] });
      expect(files.size).toBe(0);
    });

    it('good before, damaged on arrival: held, points to the journey, and a replacement starts again', async () => {
      await upTo('arrived');
      let i = await ok(proc, 'after', { answers: BAD, note: 'Long scratch' }, { photos: [PNG] });
      expect(states(i)).toContain('problem');
      expect(i.journey.problem).toMatchObject({ source: 'after', points: expect.stringMatching(/journey to the installer/), closed: null });
      expect(jobs(i)).toEqual(['procurement:resolve']);
      await refused(409, /open problem/, admin, 'fitted');
      await refused(400, /what was decided/, proc, 'resolve', { how: 'replaced' });
      i = await ok(proc, 'resolve', { how: 'replaced', note: 'Supplier sends a new one' });
      expect(i.journey).toMatchObject({ before: null, arrived: null, after: null, problem: null, agreed: { date: day(2) } });
      expect(i.journey.rounds[0].problem).toMatchObject({ note: expect.stringContaining('Long scratch'), closed: { how: 'replaced' } });
      expect(jobs(i)).toEqual(['procurement:before', 'operations:arrived']);
    });

    it('a problem that is accepted lets the installation go ahead, and stays on record', async () => {
      await upTo('arrived');
      await ok(proc, 'after', { answers: BAD, note: 'Box torn' }, { photos: [PNG] });
      const i = await ok(ops, 'resolve', { how: 'fine', note: 'Customer accepts it' });
      expect(i.journey.problem.closed).toMatchObject({ note: 'Customer accepts it', by: ops.user.name });
      await ok(ops, 'fitted');
    });

    it('good on arrival, reported later: points to after the installer received it', async () => {
      await upTo('fitted');
      const i = await ok(gtm, 'problem', { note: 'Customer found a crack' }, { photos: [PNG] });
      expect(i.journey.problem.points).toMatch(/after the installer received it/);
      await refused(409, /open problem/, ops, 'handover');
      const again = await ok(proc, 'resolve', { how: 'replaced', note: 'New one to be fitted' });
      expect(again).toMatchObject({ request: { status: 'found' }, journey: { fitted: null, customer: null, agreed: null } });
    });

    it('never points at anyone without a good check on one side', () => {
      const good = { answers: GOOD, skipped: false, late: false };
      expect(pointsTo('after', { before: good })).toBe('in_transit');
      expect(pointsTo('after', { before: { ...good, late: true } })).toBe('unknown');
      expect(pointsTo('after', { before: { skipped: true } })).toBe('unknown');
      expect(pointsTo('after', { before: { ...good, answers: BAD } })).toBe('unknown');
      expect(pointsTo('later', { after: { ...good, answers: BAD } })).toBe('unknown');
      expect(pointsTo('later', { after: good })).toBe('after_receipt');
    });

    it('a check written after the parcel had left is marked late', async () => {
      await mark();
      await Order.updateOne({ _id: order._id }, { status: 'shipped' });
      const i = await ok(proc, 'before', { answers: GOOD, note: 'From the packing video' });
      expect(i.journey.before.late).toBe(true);
    });

    it('photos are private: streamed to people on the order only', async () => {
      const i = await upTo('before');
      const url = at(order, `/journey/photos/${i.journey.before.photos[0].id}`);
      const res = await gtm.get(url);
      expect(res.status).toBe(200);
      expect(res.headers).toMatchObject({ 'content-type': 'image/png', 'cache-control': expect.stringContaining('no-store'), 'x-content-type-options': 'nosniff' });
      expect(JSON.stringify(i)).not.toMatch(/installer-checks|publicId/);
      expect((await (await make('customer')).get(url)).status).toBe(403);
      expect((await (await team('hr')).get(url)).status).toBe(404);
      expect((await request(app).get(`${BASE}${url}`)).status).toBe(401);
      expect((await gtm.get(at(order, `/journey/photos/${new mongoose.Types.ObjectId()}`))).status).toBe(404);
    });

    it('storage failing saves nothing', async () => {
      await mark();
      failStore = true;
      const { rev } = await read();
      expect((await step(proc, 'before', { answers: GOOD }, { photos: [PNG] })).status).toBe(500);
      expect((await read()).rev).toBe(rev);
      failStore = false;
      await ok(proc, 'before', { answers: GOOD }, { photos: [PNG] });
    });
  });

  it('the same form twice is one save; two people at once, one wins and no photo is left behind', async () => {
    await mark();
    const { rev } = await read();
    const url = at(order, '/journey/customer');
    const body = { rev, requestId: 'same-form-1', date: day(2) };
    const twice = await Promise.all([gtm.send('post', url, body), gtm.send('post', url, body)]);
    expect(twice.map((r) => r.status)).toEqual([200, 200]);
    expect((await gtm.send('post', url, body)).status).toBe(200); // a retry much later
    expect((await read()).history).toHaveLength(2);

    const next = (await read()).rev;
    const both = await Promise.all([1, 2].map((i) => proc.upload(at(order, '/journey/before'), { rev: next, requestId: `check-form-${i}`, answers: GOOD }, [PNG])));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(files.size).toBe(1);
    expect((await gtm.send('post', url, { rev: next, date: day(3) })).status).toBe(400); // no request id
  });

  it('a step marked by mistake is taken back, last one first, with a reason', async () => {
    await upTo('handover');
    await refused(409, /just changed/, ops, 'undo', { what: 'fitted', note: 'x' });
    await refused(400, /why this is being taken back/, ops, 'undo', { what: 'handover' });
    await ok(ops, 'undo', { what: 'handover', note: 'Wrong order' });
    const i = await ok(ops, 'undo', { what: 'fitted', note: 'Wrong order' });
    expect(i).toMatchObject({ request: { status: 'found' }, journey: { fitted: null, undo: null } });
  });

  it('a cancelled order stops: nothing waits on anyone and no step is taken', async () => {
    await upTo('agree');
    await Order.updateOne({ _id: order._id }, { status: 'cancelled' });
    const i = await read();
    expect(i.journey).toMatchObject({ stopped: true, waiting: [] });
    expect(states(i)).not.toMatch(/now|problem/);
    await refused(409, /cancelled/, ops, 'arrived');
    expect((await ops.get(`${LIST}?tab=open`)).body.requests).toEqual([]);
  });

  it('an unpaid order waits, for GTM too', async () => {
    const unpaid = await makeOrder({ salesUser: gtm.user._id, source: 'offline', status: 'awaiting_payment', paymentStatus: 'pending', paidAt: undefined, workflow: undefined });
    await gtm.send('post', at(unpaid));
    expect((await step(gtm, 'customer', { date: day(2) }, { o: unpaid })).status).toBe(409);
    expect((await gtm.get(at(unpaid))).body.installer.journey.waiting).toEqual([]);
  });

  it('taken off and marked again: a clean start, with the old proof kept', async () => {
    await upTo('after');
    await ops.send('post', at(order, '/remove'), { rev: (await read()).rev, reason: 'Customer changed plans' });
    await mark();
    const i = await read();
    expect(i.journey).toMatchObject({ customer: null, agreed: null, before: null, arrived: null, after: null });
    expect(i.journey.rounds).toEqual([expect.objectContaining({ why: 'marked_again' })]);
  });

  it('the lists: each team its own waiting work, everything open, everything finished', async () => {
    const other = await makeOrder();
    await mark(other);
    await upTo('handover');
    const ids = async (who, tab) => (await who.get(`${LIST}?tab=${tab}`)).body.requests.map((r) => r.id);
    expect(await ids(proc, 'mine')).toEqual([String(other._id)]);
    expect(await ids(ops, 'open')).toEqual([String(other._id)]);
    expect(await ids(ops, 'finished')).toEqual([String(order._id)]);
    const [row] = (await ops.get(`${LIST}?tab=finished`)).body.requests;
    expect(row.journey).toMatchObject({ waiting: [], stage: { key: 'vehicle_delivered', state: 'done' } });
    expect((await (await team('accounts')).get(`${LIST}?tab=open`)).status).toBe(403);
  });

  describe('who is told', () => {
    const CFG = loadHotSoupConfig({});
    const told = async (who) => (await WorkspaceNotification.find({ user: who.user._id, kind: 'installer_step' }).sort({ _id: 1 }).lean()).map((l) => l.body);
    /** Alerts are written after the answer: wait until nothing new arrives. */
    const settle = async () => {
      let was = -1;
      for (let is = 0; is !== was;) { was = is; await new Promise((r) => { setTimeout(r, 150); }); is = await WorkspaceNotification.countDocuments(); if (was === -1) break; }
    };
    const soup = async (now = new Date()) => (await orderInstallerSource.page({ after: null, limit: 50, now, cfg: CFG })).flatMap((d) => orderInstallerSource.steps(d, CFG, now));

    it('each step tells the team that is next, once; never the person who did it, never an admin', async () => {
      await mark(); await settle();
      expect([await told(ops), await told(gtm), await told(proc), await told(admin)]).toEqual([[], ['Ask the customer when they can come'], ['Check the product before dispatch'], []]);
      await find(); await settle();
      const { rev } = await read();
      const body = { rev, requestId: 'same-form-2', date: day(2) };
      await Promise.all([1, 2].map(() => gtm.send('post', at(order, '/journey/customer'), body)));
      await gtm.send('post', at(order, '/journey/customer'), body);
      await settle();
      expect(await told(ops)).toEqual(['Confirm the date with the installer']); // three sends, one alert
      await ok(ops, 'agree', { date: day(2) }); await settle();
      expect((await told(gtm)).at(-1)).toMatch(/^Installation date confirmed for .*Tell the customer where to bring the vehicle$/);
      const lines = await WorkspaceNotification.find({ kind: 'installer_step' }).lean();
      expect(JSON.stringify(lines)).not.toMatch(/Made Up|Ravi|9847|9000000001|Lane/); // nothing private on a locked phone
    });

    it('a damaged product is told to Operations and GTM, and so is how it was settled', async () => {
      await upTo('arrived'); await settle();
      await ok(proc, 'after', { answers: BAD, note: 'Scratch' }, { photos: [PNG] }); await settle();
      for (const who of [ops, gtm]) expect((await told(who)).at(-1)).toMatch(/on hold/); // eslint-disable-line no-await-in-loop
      await ok(proc, 'resolve', { how: 'replaced', note: 'New one' }); await settle();
      expect((await told(gtm)).at(-1)).toMatch(/being replaced/);
      expect((await told(ops)).at(-1)).toBe('Get the product to the installer');
    });

    it('the seller hears about their own order, not the whole of GTM', async () => {
      const seller = await team('sales', { gtmRole: 'lead' });
      const sold = await makeOrder({ salesUser: seller.user._id, source: 'offline' });
      await mark(sold); await settle();
      expect([(await told(seller)).length, (await told(gtm)).length]).toEqual([1, 0]);
    });

    it('switched off, unpaid or cancelled: nobody is told', async () => {
      const unpaid = await makeOrder({ salesUser: gtm.user._id, source: 'offline', status: 'awaiting_payment', paymentStatus: 'pending', paidAt: undefined, workflow: undefined });
      await gtm.send('post', at(unpaid));
      await switchOn(false);
      await mark(); await settle();
      expect(await WorkspaceNotification.countDocuments({ kind: 'installer_step' })).toBe(0);
    });

    it('reminders: each waiting step has its team and time limit, the seller holds GTM\'s, and they end with the step', async () => {
      const sold = await makeOrder({ salesUser: gtm.user._id, source: 'offline' });
      await mark(sold);
      const steps = await soup();
      expect(steps.map((s) => [s.stage, s.team, s.candidate?.user ?? null])).toEqual([
        ['order_installer.find', 'operations', null], ['order_installer.customer', 'sales', String(gtm.user._id)], ['order_installer.before', 'procurement', null],
      ]);
      expect((await soup()).map((s) => s.key)).toEqual(steps.map((s) => s.key)); // the same key each look: one reminder
      await Order.updateOne({ _id: sold._id }, { status: 'cancelled' });
      expect(await soup()).toEqual([]);
    });

    it('the installation is due on the agreed day; then the vehicle; then nothing', async () => {
      await upTo('after');
      const [fit] = await soup();
      expect(fit).toMatchObject({ stage: 'order_installer.fitted', dueAt: new Date(`${day(2)}T${officeHoursOn(day(2)).end}:00+05:30`) });
      await ok(ops, 'fitted', { date: day(0) });
      expect((await soup()).map((s) => s.stage)).toEqual(['order_installer.handover']);
      await ok(ops, 'handover', { date: day(0) });
      expect(await soup()).toEqual([]);
    });

    it('turning the switch on does not make old orders late at once', async () => {
      await switchOn(false);
      await mark();
      await OrderInstallerRequest.updateOne({ _id: order._id }, { neededAt: new Date(Date.now() - 20 * 86_400_000) });
      await Order.updateOne({ _id: order._id }, { 'workflow.enteredAt': new Date(Date.now() - 20 * 86_400_000) });
      expect((await soup()).map((s) => s.stage)).toEqual(['order_installer.find']);
      await switchOn(true);
      const late = (await soup()).filter((s) => s.dueAt < new Date()).map((s) => s.stage);
      expect(late).toEqual(['order_installer.find']); // that one was already late before
    });
  });

  describe('the customer\'s date email', () => {
    const MAIL = 'installer-customer-messages';
    let sent; let answer;
    const realSend = emailHandler.sendEmail;
    const realRedis = process.env.REDIS_URL;
    beforeEach(() => {
      sent = []; answer = { success: true };
      emailHandler.sendEmail = async (m) => { sent.push(m); return answer; };
      process.env.REDIS_URL = 'redis://fake';
      mockQueue.add.mockClear();
      return switchOn(true, MAIL);
    });
    afterEach(() => {
      emailHandler.sendEmail = realSend;
      if (realRedis === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = realRedis;
    });
    const job = (now) => emailInstallerDate(String(order._id), now ? { now } : {});
    const queued = async () => {
      await new Promise((r) => { setTimeout(r, 200); }); // queued after the answer
      return mockQueue.add.mock.calls.filter(([name]) => name === INSTALLER_EMAIL_JOB).length;
    };

    it('goes out once both have said yes, with every detail filled in, and never twice', async () => {
      await upTo('customer');
      expect([await queued(), await job()]).toEqual([0, { status: 'not-current' }]);
      await ok(ops, 'agree', { date: day(2) });
      expect(await queued()).toBe(1);
      expect((await read()).journey.message).toEqual({ auto: true, at: null, upToDate: false });
      const { rev } = await read();
      const both = await Promise.all([job(), job()]); // two workers at once
      expect(both.map((x) => x.status).sort()).toEqual([expect.stringMatching(/already-sent|busy/), 'sent']);
      expect(await job()).toEqual({ status: 'already-sent' });
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe(customer.email);
      expect(sent[0].text).toMatch(/Roof rack|AB-/);
      expect(sent[0].text).toContain('Workshop gate');
      expect(sent[0].text).toContain('Ravi, 98470 12345');
      expect(sent[0].text).toContain('We are arranging delivery of your product to the installer.');
      expect(`${sent[0].subject}${sent[0].text}${sent[0].html}`).not.toMatch(/\{[a-z_]+\}|undefined|null/);
      const i = await read();
      expect(i.rev).toBe(rev); // sending never makes an open screen out of date
      expect(i.journey.message).toMatchObject({ auto: true, upToDate: true });
    });

    it('a new date sends one "changed" email after it is agreed again; other steps send none', async () => {
      await upTo('agree'); await job();
      await ok(proc, 'before', { answers: GOOD, note: 'ok' });
      await ok(ops, 'arrived');
      expect(await queued()).toBe(1); // still only the first
      await ok(gtm, 'customer', { date: day(5) });
      expect(await job()).toEqual({ status: 'not-current' });
      await ok(ops, 'agree', { date: day(5) });
      expect(await queued()).toBe(2);
      expect(await job()).toEqual({ status: 'sent' });
      expect(sent).toHaveLength(2);
      expect(sent[1].subject).toMatch(/have changed/);
      expect(sent[1].text).toContain('Your product is already with the installer.');
    });

    it('nothing goes out while it is off, held, cancelled, past or unwanted; a failure is tried again', async () => {
      await upTo('agree');
      await switchOn(false, MAIL);
      expect(await job()).toEqual({ status: 'off' });
      await switchOn(true, MAIL);
      expect(await job(new Date(Date.now() + 9 * 86_400_000))).toEqual({ status: 'not-current' });
      await Order.updateOne({ _id: order._id }, { emailUpdatesOptIn: false });
      expect(await job()).toEqual({ status: 'opted-out' });
      await Order.updateOne({ _id: order._id }, { emailUpdatesOptIn: true });
      answer = { success: false, error: 'busy' };
      await expect(job()).rejects.toThrow(/busy/);
      await ok(proc, 'before', { answers: BAD, note: 'Dent' }, { photos: [PNG] });
      expect(await job()).toEqual({ status: 'not-current' });
      const already = await queued();
      await ok(proc, 'resolve', { how: 'fine', note: 'Repaired' });
      expect(await queued()).toBe(already + 1);
      answer = { success: true };
      await Order.updateOne({ _id: order._id }, { status: 'cancelled' });
      expect(await job()).toEqual({ status: 'not-current' });
      await Order.updateOne({ _id: order._id }, { status: 'processing' });
      expect(await job()).toEqual({ status: 'sent' });
    });

    it('switched on later: earlier orders are not messaged', async () => {
      await switchOn(false, MAIL);
      await upTo('agree');
      await switchOn(true, MAIL);
      await ok(proc, 'before', { answers: GOOD, note: 'ok' });
      expect(await queued()).toBe(0);
    });

    it('the admin edits the wording; mistakes and other people are refused; typed HTML stays text', async () => {
      const url = `${LIST}/message`;
      expect((await ops.get(url)).status).toBe(403);
      const { message } = (await admin.get(url)).body;
      expect(message).toMatchObject({ on: true, rev: 0, wording: DEFAULT_WORDING });
      const first = { subject: 'See you on {date}', body: 'Hi {customer} <b>bold</b>\n\n{date} at {place}' };
      const save = (w, rev = 0) => admin.send('put', url, { rev, wording: { ...DEFAULT_WORDING, first: w } });
      for (const [bad, words] of [[{ ...first, body: 'Come on {date}' }, /\{place\}/], [{ ...first, body: `${first.body} {pin}` }, /\{pin\}/], [{ ...first, subject: '' }, /both/]]) {
        const res = await save(bad); // eslint-disable-line no-await-in-loop
        expect([res.status, res.body.message]).toEqual([400, expect.stringMatching(words)]);
      }
      expect((await save(first)).status).toBe(200);
      expect((await save(first)).status).toBe(409); // an old screen
      expect((await ops.send('put', url, { rev: 1, wording: DEFAULT_WORDING })).status).toBe(403);
      await upTo('agree'); await job();
      expect(sent[0].subject).toMatch(/^See you on /);
      expect(sent[0].html).toContain('&lt;b&gt;bold');
    });
  });

  describe('the switch', () => {
    it('off: the card and list are as before, and no step is accepted', async () => {
      await switchOn(false);
      await mark();
      expect((await read()).journey).toBeNull();
      expect((await gtm.get(at(order))).status).toBe(404);
      expect((await proc.get(LIST)).status).toBe(403);
      await refused(409, /not switched on/, ops, 'ask', { note: 'x' });
      const done = await ops.send('put', at(order, '/details'), { ...INSTALLER, status: 'done', date: day(3), rev: 1 });
      expect(done.body.installer.request).toMatchObject({ status: 'done', installer: { date: day(3) } });
    });

    it('turned off half way: a journey that has begun keeps its rules', async () => {
      await upTo('agree');
      await switchOn(false);
      expect((await read()).journey).not.toBeNull();
      await refused(409, /delivered to the installer first/, ops, 'fitted');
    });

    it('turned on: orders already marked join where they are, and finished ones stay finished', async () => {
      await switchOn(false);
      await mark();
      await find({ date: day(4) });
      const old = await makeOrder();
      await mark(old);
      await find({ status: 'done' }, old);
      await switchOn(true);
      expect(jobs(await read())).toEqual(['sales:customer', 'procurement:before', 'operations:arrived']);
      expect((await read()).request.installer.date).toBe(day(4));
      const finished = await read(old);
      expect(jobs(finished)).toEqual([]);
      expect(states(finished)).toBe(`${Array(9).fill('done').join(' ')} later`);
    });
  });

  describe('what the customer sees (plain stages only)', () => {
    let mine; let tracking;
    beforeEach(async () => {
      customer = (mine = await make('customer')).user;
      tracking = `AWB${100000 + (++n)}`;
      order = await makeOrder({ trackingNumber: tracking });
    });
    const page = async (who = mine) => {
      const res = await who.get(`/orders/${order._id}`);
      expect(res.status).toBe(200);
      return res.body.order;
    };
    const track = async () => {
      const res = await request(app).get(`${BASE}/orders/track/${tracking}`); // no sign-in, as the public page
      expect(res.status).toBe(200);
      return res.body;
    };
    const lines = (list) => list.map((l) => `${l.label}: ${l.state}`);

    it('nothing at all until an installer is asked for, on both pages', async () => {
      expect((await page()).installation).toBeNull();
      expect(await track()).not.toHaveProperty('installation');
    });

    it('seven plain lines that move as the teams work, the same on both pages', async () => {
      await mark();
      expect(lines((await page()).installation)).toEqual([
        'Finding an installer for you: now', 'Agreeing a date with you: now', 'Getting the product to the installer: later',
        'Checking the product: later', 'Scheduling the installation: later', 'Installing your product: later', 'Returning your vehicle: later',
      ]);
      await upToFrom('handover');
      const done = (await page()).installation;
      expect(lines(done)).toEqual([
        'Installer found: done', 'Your available date is noted: done', 'Product delivered to the installer: done',
        'Product checked: done', 'Installation scheduled: done', 'Installation completed: done', 'Vehicle returned to you: done',
      ]);
      expect((await track()).installation).toEqual(done);
    });

    it('damage, notes, photos, names, places and dates never leave, to the customer or in public', async () => {
      await upTo('arrived');
      await ok(proc, 'after', { answers: BAD, note: 'Secret dent words' }, { photos: [PNG] });
      expect((await read()).journey.problem).not.toBeNull();
      for (const list of [(await page()).installation, (await track()).installation]) {
        expect(list.map((l) => Object.keys(l).sort().join())).toEqual(Array(7).fill('key,label,state'));
        expect(list.map((l) => l.state)).toEqual(['done', 'done', 'done', 'now', 'later', 'later', 'later']);
        expect(JSON.stringify(list)).not.toMatch(/Secret|dent|Ravi|Edappally|98470|problem|damage|hold|20\d\d-|Fit at/i);
      }
    });

    it('gone when the order is cancelled, the mark is taken off, or the switch is off', async () => {
      await mark();
      await Order.updateOne({ _id: order._id }, { status: 'cancelled' });
      expect((await page()).installation).toBeNull();
      expect(await track()).not.toHaveProperty('installation');
      await Order.updateOne({ _id: order._id }, { status: 'processing' });
      await switchOn(false);
      expect((await page()).installation).toBeNull();
      await switchOn(true);
      expect((await page()).installation).toHaveLength(7);
      expect((await ops.send('post', at(order, '/remove'), { rev: (await read()).rev })).status).toBe(200);
      expect((await page()).installation).toBeNull();
    });

    it('not shown on an order marked before anyone paid, nor on fittings finished the old way', async () => {
      const unpaid = await makeOrder({ status: 'awaiting_payment', paymentStatus: 'pending', paidAt: undefined, workflow: undefined });
      await OrderInstallerRequest.create({ _id: unpaid._id, status: 'needed', neededAt: new Date(), neededBy: ops.user._id, neededByName: 'x' });
      expect((await mine.get(`/orders/${unpaid._id}`)).body.order.installation).toBeNull();
      await switchOn(false);
      await mark();
      await find({ status: 'done' });
      await switchOn(true);
      expect((await page()).installation).toBeNull();
    });

    it('staff get the real journey from their own route, not these lines; a failed read never costs the page', async () => {
      await mark();
      expect(await page(admin)).not.toHaveProperty('installation');
      const spy = jest.spyOn(OrderInstallerRequest, 'findById').mockImplementation(() => { throw new Error('down'); });
      const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        expect((await page()).installation).toBeNull();
        expect(await track()).not.toHaveProperty('installation');
      } finally { spy.mockRestore(); quiet.mockRestore(); }
    });
  });

  it('stages are worked out, never stored: an empty record is just "required"', () => {
    expect(stagesOf({ status: 'needed', neededAt: new Date() }).filter((s) => s.state === 'done').map((s) => s.key)).toEqual(['required']);
  });
});
