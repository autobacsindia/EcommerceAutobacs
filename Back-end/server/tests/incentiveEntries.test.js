/**
 * Roav Points totals and the all-entries view (routes/incentives.js):
 *   GTM member  → /me/totals over ALL their orders (not one page), own figures only;
 *   Accounts    → everyone's entries + month statements, READ-ONLY;
 *   other teams → 403 on every all-people view;
 *   totals      → equal the sum of the entries they summarise.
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
const { monthOf, monthStart, addMonths } = await import('../services/incentives/months.js');
const { parseEntryFilters } = await import('../services/incentives/entries.js');

const BASE = '/api/v1/incentives';
const PW = 'SecurePass123!';
const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
// One server bound to 127.0.0.1 for the whole file. supertest's default (bind
// `::` port 0 per request) can share a port with another IPv4-only local server
// on this Mac and get its 404 — a flake, not a failure of the code under test.
let server;
async function signIn(email) {
  const agent = request.agent(server);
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

// Fixed dates in the middle of last month, so "this month so far" never matters.
const month = addMonths(monthOf(new Date()), -1);
const day = (d, h = 12) => new Date(monthStart(month).getTime() + (d - 1) * 864e5 + h * 36e5);
const ymd = (d) => new Date(day(d).getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
const order = () => new mongoose.Types.ObjectId();
const row = (user, centi, extra = {}) => ({
  key: `k:${new mongoose.Types.ObjectId()}`, type: 'earn', month, earnerKey: `u:${user._id}`, earnerUser: user._id,
  earnerName: user.name, share: 1, order: order(), orderNumber: '#ABC', component: 'core',
  centi, flatCenti: centi, rulesVersion: 1, eventAt: day(5), inputs: { valueExGst: 10000 }, ...extra,
});

describe('Roav Points — GTM totals and the Accounts all-entries view', () => {
  let admin; let asha; let bilal; let accounts; let accountsOff; let ops; let mktHead; let gtmHead;
  let o1; let o2;
  beforeAll(async () => {
    await dbHandler.connect();
    server = await new Promise((resolve) => { const srv = app.listen(0, '127.0.0.1', () => resolve(srv)); });
    await Promise.all([IncentiveLedgerEntry.init(), IncentiveMonth.init(), IncentiveOrderFlag.init(), IncentiveRuleSet.init()]);
  });
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    gtmHead = await makeUser('Gtm Head', 'staff', { team: 'sales', isHead: true, active: true });
    asha = await makeUser('Asha', 'staff', { team: 'sales', subRole: 'lead', active: true });
    bilal = await makeUser('Bilal', 'staff', { team: 'sales', subRole: 'lead', active: true });
    accounts = await makeUser('Anu Accounts', 'staff', { team: 'accounts', active: true });
    accountsOff = await makeUser('Old Accounts', 'staff', { team: 'accounts', active: true });
    ops = await makeUser('Ops Person', 'staff', { team: 'operations', active: true });
    mktHead = await makeUser('Mkt Head', 'staff', { team: 'marketing', isHead: true, active: true });
    o1 = order(); o2 = order();
    await IncentiveLedgerEntry.insertMany([
      // Asha, order 1 (₹10,000): two lines + the paid-order bonus = 150 pts.
      row(asha.user, 10000, { order: o1, orderNumber: '#1001', eventAt: day(3) }),
      row(asha.user, 4000, { order: o1, orderNumber: '#1001', eventAt: day(3) }),
      row(asha.user, 1000, { order: o1, orderNumber: '#1001', component: 'order', eventAt: day(3) }),
      // Asha, order 2 (₹20,000): earned 80, then returned (−80) → fully reversed, value not counted.
      row(asha.user, 8000, { order: o2, orderNumber: '#1002', eventAt: day(10), inputs: { valueExGst: 20000 } }),
      row(asha.user, -8000, { order: o2, orderNumber: '#1002', type: 'reverse', reason: 'return', eventAt: day(20), inputs: {} }),
      // Asha, a Google review bonus (no order): +5.
      row(asha.user, 500, { order: null, orderNumber: '', component: 'review', eventAt: day(12), inputs: { customerName: 'R' } }),
      // Bilal, one order (₹5,000): 50 pts.
      row(bilal.user, 5000, { orderNumber: '#2001', eventAt: day(15), inputs: { valueExGst: 5000 } }),
    ]);
    // Deactivate one Accounts login after it signed in: the session keeps working, the role does not.
    await User.updateOne({ _id: accountsOff.user._id }, { $set: { 'staff.active': false } });
  });
  afterEach(async () => {
    // The ledger model refuses deletes (append-only), so clear the raw collection.
    await Promise.all([IncentiveLedgerEntry.collection.deleteMany({}), User.deleteMany({}), IncentiveMonth.deleteMany({})]);
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  // ── GTM: their own totals ──────────────────────────────────────────────────

  test('GTM /me/totals covers every order of the month, only their own', async () => {
    const res = await asha.s.get(`/me/totals?month=${month}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      points: 155, bonusPoints: 10, reviewPoints: 5, reversedPoints: -80,
      orders: 1, reversedOrders: 1, orderValue: 10000, pendingOrders: 0, pendingCapped: false,
    });
    // Bilal's figures are his own, never Asha's.
    const b = await bilal.s.get(`/me/totals?month=${month}`);
    expect(b.body).toMatchObject({ points: 50, orders: 1, orderValue: 5000 });
  });

  test('GTM totals equal the sum of every page of their order list, and the statement', async () => {
    const totals = (await asha.s.get(`/me/totals?month=${month}`)).body;
    let cursor = null; let sum = 0; let pages = 0;
    do {
      const page = (await asha.s.get(`/me/orders?month=${month}&limit=1${cursor ? `&cursor=${cursor}` : ''}`)).body;
      sum += page.orders.reduce((a, o) => a + o.points, 0);
      cursor = page.nextCursor; pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(2); // the totals are not just page 1
    // Order rows + the review bonus (listed in its own box) = the total.
    expect(sum + totals.reviewPoints).toBeCloseTo(totals.points, 2);
    const me = (await asha.s.get(`/me?month=${month}`)).body;
    expect(me.statement.ledgerPoints).toBeCloseTo(totals.points, 2);
  });

  test('a GTM member cannot reach the all-entries views', async () => {
    for (const who of [asha, gtmHead]) {
      expect((await who.s.get('/entries')).status).toBe(403);
      expect((await who.s.get('/entries/totals')).status).toBe(403);
      expect((await who.s.get(`/months/${month}`)).status).toBe(403);
    }
  });

  test('a person with no entries gets zero totals, not an error', async () => {
    const res = await ops.s.get(`/me/totals?month=${month}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ points: 0, orders: 0, orderValue: 0 });
  });

  // ── Accounts: everyone, read-only ──────────────────────────────────────────

  test('Accounts sees every entry with person, points, order, date and status', async () => {
    const res = await accounts.s.get(`/entries?from=${ymd(1)}&to=${ymd(28)}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.entries).toHaveLength(7);
    expect(res.body.nextCursor).toBeNull();
    // Newest first.
    const times = res.body.entries.map((e) => new Date(e.eventAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    const returned = res.body.entries.find((e) => e.type === 'reverse');
    expect(returned).toMatchObject({
      orderNumber: '#1002', order: String(o2), points: -80, status: 'reversed', reason: 'return',
      month, monthStatus: 'open', person: { earnerKey: `u:${asha.user._id}`, name: 'Asha' },
    });
    const review = res.body.entries.find((e) => e.component === 'review');
    expect(review).toMatchObject({ order: null, points: 5, status: 'earned' });
  });

  test('totals equal the sum of every entry across every page (cursor pages, no duplicates)', async () => {
    const q = `from=${ymd(1)}&to=${ymd(28)}`;
    const totals = (await accounts.s.get(`/entries/totals?${q}`)).body;
    const seen = new Set(); let sum = 0; let cursor = null; let pages = 0;
    do {
      const page = (await accounts.s.get(`/entries?${q}&limit=2${cursor ? `&cursor=${cursor}` : ''}`)).body;
      for (const e of page.entries) { expect(seen.has(e._id)).toBe(false); seen.add(e._id); sum += e.points; }
      cursor = page.nextCursor; pages += 1;
    } while (cursor && pages < 20);
    expect(seen.size).toBe(7);
    expect(pages).toBe(4);
    expect(totals.totals).toMatchObject({
      entries: 7, points: 205, earnedPoints: 285, reversedPoints: -80, orders: 3, orderValue: 35000,
    });
    expect(sum).toBeCloseTo(totals.totals.points, 2);
    // Per person adds up to the whole.
    expect(totals.byPerson.reduce((a, p) => a + p.points, 0)).toBeCloseTo(totals.totals.points, 2);
    expect(totals.byPerson.find((p) => p.name === 'Asha')).toMatchObject({ points: 155, orders: 2, entries: 6 });
    expect(totals.people.map((p) => p.name)).toEqual(['Asha', 'Bilal']);
  });

  test('entries with the same time page by id without skipping any', async () => {
    const same = day(25);
    await IncentiveLedgerEntry.insertMany(Array.from({ length: 5 }, () => row(bilal.user, 100, { eventAt: same })));
    const q = `from=${ymd(25)}&to=${ymd(25)}`;
    const ids = []; let cursor = null;
    do {
      const page = (await accounts.s.get(`/entries?${q}&limit=2${cursor ? `&cursor=${cursor}` : ''}`)).body;
      ids.push(...page.entries.map((e) => e._id));
      cursor = page.nextCursor;
    } while (cursor && ids.length < 20);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });

  test('filters: person, status and date range — totals follow the same filter', async () => {
    const person = `u:${bilal.user._id}`;
    const byPerson = (await accounts.s.get(`/entries?from=${ymd(1)}&to=${ymd(28)}&person=${person}`)).body;
    expect(byPerson.entries.map((e) => e.orderNumber)).toEqual(['#2001']);
    const t1 = (await accounts.s.get(`/entries/totals?from=${ymd(1)}&to=${ymd(28)}&person=${person}`)).body;
    expect(t1.totals).toMatchObject({ entries: 1, points: 50, orders: 1, orderValue: 5000 });
    // The people picker still lists everyone in the range.
    expect(t1.people).toHaveLength(2);

    const rev = (await accounts.s.get(`/entries?from=${ymd(1)}&to=${ymd(28)}&status=reversed`)).body;
    expect(rev.entries.map((e) => e.status)).toEqual(['reversed']);
    const t2 = (await accounts.s.get(`/entries/totals?from=${ymd(1)}&to=${ymd(28)}&status=reversed`)).body;
    expect(t2.totals).toMatchObject({ entries: 1, points: -80, orders: 0 });

    // 1st–5th only: order #1001 (on the 3rd), nothing after.
    const early = (await accounts.s.get(`/entries/totals?from=${ymd(1)}&to=${ymd(5)}`)).body;
    expect(early.totals).toMatchObject({ entries: 3, points: 150, orders: 1, orderValue: 10000 });
  });

  test('bad filters are refused with 400', async () => {
    for (const q of ['from=2026-13-01', 'person=bob', 'status=paid', `from=${ymd(10)}&to=${ymd(2)}`, 'from=2020-01-01&to=2026-01-01', 'cursor=nope']) {
      expect((await accounts.s.get(`/entries?${q}`)).status).toBe(400);
    }
  });

  test('Accounts reads month statements and any person, but cannot change anything', async () => {
    const m = await accounts.s.get(`/months/${month}`);
    expect(m.status).toBe(200);
    expect(m.body.statements.map((s) => s.name).sort()).toEqual(['Asha', 'Bilal']);
    expect(m.body.totalPayout).toBeGreaterThanOrEqual(0);
    expect((await accounts.s.get(`/people/u:${asha.user._id}/rows?month=${month}`)).status).toBe(200);
    expect((await accounts.s.get(`/team?month=${month}`)).status).toBe(200);
    // Admin-only: rules, month close, payroll CSV, order flags, sweep.
    expect((await accounts.s.get('/rules')).status).toBe(403);
    expect((await accounts.s.post('/rules', { rules: {} })).status).toBe(403);
    expect((await accounts.s.get('/months')).status).toBe(403);
    for (const a of ['lock', 'recompute', 'approve', 'reopen']) {
      expect((await accounts.s.post(`/months/${month}/${a}`, { reason: 'trying it' })).status).toBe(403);
    }
    expect((await accounts.s.get(`/months/${month}/export.csv`)).status).toBe(403);
    expect((await accounts.s.get(`/orders/${o1}`)).status).toBe(403);
    expect((await accounts.s.put(`/orders/${o1}/flag`, { specialSourcing: true })).status).toBe(403);
    expect((await accounts.s.post('/sweep')).status).toBe(403);
    expect(await IncentiveMonth.countDocuments({})).toBe(0);
    expect(await IncentiveOrderFlag.countDocuments({})).toBe(0);
  });

  test('admin sees the same entries and totals as Accounts', async () => {
    const q = `from=${ymd(1)}&to=${ymd(28)}`;
    const [a, b] = await Promise.all([admin.s.get(`/entries/totals?${q}`), accounts.s.get(`/entries/totals?${q}`)]);
    expect(a.status).toBe(200);
    expect(a.body.totals).toEqual(b.body.totals);
  });

  test('other teams and a deactivated Accounts login get 403', async () => {
    for (const who of [ops, mktHead]) {
      expect((await who.s.get('/entries')).status).toBe(403);
      expect((await who.s.get('/entries/totals')).status).toBe(403);
      expect((await who.s.get(`/months/${month}`)).status).toBe(403);
      expect((await who.s.get(`/people/u:${asha.user._id}/rows`)).status).toBe(403);
      expect((await who.s.get('/team')).status).toBe(403);
    }
    // A deactivated staff login is refused before Roav Points (staffOrAdmin) or by it.
    expect((await accountsOff.s.get('/entries')).status).toBeGreaterThanOrEqual(401);
    expect((await accountsOff.s.get('/entries')).status).toBeLessThan(500);
  });
});

describe('parseEntryFilters', () => {
  const now = new Date('2026-11-20T10:00:00Z');
  test('defaults to this IST month so far, `to` inclusive', () => {
    const f = parseEntryFilters({}, now);
    expect(f).toMatchObject({ from: '2026-11-01', to: '2026-11-20', person: null, type: null });
    expect(f.start.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(f.end.toISOString()).toBe('2026-11-20T18:30:00.000Z');
  });
  test('maps the status words to ledger types', () => {
    expect(parseEntryFilters({ status: 'earned' }, now).type).toBe('earn');
    expect(parseEntryFilters({ status: 'reversed' }, now).type).toBe('reverse');
  });
  test('a one-day range is allowed; more than 370 days is not', () => {
    expect(() => parseEntryFilters({ from: '2026-11-05', to: '2026-11-05' }, now)).not.toThrow();
    expect(() => parseEntryFilters({ from: '2025-01-01', to: '2026-11-05' }, now)).toThrow(/370 days/);
  });
});
