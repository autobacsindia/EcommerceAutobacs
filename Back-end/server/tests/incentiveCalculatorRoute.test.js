/**
 * GET /incentives/me/calculator: the caller's own figures (equal to "My Roav Points"),
 * GTM and admin only, the live rule version, and nothing written.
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
const { default: OrderRating } = await import('../models/OrderRating.js');
const { default: IncentiveLedgerEntry } = await import('../models/IncentiveLedgerEntry.js');
const { default: IncentiveMonth } = await import('../models/IncentiveMonth.js');
const { default: IncentiveOrderFlag } = await import('../models/IncentiveOrderFlag.js');
const { default: IncentiveRuleSet } = await import('../models/IncentiveRuleSet.js');
const { INCENTIVE_DEFAULT_RULES } = await import('../config/incentiveDefaults.js');
const { ensureSeeded } = await import('../services/incentives/ruleService.js');
const { monthOf } = await import('../services/incentives/months.js');

const PW = 'SecurePass123!';
const month = monthOf(new Date());
let n = 0;
async function makeUser(role, staff) {
  n += 1;
  const email = `calc${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  expect((await agent.post('/api/v1/auth/login').send({ email, password: PW })).status).toBe(200);
  return { user, get: (url) => agent.get(`/api/v1/incentives${url}`) };
}
const earn = (user, points, extra = {}) => IncentiveLedgerEntry.create({
  key: `k:${new mongoose.Types.ObjectId()}`, type: 'earn', month, earnerKey: `u:${user._id}`, earnerUser: user._id,
  earnerName: user.name, share: 1, order: new mongoose.Types.ObjectId(), orderNumber: '#ABC', component: 'core',
  centi: points * 100, flatCenti: points * 100, rulesVersion: 1, eventAt: new Date(), ...extra,
});
const seller = () => makeUser('staff', { team: 'sales', subRole: 'lead', active: true });
const rate = (user, stars) => OrderRating.collection.insertOne({
  order: new mongoose.Types.ObjectId(), salesperson: user._id, stars, createdAt: new Date(), sameNetworkAsSender: false,
});

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([IncentiveLedgerEntry.init(), IncentiveMonth.init(), IncentiveOrderFlag.init(), IncentiveRuleSet.init()]);
});
beforeEach(ensureSeeded);
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => {
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
  await dbHandler.closeDatabase();
});

/** The figures both screens show must be the same ones. */
async function sameAsMyPoints(me) {
  const [calc, mine] = [(await me.get('/me/calculator?amount=181820')).body, (await me.get('/me')).body];
  const { points, slab, payout, next } = calc.current;
  expect({ points, slab, payout }).toEqual({ points: mine.points, slab: mine.slab, payout: mine.payout });
  if (mine.next) expect(next).toMatchObject(mine.next); else expect(next).toBeNull();
  expect(calc.levels.map(({ name, minPoints, ratePerPoint }) => ({ name, minPoints, ratePerPoint }))).toEqual(mine.slabs);
  return calc;
}

test('level and next level equal My Roav Points: no points, below the first level, mid-level, exactly on one, at the top', async () => {
  for (const points of [0, 9000, 20000, 27900, 200000]) {
    const me = await seller();
    if (points) await earn(me.user, points);
    const calc = await sameAsMyPoints(me);
    expect(calc.current.points).toBe(points);
    expect(calc.after.points).toBe(Math.round(points + calc.calculation.total));
  }
});

test('month multipliers (returns, ratings) apply exactly as on the statement', async () => {
  const me = await seller();
  await earn(me.user, 20000);
  const returned = await earn(me.user, 1000);
  await earn(me.user, -1000, { type: 'reverse', reason: 'return', order: returned.order });
  for (const s of [5, 5, 5]) await rate(me.user, s);
  const calc = await sameAsMyPoints(me);
  expect(calc.current).toMatchObject({ returnFactor: 0.95, ratingFactor: 1.05, returnRate: 50, points: 19950 });
  // one more good order: 1 of 3 returned, still over the limit
  expect(calc.after.points).toBe(Math.round((20000 + calc.calculation.total) * 0.95 * 1.05));
});

