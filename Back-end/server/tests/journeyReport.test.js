/**
 * Customer behaviour, reading (services/journey/report.js, insights.js, routes/journey.js).
 *
 * A small known set of visits, counted by hand, must come out exactly.
 */
import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import * as dbHandler from './db-handler.js';

let user = null;
const real = await import('../middleware/authMiddleware.js');
jest.unstable_mockModule('../middleware/authMiddleware.js', () => ({
  ...real,
  protect: (req, res, next) => { if (!user) return res.status(401).json({}); req.user = user; return next(); },
}));
jest.unstable_mockModule('../services/redisClient.js', () => ({ getRedisClient: () => null, isRedisHealthy: () => false, redisClient: null }));

const { default: journeyRoutes } = await import('../routes/journey.js');
const { buildReport, funnelOf, worstStep } = await import('../services/journey/report.js');
const { insightsOf } = await import('../services/journey/insights.js');
const { getHistory, getProductVisits, getReport, getVisits, parseFilter, saveDays } = await import('../services/journey/reportService.js');
const { foldVisit } = await import('../services/journey/foldVisit.js');
const { default: JourneyVisit } = await import('../models/JourneyVisit.js');
const { default: JourneyDay } = await import('../models/JourneyDay.js');
const { default: Order } = await import('../models/Order.js');
const { default: Category } = await import('../models/Category.js');
const { bucketOf, categoryTree, periodBefore } = await import('../services/journey/productVisits.js');
const { default: Product } = await import('../models/Product.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');

const app = express();
app.use('/journey', journeyRoutes);
app.use((err, _req, res, _next) => res.status(err.statusCode ?? 500).json({ message: err.message }));

const NOW = Date.parse('2026-12-31T15:00:00+05:30');
const DAY = { from: '2026-12-31', to: '2026-12-31' };
const WHEEL = 'a'.repeat(24);
const LAMP = 'b'.repeat(24);
const page = (p) => ({ k: 'page', p });
const add = (id) => ({ k: 'cart_add', id });
const LOGGED_IN = { signedIn: '1' };

let made = 0;
/** One visit, through the real fold, so the report is tested on what is really stored. */
const visit = (events, { meta = {}, order = null, at = '2026-12-31T10:00:00+05:30' } = {}) => {
  made += 1;
  return foldVisit({
    visit: `visit-${String(made).padStart(10, '0')}`,
    events: events.map((e, i) => ({ i: String(i), at: Date.parse(at) + i * 1000, ...e })),
    meta: { device: 'mobile', source: 'google', ...meta }, order,
  });
};
const save = (visits) => JourneyVisit.insertMany(visits);
const order = (over = {}) => Order.collection.insertOne({
  _id: new mongoose.Types.ObjectId(), source: 'web', paymentStatus: 'paid', createdAt: new Date('2026-12-31T06:00:00Z'), orderNumber: String(Math.random()), ...over,
});

beforeAll(() => dbHandler.connect());
afterAll(() => dbHandler.closeDatabase());
beforeEach(async () => {
  user = null;
  await Promise.all([JourneyVisit, JourneyDay, Order, Product, Category, User, Lead].map((m) => m.collection.deleteMany({})));
});

/** 10 people: 4 only look, 2 open a product, 1 leaves at login, 1 at checkout, 1 at payment, 1 buys. */
const TEN = () => [
  ...Array.from({ length: 4 }, () => visit([page('/')])),
  ...Array.from({ length: 2 }, () => visit([page('/'), page('/products/wheel'), { k: 'product', id: WHEEL }])),
  visit([{ k: 'product', id: WHEEL }, add(WHEEL), page('/cart'), page('/login'), { k: 'login_fail', r: 'wrong_details' }]),
  visit([add(LAMP), { k: 'checkout', s: 'address' }, { k: 'error', f: 'checkout', r: 'place-order.500' }], { meta: LOGGED_IN }),
  visit([add(WHEEL), { k: 'checkout', s: 'payment' }, { k: 'pay_open' }, { k: 'pay_close' }], { meta: { ...LOGGED_IN, device: 'desktop' } }),
  visit([{ k: 'product', id: WHEEL }, add(WHEEL), { k: 'checkout', s: 'payment' }, { k: 'pay_open' }, page('/order/…/success')], { meta: LOGGED_IN, order: { paid: true } }),
];

