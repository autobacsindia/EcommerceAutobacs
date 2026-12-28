/**
 * Roav Points over HTTP (routes/incentives.js): who sees whose figures.
 *   salesperson → own only; GTM head → their team; admin → all + close/rules/CSV;
 *   customers and other teams' heads → no team view.
 * Auth, CSRF and the real routers run; the queue is a double.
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
const { default: IncentiveLedgerEntry } = await import('../models/IncentiveLedgerEntry.js');
const { default: IncentiveMonth } = await import('../models/IncentiveMonth.js');
const { default: IncentiveOrderFlag } = await import('../models/IncentiveOrderFlag.js');
const { default: IncentiveRuleSet } = await import('../models/IncentiveRuleSet.js');
const { monthOf } = await import('../services/incentives/months.js');

const BASE = '/api/v1/incentives';
const PW = 'SecurePass123!';
const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
let n = 0;
async function makeUser(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, s: await signIn(email) };
}

const month = monthOf(new Date());
const row = (user, centi, extra = {}) => ({
  key: `k:${new mongoose.Types.ObjectId()}`, type: 'earn', month, earnerKey: `u:${user._id}`, earnerUser: user._id,
  earnerName: user.name, share: 1, order: new mongoose.Types.ObjectId(), orderNumber: '#ABC', component: 'order',
  centi, flatCenti: centi, rulesVersion: 1, eventAt: new Date(), ...extra,
});

describe('Roav Points routes — access', () => {
  let admin; let head; let asha; let bilal; let shopper; let mktHead;
  beforeAll(async () => {
    await dbHandler.connect();
    await Promise.all([IncentiveLedgerEntry.init(), IncentiveMonth.init(), IncentiveOrderFlag.init(), IncentiveRuleSet.init()]);
  });
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    head = await makeUser('Gtm Head', 'staff', { team: 'sales', isHead: true, active: true });
    asha = await makeUser('Asha', 'staff', { team: 'sales', subRole: 'lead', active: true });
    bilal = await makeUser('Bilal', 'staff', { team: 'sales', subRole: 'lead', active: true });
    mktHead = await makeUser('Mkt Head', 'staff', { team: 'marketing', isHead: true, active: true });
    shopper = await makeUser('Shopper', 'customer');
    await IncentiveLedgerEntry.insertMany([row(asha.user, 6729900), row(bilal.user, 6730000)]);
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  test('a salesperson sees their own month, slab and points to the next slab', async () => {
    const res = await asha.s.get('/me');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ points: 67299, slab: 'Turbo', next: { name: 'Nitro', pointsToGo: 1 } });
    expect(res.body.payout).toBeCloseTo(67299 * 0.55, 2);
    // The Sales playbook shows these two live, so an admin's change reaches the team at once.
    expect(res.body.policy.discountKeep[1]).toEqual({ maxPercent: 5, keep: 0.85 });
    expect(res.body.policy.returnWindowDays).toBe(30);
    const b = await bilal.s.get('/me');
    expect(b.body).toMatchObject({ points: 67300, slab: 'Nitro' });
  });

  test('a salesperson cannot see the team or another person', async () => {
    expect((await asha.s.get('/team')).status).toBe(403);
    expect((await asha.s.get(`/people/u:${bilal.user._id}`)).status).toBe(403);
    expect((await asha.s.get(`/people/u:${bilal.user._id}/rows`)).status).toBe(403);
    expect((await asha.s.get('/rules')).status).toBe(403);
    expect((await asha.s.get(`/months/${month}`)).status).toBe(403);
  });

  describe('GET /team/points — the GTM team list', () => {
    let exec; let support;
    beforeEach(async () => {
      exec = await makeUser('Esha', 'staff', { team: 'sales', subRole: 'executive', active: true });
      support = await makeUser('Sunil', 'staff', { team: 'sales', subRole: 'support', active: true });
    });

    test('head, lead, executive and support each see every active teammate and the total', async () => {
      const left = await makeUser('Left Lead', 'staff', { team: 'sales', subRole: 'lead', active: true });
      await User.updateOne({ _id: left.user._id }, { $set: { 'staff.active': false } });
      await IncentiveLedgerEntry.insertMany([row(left.user, 500000), row(mktHead.user, 700000)]);
      for (const viewer of [head, asha, exec, support]) {
        const res = await viewer.s.get('/team/points');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ month, status: 'open', totalPoints: 134599 });
        expect(res.body.people.map(({ name, role, points }) => [name, role, points])).toEqual([
          ['Bilal', 'GTM lead', 67300], ['Asha', 'GTM lead', 67299],
          ['Esha', 'GTM executive', 0], ['Gtm Head', 'GTM head', 0], ['Sunil', 'Customer support', 0],
        ]);
        expect(res.body.people.filter((p) => p.isMe).map((p) => p.name)).toEqual([viewer.user.name]);
      }
    });

    test('level, number of sales and their value: paid orders by payment day, this month only', async () => {
      const { default: Order } = await import('../models/Order.js');
      const { monthRange } = await import('../services/incentives/months.js');
      const { start } = monthRange(month);
      const order = (user, totalAmount, listDate, paymentStatus = 'paid') => ({ _id: new mongoose.Types.ObjectId(), salesUser: user._id, totalAmount, paymentStatus, listDate, createdAt: new Date(start.getTime() - 40 * 86_400_000) });
      await Order.collection.insertMany([
        order(asha.user, 40000, start), order(asha.user, 1500.5, new Date()),
        order(asha.user, 9999, new Date(start.getTime() - 1)), // paid in the last second of last month
        order(asha.user, 7777, new Date(), 'pending'),
        order(mktHead.user, 5555, new Date()), // not GTM
      ]);
      const { body } = await exec.s.get('/team/points');
      expect(body.people.find((p) => p.name === 'Asha')).toEqual({ name: 'Asha', role: 'GTM lead', points: 67299, level: 'Turbo', sales: 2, salesValue: 41500.5, isMe: false });
      expect(body.people.find((p) => p.name === 'Bilal')).toMatchObject({ level: 'Nitro', sales: 0, salesValue: 0 });
      expect(body.people.find((p) => p.name === 'Esha')).toMatchObject({ level: null });
      expect(body).toMatchObject({ totalSales: 2, totalSalesValue: 41500.5 });
    });

    test('nothing more about a teammate: no incentive, orders, contact details or ids', async () => {
      const res = await exec.s.get('/team/points');
      expect(Object.keys(res.body).sort()).toEqual(['month', 'people', 'status', 'success', 'totalPoints', 'totalSales', 'totalSalesValue']);
      for (const p of res.body.people) expect(Object.keys(p).sort()).toEqual(['isMe', 'level', 'name', 'points', 'role', 'sales', 'salesValue']);
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/payout|paise|rate|slab|earnerKey|orderNumber|email|phone|9876543210|@autobacs/i);
    });

    test('the points match what each person sees for themself, and a closed month uses its snapshot', async () => {
      const mine = await asha.s.get('/me');
      const list = await exec.s.get('/team/points');
      expect(list.body.people.find((p) => p.name === 'Asha').points).toBe(mine.body.points);

      await IncentiveMonth.create({
        month: '2020-02', status: 'approved', rulesVersion: 1,
        statements: [{ earnerKey: `u:${asha.user._id}`, earnerUser: asha.user._id, name: 'Asha', finalPoints: 4321, payoutPaise: 99 }],
      });
      const closed = await bilal.s.get('/team/points?month=2020-02');
      expect(closed.body).toMatchObject({ month: '2020-02', status: 'approved', totalPoints: 4321 });
      expect(closed.body.people[0]).toEqual({ name: 'Asha', role: 'GTM lead', points: 4321, level: null, sales: 0, salesValue: 0, isMe: false });
    });

    test('other teams and customers are refused; admin may look; a bad month is a 400', async () => {
      const accounts = await makeUser('Acc', 'staff', { team: 'accounts', active: true });
      const proc = await makeUser('Proc', 'staff', { team: 'procurement', active: true });
      for (const other of [mktHead, accounts, proc, shopper]) {
        expect((await other.s.get('/team/points')).status).toBe(403);
      }
      expect((await admin.s.get('/team/points')).status).toBe(200);
      expect((await asha.s.get('/team/points?month=December')).status).toBe(400);
    });

    test('seeing the list opens nothing else about a teammate', async () => {
      for (const viewer of [asha, exec, support]) {
        expect((await viewer.s.get('/team')).status).toBe(403);
        expect((await viewer.s.get(`/people/u:${bilal.user._id}`)).status).toBe(403);
        expect((await viewer.s.get(`/people/u:${bilal.user._id}/rows`)).status).toBe(403);
        expect((await viewer.s.put(`/orders/${new mongoose.Types.ObjectId()}/flag`, { specialSourcing: true })).status).toBe(403);
      }
    });
  });

  test('the GTM head sees the team ranked; another team\'s head does not', async () => {
    const res = await head.s.get('/team');
    expect(res.status).toBe(200);
    expect(res.body.people.map((p) => p.name)).toEqual(['Bilal', 'Asha']);
    expect((await head.s.get(`/people/u:${asha.user._id}/rows`)).status).toBe(200);
    expect((await mktHead.s.get('/team')).status).toBe(403);
  });

  test('a customer gets nothing', async () => {
    expect((await shopper.s.get('/me')).status).toBe(403);
  });

  test('admin: everyone, rules, month list, flag toggle', async () => {
    expect((await admin.s.get('/team')).body.people).toHaveLength(2);
    const rules = await admin.s.get('/rules');
    expect(rules.status).toBe(200);
    expect(rules.body.current.rules.slabs).toHaveLength(6);
    const bad = await admin.s.post('/rules', { rules: { ...rules.body.current.rules, perOrderBonus: -5 } });
    expect(bad.status).toBe(400);
    const ok = await admin.s.post('/rules', { rules: rules.body.current.rules, note: 'same' });
    expect(ok.status).toBe(201);
    expect((await admin.s.get('/months')).status).toBe(200);
    const flag = await admin.s.put(`/orders/${new mongoose.Types.ObjectId()}/flag`, { specialSourcing: true });
    expect(flag.status).toBe(200);
    expect(flag.body.changed).toBe(true);
  });

  test('locking the current month is refused; the CSV needs an approved month', async () => {
    expect((await admin.s.post(`/months/${month}/lock`)).status).toBe(400);
    expect((await admin.s.get(`/months/${month}/export.csv`)).status).toBe(409);
  });

  test('champion is readable by any staff member', async () => {
    const res = await asha.s.get('/champion');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('champion');
  });
});