test('ratings received before the first paid order count in the estimate', async () => {
  const me = await seller();
  for (const s of [5, 5, 5]) await rate(me.user, s);
  const { body } = await me.get('/me/calculator?amount=100000');
  expect(body.after.ratingFactor).toBe(1.05);
});

test('the sales shown for the next level reach it when typed back in', async () => {
  const me = await seller();
  await earn(me.user, 12000);
  const { body } = await me.get('/me/calculator?amount=100000&discount=5');
  const { next } = body.current;
  const one = (await me.get(`/me/calculator?amount=${next.sales.oneOrder}&discount=5`)).body;
  expect(one.after.slab).toBe(next.name);
  const less = (await me.get(`/me/calculator?amount=${next.sales.oneOrder - 1}&discount=5`)).body;
  expect(less.after.slab).toBe(body.current.slab);
  const { count, total } = next.sales.sameOrders;
  expect(total).toBe(count * 100000);
  expect(12000 + count * body.calculation.total).toBeGreaterThanOrEqual(next.minPoints - 0.5);
  expect(12000 + (count - 1) * body.calculation.total).toBeLessThan(next.minPoints);
});

test('no amount: the level figures only', async () => {
  const me = await seller();
  const res = await me.get('/me/calculator');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ calculation: null, after: null });
  expect(res.body.current.next.sales).toMatchObject({ oneOrder: expect.any(Number), sameOrders: null });
});

test('a rule version the admin starts this month is used at once', async () => {
  const me = await seller();
  const rules = structuredClone(INCENTIVE_DEFAULT_RULES);
  rules.basePointsPerRupee = 0.05;
  rules.perOrderBonus = 500;
  rules.slabs = [{ name: 'Solo', minPoints: 3000, ratePerPoint: 1 }];
  await IncentiveRuleSet.create({ version: 2, effectiveFrom: month, rules, createdByName: 'test' });
  const { body } = await me.get('/me/calculator?amount=100000&gst=excluded');
  expect(body).toMatchObject({ rulesVersion: 2, calculation: { total: 5500 }, after: { slab: 'Solo', payout: 5500, next: null } });
});

test('writes nothing', async () => {
  const me = await seller();
  await earn(me.user, 5000);
  const snapshot = async () => {
    const out = {};
    for (const c of await mongoose.connection.db.collections()) {
      if (/^incentive|^orders$|^orderratings$/.test(c.collectionName)) out[c.collectionName] = await c.find({}).sort({ _id: 1 }).toArray();
    }
    return JSON.stringify(out);
  };
  const before = await snapshot();
  for (const q of ['', '?amount=500000', '?amount=500000&discount=12&special=1&b2b=1']) expect((await me.get(`/me/calculator${q}`)).status).toBe(200);
  expect(await snapshot()).toBe(before);
});

test('GTM and admin only, and only ever the caller’s own month', async () => {
  const [head, admin, accounts, shopper] = [
    await makeUser('staff', { team: 'sales', isHead: true, active: true }), await makeUser('admin'),
    await makeUser('staff', { team: 'accounts', active: true }), await makeUser('customer'),
  ];
  const other = await seller();
  await earn(other.user, 50000);
  for (const who of [head, admin]) {
    const res = await who.get(`/me/calculator?amount=1000&earnerKey=u:${other.user._id}`);
    expect(res.status).toBe(200);
    expect(res.body.current.points).toBe(0);
  }
  expect((await accounts.get('/me/calculator?amount=1000')).status).toBe(403);
  expect((await shopper.get('/me/calculator?amount=1000')).status).toBe(403);
  expect((await request(app).get('/api/v1/incentives/me/calculator?amount=1000')).status).toBe(401);
});

test('invalid input is a 400 that says what to fix', async () => {
  const me = await seller();
  for (const [q, text] of [['amount=0', /above zero/], ['amount=-1', /above zero/], ['amount=abc', /number/], ['amount=99999999999', /100 crore/], ['amount=10&discount=150', /Discount/]]) {
    const res = await me.get(`/me/calculator?${q}`);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(text);
  }
});