describe('the funnel', () => {
  test('ten known people', async () => {
    await save(TEN());
    const { funnel, totals, types } = await buildReport(DAY);
    expect(funnel.map((s) => [s.key, s.people, s.left])).toEqual([
      ['visit', 10, 4], ['product', 6, 2], ['cart', 4, 1], ['login', 3, 0], ['checkout', 3, 1], ['payment', 2, 1], ['order', 1, null],
    ]);
    expect(funnel[1]).toMatchObject({ continuedPct: 66.7, leftPct: 33.3, ofAllPct: 60 });
    expect(funnel[2].known).toEqual({ fault: 0, refused: 1 });
    expect(funnel[4].known).toEqual({ fault: 1, refused: 0 });
    expect(funnel[5].known).toEqual({ fault: 0, refused: 0, closed: 1 });
    expect(totals).toMatchObject({ visits: 10, visitors: 10, productViews: 4, withCart: 4, checkouts: 3, payments: 2, paid: 1, abandonedCarts: 3, converted: 1, conversionPct: 10 });
    expect(types.reduce((n, t) => n + t.people, 0)).toBe(10);
    expect(Object.fromEntries(types.map((t) => [t.key, t.people]))).toMatchObject({ login_left: 1, checkout_left: 1, payment_left: 1, converted: 1 });
  });

  test('every stage adds up: continued + left = people', async () => {
    await save(TEN());
    const { funnel } = await buildReport(DAY);
    funnel.slice(0, -1).forEach((s, i) => {
      expect(s.continued + s.left).toBe(s.people);
      expect(s.continued).toBe(funnel[i + 1].people);
    });
  });

  test('one person with three visits is one person, at the furthest they got', async () => {
    const meta = { visitor: 'visitor-00000001' };
    await save([
      visit([page('/')], { meta }),
      visit([add(WHEEL)], { meta: { ...meta, returning: '1' } }),
      visit([add(WHEEL), { k: 'pay_open' }], { meta: { ...meta, ...LOGGED_IN }, order: { paid: true } }),
    ]);
    const { totals, funnel } = await buildReport(DAY);
    expect(totals).toMatchObject({ visits: 3, visitors: 1, remembered: 1, returning: 1, converted: 1, abandonedCarts: 0 });
    expect(funnel.at(-1).people).toBe(1);
  });

  test('left for Google login and not seen again: not counted as leaving at login', async () => {
    await save([...TEN(), visit([add(WHEEL), page('/login'), { k: 'login_away' }])]);
    const { totals, funnel } = await buildReport(DAY);
    expect(totals.leftForSocialLogin).toBe(1);
    expect(funnel[2]).toMatchObject({ people: 4, left: 1 });
  });

  test('nobody at all: zeros and blanks, no division by zero', () => {
    const funnel = funnelOf([]);
    expect(funnel.map((s) => s.people)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(funnel[0].leftPct).toBeNull();
    expect(worstStep(funnel, 30)).toBeNull();
  });

  test('the worst step needs enough people', () => {
    const row = (stage, people) => ({ _id: { stage }, people });
    expect(worstStep(funnelOf([row(0, 40), row(1, 20), row(2, 4)]), 30)).toBe('visit');
    expect(worstStep(funnelOf([row(0, 4), row(1, 2)]), 30)).toBeNull();
  });
});

describe('days, filters and lists', () => {
  test('an Indian day, midnight to midnight, for visits and for orders', async () => {
    await save([
      visit([page('/')], { at: '2026-12-30T23:59:59+05:30' }), visit([page('/')], { at: '2026-12-31T00:00:00+05:30' }),
      visit([page('/')], { at: '2026-12-31T23:59:59+05:30' }), visit([page('/')], { at: '2027-01-01T00:00:00+05:30' }),
    ]);
    await order({ createdAt: new Date('2026-12-30T18:29:59Z') });
    await order({ createdAt: new Date('2026-12-30T18:30:00Z') });
    await order({ createdAt: new Date('2026-12-31T18:29:59Z'), paymentStatus: 'expired' });
    await order({ createdAt: new Date('2026-12-31T18:30:00Z') });
    await order({ source: 'offline' });
    const report = await buildReport(DAY);
    expect(report.totals.visits).toBe(2);
    expect(report.orders).toEqual({ placed: 2, paid: 1 });
  });

  test('filters', async () => {
    await save(TEN());
    const visitsWith = async (f) => (await buildReport({ ...DAY, ...f })).totals.visits;
    expect(await Promise.all([visitsWith({ device: 'desktop' }), visitsWith({ type: 'login_left' }), visitsWith({ product: LAMP }), visitsWith({ source: 'direct' })])).toEqual([1, 1, 1, 0]);
  });

  test('pages, products, searches and faults', async () => {
    await Product.collection.insertOne({ _id: new mongoose.Types.ObjectId(WHEEL), name: 'Wheel', slug: 'wheel' });
    await save([...TEN(), visit([page('/'), page('/products/search'), { k: 'search', q: 'fog lamp', n: 0 }])]);
    const r = await buildReport(DAY);
    expect(r.exitPages.find((p) => p.page === '/')).toEqual({ page: '/', visits: 7, exits: 4, landings: 7, exitPct: 57.1 });
    expect(r.products[0]).toMatchObject({ name: 'Wheel', viewed: 4, carted: 3, notBought: 2 });
    expect(r.unbought.map((p) => [p.name, p.notBought])).toEqual([['Wheel', 2], ['Product no longer in the shop', 1]]);
    expect(r.emptySearches).toEqual([{ term: 'fog lamp', visits: 1, empty: 1, noProduct: 1 }]);
    expect(r.problems).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'checkout', code: 'place-order.500', technical: true, people: 1 })]));
    expect(r.devices).toEqual([{ key: 'mobile', visits: 10, people: 10, carts: 3, paid: 1 }, { key: 'desktop', visits: 1, people: 1, carts: 1, paid: 0 }]);
  });

  test.each([
    [{ from: '2026-12-32' }], [{ from: '2026-12-31', to: '2026-12-01' }], [{ to: '2027-01-01' }],
    [{ device: 'fridge' }], [{ type: { $gt: '' } }], [{ product: 'x' }],
  ])('refuses %j', (query) => expect(() => parseFilter(query, NOW)).toThrow());

  test('older than 90 days is refused rather than shown half empty', async () => {
    await expect(getReport({ from: '2026-09-01', to: '2026-09-07' }, NOW)).rejects.toThrow(/90 days/);
  });

  test('default is the last seven days', () => {
    expect(parseFilter({}, NOW)).toMatchObject({ from: '2026-12-25', to: '2026-12-31' });
  });
});

describe('where they left, routes and single visits', () => {
  const LOGIN = () => visit([page('/'), page('/products'), page('/'), page('/login')]);
  const old = () => { const { steps, seconds, route, did, exitArea, reason, ...doc } = visit([page('/')]); return doc; };

  test('places with their reasons, routes and actions; older visits without steps are left out, not guessed', async () => {
    await save([LOGIN(), LOGIN(), visit([page('/login'), { k: 'login_fail', r: 'wrong_details' }]), visit([add(WHEEL), page('/checkout'), { k: 'pay_open' }], { meta: LOGGED_IN, order: { paid: true } }), old()]);
    const r = await buildReport(DAY);
    expect(r.totals.visits).toBe(5);
    expect(r.leaving).toEqual([{ area: 'login', visits: 3, reasons: [{ reason: 'login_not_tried', visits: 2 }, { reason: 'login_refused', visits: 1 }] }]);
    expect(r.routes[0]).toEqual({ route: ['home', 'products', 'home', 'login'], visits: 2, bought: 0 });
    expect(r.actions).toEqual(expect.arrayContaining([{ key: 'login_open', visits: 3, bought: 0 }, { key: 'pay_open', visits: 1, bought: 1 }]));
  });

  test('filters by place, reason and action', async () => {
    await save([LOGIN(), visit([page('/login'), { k: 'login_fail', r: 'wrong_details' }]), visit([page('/')])]);
    const count = async (f) => (await buildReport({ ...DAY, ...f })).totals.visits;
    expect(await Promise.all([count({ area: 'login' }), count({ reason: 'login_refused' }), count({ did: 'login_fail' }), count({ area: 'home', did: 'login_open' })])).toEqual([2, 1, 1, 0]);
    for (const bad of [{ area: 'moon' }, { reason: { $ne: '' } }, { did: 'page' }]) expect(() => parseFilter(bad, NOW)).toThrow();
  });

  test('single visits: every one once, newest first, over several pages, with the same start time too', async () => {
    await save([...Array.from({ length: 30 }, (_, i) => visit([page('/')], { at: `2026-12-31T10:00:${String(Math.floor(i / 3)).padStart(2, '0')}+05:30` })), old()]);
    const first = await getVisits(DAY, NOW);
    const second = await getVisits({ ...DAY, after: first.next }, NOW);
    expect([first.visits.length, second.visits.length, second.next]).toEqual([25, 5, null]);
    expect(new Set([...first.visits, ...second.visits].map((v) => v.id)).size).toBe(30);
  });

  test('a single visit never says whose it was, nor exactly when', async () => {
    await Product.collection.insertOne({ _id: new mongoose.Types.ObjectId(WHEEL), name: 'Wheel', slug: 'wheel' });
    const userId = new mongoose.Types.ObjectId();
    await save([visit([page('/'), add(WHEEL), page('/cart')], { at: '2026-12-31T10:47:13+05:30', meta: { ...LOGGED_IN, visitor: 'visitor-00000001', user: userId } })]);
    const { visits } = await getVisits(DAY, NOW);
    expect(visits[0]).toMatchObject({ hour: '2026-12-31T04:30:00.000Z', exitArea: 'cart', reason: 'cart_seen' });
    expect(visits[0].steps[1]).toEqual({ k: 'cart_add', product: 'Wheel' });
    expect(JSON.stringify(visits)).not.toMatch(new RegExp(`visitor-0000|${userId}|T05:17`));
  });
});

describe('product visits', () => {
  const AT = Date.parse('2027-01-20T15:00:00+05:30');
  const WEEK = { from: '2027-01-11', to: '2027-01-20' };
  const on = (day) => ({ at: `2027-01-${day}T10:00:00+05:30` });
  const see = (id) => ({ k: 'product', id });
  const [HUB, LAMPS, WHEELS] = ['1', '2', '3'].map((n) => n.repeat(24));
  const oid = (id) => new mongoose.Types.ObjectId(id);
  beforeEach(async () => {
    await Category.collection.insertMany([{ _id: oid(HUB), name: 'Lighting', slug: 'l', parent: null }, { _id: oid(LAMPS), name: 'Fog lamps', slug: 'f', parent: oid(HUB) }, { _id: oid(WHEELS), name: 'Wheels', slug: 'w', parent: null }]);
    await Product.collection.insertMany([
      { _id: oid(WHEEL), name: 'Wheel', slug: 'wheel', isActive: true, price: 100, stock: 'in', categories: [oid(WHEELS)], images: [{ url: 'https://x.test/w.jpg' }, { url: 'https://x.test/2.jpg' }] },
      { _id: oid(LAMP), name: 'Lamp', slug: 'lamp', isActive: true, price: 50, stock: 'out', categories: [oid(LAMPS), oid(HUB)] },
    ]);
  });

  test('views, unique visitors, carts and paid orders per product, counted by hand', async () => {
    const meta = { visitor: 'visitor-00000001' };
    await save([
      visit([see(WHEEL), see(LAMP), see(WHEEL), see(WHEEL), add(WHEEL)], { ...on(12), meta }), // wheel 3, lamp 1
      visit([see(WHEEL)], { ...on(13), meta: { ...meta, returning: '1' } }), // the same person again
      visit([see(WHEEL), see(WHEEL)], on(19)), visit([page('/')], on(19)), visit([see(LAMP)], on(10)),
    ]);
    const made = { createdAt: new Date('2027-01-15T06:00:00Z') };
    await order({ ...made, items: [{ product: oid(WHEEL) }, { product: oid(WHEEL) }] }); // two lines, one order
    await order({ ...made, source: 'offline', items: [{ product: oid(WHEEL) }] });
    await order({ ...made, paymentStatus: 'expired', items: [{ product: oid(LAMP) }] });
    const r = await getProductVisits(WEEK, AT);
    expect(r.products.map(({ name, rank, views, visitors, carted, cartPct, orders, image }) => ({ name, rank, views, visitors, carted, cartPct, orders, image }))).toEqual([
      { name: 'Wheel', rank: 1, views: 6, visitors: 2, carted: 1, cartPct: 50, orders: { web: 1, team: 1 }, image: 'https://x.test/w.jpg' },
      { name: 'Lamp', rank: 2, views: 1, visitors: 1, carted: 0, cartPct: 0, orders: { web: 0, team: 0 }, image: null },
    ]);
    expect(r.totals).toMatchObject({ views: 7, visitors: 2, products: 2, carted: 1, sold: 1 });
    expect(JSON.stringify(r)).not.toContain('visitor-0000');
  });

  test('the totals agree with the other tab', async () => {
    await save([visit([see(WHEEL), see(WHEEL), see(LAMP)], on(12)), visit([see(LAMP)], on(13))]);
    const [mine, theirs] = await Promise.all([getProductVisits(WEEK, AT), getReport(WEEK, AT)]);
    expect(mine.totals.views).toBe(theirs.totals.productViews);
  });

  test('visits saved before counts were kept: one product has its total, several count once each', async () => {
    const before = (events) => { const { viewCounts, ...doc } = visit(events, on(12)); return doc; };
    await save([before([see(WHEEL), see(WHEEL)]), before([see(WHEEL), see(WHEEL), see(LAMP)])]);
    expect((await getProductVisits(WEEK, AT)).products.map((p) => [p.name, p.views])).toEqual([['Wheel', 3], ['Lamp', 1]]);
  });

  test('a category includes what is under it; a product counts once in each group', async () => {
    await save([visit([see(WHEEL), see(LAMP), see(LAMP)], on(12))]);
    const all = await getProductVisits(WEEK, AT);
    expect(all.categories.map((c) => [c.name, c.views, c.products])).toEqual([['Lighting', 2, 1], ['Wheels', 1, 1]]);
    expect(all.categoryOptions.map((c) => c.name)).toEqual(['Lighting', 'Lighting › Fog lamps', 'Wheels']);
    const inside = await getProductVisits({ ...WEEK, category: HUB }, AT);
    expect(inside.products.map((p) => p.name)).toEqual(['Lamp']);
    expect(inside.totals).toMatchObject({ views: 2, visitors: 1 });
    expect(inside.categories.map((c) => c.name)).toEqual(['Fog lamps']);
    expect((await getProductVisits({ ...WEEK, category: '9'.repeat(24) }, AT)).totals.views).toBe(0);
  });

  test('by day, week and month: quiet days are zero, and a person counts once in each', async () => {
    const meta = { visitor: 'visitor-00000001' };
    await save([visit([see(WHEEL)], { ...on(12), meta }), visit([see(WHEEL), see(WHEEL)], { ...on(14), meta }), visit([see(LAMP)], on(18))]);
    const chart = async (by) => (await getProductVisits({ ...WEEK, by }, AT)).chart;
    const days = await chart('day');
    expect(days).toHaveLength(10);
    expect(days.slice(0, 4)).toEqual([{ start: '2027-01-11', views: 0, visitors: 0 }, { start: '2027-01-12', views: 1, visitors: 1 }, { start: '2027-01-13', views: 0, visitors: 0 }, { start: '2027-01-14', views: 2, visitors: 1 }]);
    expect(await chart('week')).toEqual([{ start: '2027-01-11', views: 3, visitors: 1 }, { start: '2027-01-18', views: 1, visitors: 1 }]);
    expect(await chart('month')).toEqual([{ start: '2027-01-01', views: 4, visitors: 2 }]);
    expect([bucketOf('2027-01-17', 'week'), bucketOf('2027-01-18', 'week')]).toEqual(['2027-01-11', '2027-01-18']);
  });

  test('viewed but not sold: enough viewers, and nobody bought it from us anywhere', async () => {
    await save([...Array.from({ length: 10 }, () => visit([see(LAMP), see(WHEEL)], on(12)))]);
    await order({ source: 'offline', createdAt: new Date('2027-01-15T06:00:00Z'), items: [{ product: oid(WHEEL) }] });
    const { unsold, totals } = await getProductVisits(WEEK, AT);
    expect(unsold.map((p) => p.name)).toEqual(['Lamp']);
    expect(totals.unsold).toBe(1);
  });

  test('compared with the days before only when those were fully recorded', async () => {
    await save([visit([see(WHEEL)], on(12)), visit([see(WHEEL), see(WHEEL)], on(19))]);
    const later = await getProductVisits({ from: '2027-01-18', to: '2027-01-20' }, AT);
    expect(later.totals.viewsBefore).toBe(0);
    expect((await getProductVisits({ from: '2027-01-14', to: '2027-01-20' }, AT)).products[0]).toMatchObject({ views: 2, viewsBefore: 1 });
    expect(periodBefore({ from: '2027-01-05', to: '2027-01-08' }, '2026-10-01')).toBeNull(); // 1 January was half a day
    expect(periodBefore({ from: '2027-01-04', to: '2027-01-05' }, '2026-10-01')).toEqual({ from: '2027-01-02', to: '2027-01-03' });
  });

  test.each([[{ category: 'x' }], [{ category: { $ne: '' } }], [{ by: 'year' }], [{ from: '2026-09-01' }]])('refuses %j', async (q) => {
    await expect(getProductVisits({ ...WEEK, ...q }, AT)).rejects.toThrow();
  });

  test('a category that is its own ancestor does not hang', () => {
    const tree = categoryTree([{ _id: 'a', name: 'A', parent: 'b' }, { _id: 'b', name: 'B', parent: 'a' }]);
    expect(tree.above('a')).toEqual(['a', 'b']);
  });
});

describe('daily totals', () => {
  test('saved once per day however often it runs, with nothing that identifies anyone', async () => {
    const userId = new mongoose.Types.ObjectId();
    await save([visit([page('/'), add(WHEEL)], { at: '2026-12-30T10:00:00+05:30', meta: { visitor: 'visitor-00000001', user: userId } })]);
    expect(await saveDays(NOW)).toBe(1);
    expect(await saveDays(NOW)).toBe(1);
    const stored = await JourneyDay.find().lean();
    expect(stored.map((d) => d._id)).toEqual(['2026-12-30']);
    expect(JSON.stringify(stored)).not.toMatch(new RegExp(`visitor-00000001|${userId}`));
    await JourneyVisit.deleteMany({}); // 90 days later
    expect((await getHistory({ from: '2026-12-01', to: '2026-12-31' }, NOW)).days).toMatchObject([{ day: '2026-12-30', visits: 1, people: 1, carts: 1 }]);
  });
});

describe('advice', () => {
  const many = async (n, events, options) => save(Array.from({ length: n }, () => visit(events, options)));

  test('says nothing from a few people', async () => {
    await save(TEN());
    expect(insightsOf(await buildReport(DAY))).toEqual({ enough: false, needed: 30, items: [] });
  });

  test('leaving at login: the numbers, a suggestion, and marked as a pattern, not a fault', async () => {
    await many(75, [add(WHEEL), page('/login')]);
    await many(45, [add(WHEEL), { k: 'checkout', s: 'cart' }], { meta: LOGGED_IN });
    const { items } = insightsOf(await buildReport(DAY));
    const login = items.find((i) => i.key === 'login');
    expect(login.kind).toBe('pattern');
    expect(login.detail).toContain('120 people added products to the cart. 75 of them (62.5%)');
    expect(login.advice).toMatch(/without an account/);
  });

  test('a fault on our side comes first and is called one', async () => {
    await many(40, [add(WHEEL)]);
    await many(3, [{ k: 'checkout', s: 'cart' }, { k: 'error', f: 'checkout', r: 'place-order.500' }], { meta: LOGGED_IN });
    expect(insightsOf(await buildReport(DAY)).items[0]).toMatchObject({ kind: 'fault', title: 'Something broke at checkout for 3 people' });
  });

  test('searches that find nothing', async () => {
    await many(6, [{ k: 'search', q: 'fog lamp', n: 0 }]);
    expect(insightsOf(await buildReport(DAY)).items.find((i) => i.key === 'searches').detail).toContain('“fog lamp” (6 visits)');
  });
});

describe('who may see what', () => {
  const staff = (team, isHead = false, active = true) => ({ _id: new mongoose.Types.ObjectId(), role: 'staff', staff: { team, isHead, active } });
  test.each([
    ['nobody', null, 401, 401],
    ['a customer', { role: 'customer' }, 403, 403],
    ['admin', { _id: new mongoose.Types.ObjectId(), role: 'admin' }, 200, 200],
    ['marketing head', staff('marketing', true), 200, 200],
    ['marketing member', staff('marketing'), 200, 403],
    ['a marketing head who has left', staff('marketing', true, false), 403, 403],
    ['Developer head', staff('developer', true), 200, 403],
    ['developer', staff('developer'), 403, 403],
    ['GTM head', staff('sales', true), 403, 403],
    ['HR head', staff('hr', true), 403, 403],
  ])('%s', async (_name, who, totals, customers) => {
    user = who;
    const status = async (path) => (await request(app).get(path)).status;
    expect(await status('/journey/report')).toBe(totals);
    if (totals === 200) expect((await request(app).get('/journey/report')).body.data.seesCustomers).toBe(customers === 200);
    expect(await status('/journey/history')).toBe(totals);
    expect(await status('/journey/products')).toBe(totals);
    expect(await status('/journey/customers')).toBe(customers);
    expect(await status('/journey/visits')).toBe(customers);
  });
});

describe('customers to follow up', () => {
  test('only people who agreed, got to a cart, and have not paid; and whether Sales has them', async () => {
    user = { _id: new mongoose.Types.ObjectId(), role: 'admin' };
    const [asha, ben, cara] = await Promise.all(['Asha', 'Ben', 'Cara'].map(async (name) => {
      const _id = new mongoose.Types.ObjectId();
      await User.collection.insertOne({ _id, name, role: 'customer', email: `${name}@x.test`, phone: '9000000001' });
      return _id;
    }));
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const known = (id, n) => ({ ...LOGGED_IN, visitor: `visitor-0000000${n}`, user: id });
    await save([
      visit([add(WHEEL), { k: 'checkout', s: 'address' }], { at, meta: known(asha, 1) }),
      visit([add(WHEEL), { k: 'pay_open' }], { at, meta: known(ben, 2) }), // paid afterwards by a link
      visit([page('/')], { at, meta: known(cara, 3) }),
      visit([add(WHEEL)], { at }),
    ]);
    await order({ user: ben, createdAt: new Date() });
    await Lead.collection.insertOne({ linkedUser: asha, status: 'new', assignedRep: null, identityKey: 'x' });
    const { body } = await request(app).get('/journey/customers');
    expect(body.data.customers).toHaveLength(1);
    expect(body.data.customers[0]).toMatchObject({ name: 'Asha', type: 'checkout_left', visits: 1, lead: { status: 'new', taken: false } });
    expect(JSON.stringify(body)).not.toMatch(/x\.test|9000000001/);
  });
});
