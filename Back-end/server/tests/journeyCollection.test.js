/**
 * Customer behaviour, collecting (routes/visits.js, services/journey/*).
 *
 * Invariants:
 *   - a batch sent twice, or late, counts once;
 *   - without a yes there is no visitor id and no account, whatever the browser sends;
 *   - a sale is a sale only if OUR order says it is paid;
 *   - reaching a later step counts the earlier ones: logged-in shoppers never "drop off" at login;
 *   - bots, staff pages, junk and a switched-off feature leave nothing behind;
 *   - nothing personal is stored.
 *
 * Also on a real server: JOURNEY_TEST_REDIS_URL=redis://127.0.0.1:6399 npx jest tests/journeyCollection
 */
import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import Redis from 'ioredis';
import * as dbHandler from './db-handler.js';
import { FakeJourneyRedis } from './helpers/fakeJourneyRedis.js';

const REAL_URL = process.env.JOURNEY_TEST_REDIS_URL;
const redis = REAL_URL ? new Redis(REAL_URL) : new FakeJourneyRedis();
let healthy = true;
jest.unstable_mockModule('../services/redisClient.js', () => ({
  getRedisClient: () => redis, isRedisHealthy: () => healthy, redisClient: redis,
}));
const isFeatureOn = jest.fn();
jest.unstable_mockModule('../services/featureFlagService.js', () => ({ isFeatureOn, default: { isFeatureOn } }));
const counters = new Map();
jest.unstable_mockModule('../middleware/rate-limit/redisClient.js', () => ({
  redisClient: { eval: async (_lua, _n, key) => { counters.set(key, (counters.get(key) ?? 0) + 1); return [counters.get(key), 60]; } },
  checkRedisHealth: async () => true, isRedisHealthy: () => true, markRedisDown: () => {},
}));

const { default: visitsRoutes } = await import('../routes/visits.js');
const { cleanBatch, pagePath } = await import('../services/journey/cleanBatch.js');
const { closeVisits } = await import('../services/journey/closeVisits.js');
const { foldVisit } = await import('../services/journey/foldVisit.js');
const { forgetFlag, linkAccount } = await import('../services/journey/journeyService.js');
const { istDay, dayStart, isDay } = await import('../services/journey/istDay.js');
const { default: JourneyVisit } = await import('../models/JourneyVisit.js');
const { default: Order } = await import('../models/Order.js');
const { MAX_NEW_VISITS_PER_10_MIN_PER_IP, STAGE, VISIT_TYPES } = await import('../config/journey.js');

const app = express();
app.use('/visits', visitsRoutes);

const PHONE = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const HOUR = 3_600_000;
const P1 = 'a'.repeat(24);
const P2 = 'b'.repeat(24);
const visitId = (n) => `visit-${String(n).padStart(10, '0')}`;
const VISITOR = 'visitor-00000001';
const batch = (events, over = {}) => ({ s: visitId(1), b: 'tab1', e: events.map((e, i) => ({ n0: i, ...e })), ...over });
const send = (body, headers = {}) => request(app).post('/visits/batch')
  .set({ 'User-Agent': PHONE, 'Content-Type': 'text/plain', ...headers }).send(JSON.stringify(body));
const close = (after = HOUR) => closeVisits({ now: Date.now() + after });
const saved = (n = 1) => JourneyVisit.findById(visitId(n)).lean();
const order = async (paymentStatus, source = 'web') => {
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({ _id, paymentStatus, source, orderNumber: String(_id) });
  return String(_id);
};

beforeAll(() => dbHandler.connect());
afterAll(async () => { await dbHandler.closeDatabase(); if (REAL_URL) redis.disconnect(); });
beforeEach(async () => {
  healthy = true;
  counters.clear();
  forgetFlag();
  isFeatureOn.mockResolvedValue(true);
  await Promise.all([redis.flushdb(), JourneyVisit.deleteMany({}), Order.collection.deleteMany({})]);
});

describe('what gets in', () => {
  test('switched off: nothing is kept', async () => {
    isFeatureOn.mockResolvedValue(false);
    expect((await send(batch([{ k: 'page', p: '/' }]))).body).toEqual({ on: false });
    expect(await close()).toEqual({ saved: 0, waiting: 0 });
  });

  test('bots leave nothing', async () => {
    await send(batch([{ k: 'page', p: '/' }]), { 'User-Agent': 'Googlebot/2.1' });
    expect((await close()).saved).toBe(0);
  });

  test('junk, unknown kinds, staff pages and oversized bodies are refused', async () => {
    for (const body of [[], {}, { s: 'short', b: 'tab1', e: [] }, batch([{ k: 'password' }]), batch([{ k: 'page', p: '/admin/orders' }]), batch([{ k: 'product', id: { $gt: '' } }])]) {
      expect((await send(body)).status).toBe(400);
    }
    expect((await send({ ...batch([{ k: 'page', p: '/' }]), junk: 'x'.repeat(20_000) })).status).toBe(413);
  });

  test('new visits from one address are limited; a visit already open carries on', async () => {
    const from = { 'cf-connecting-ip': '203.0.113.5' };
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development'; // the limiter is off in tests
    try {
    await send(batch([{ k: 'page', p: '/' }], { s: visitId(0) }), from);
    for (const key of [...counters.keys()]) if (key.includes('visits-new')) counters.set(key, MAX_NEW_VISITS_PER_10_MIN_PER_IP);
    expect((await send(batch([{ k: 'page', p: '/' }], { s: visitId(2) }), from)).status).toBe(429);
    expect((await send(batch([{ k: 'page', p: '/cart', n0: 5 }], { s: visitId(0) }), from)).status).toBe(204);
    } finally { process.env.NODE_ENV = env; }
  });

  test('Redis down is a quiet 503', async () => {
    healthy = false;
    const quiet = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await send(batch([{ k: 'page', p: '/' }]))).status).toBe(503);
    quiet.mockRestore();
  });

  test('emails, phone numbers, private links and order ids are removed', () => {
    const kept = cleanBatch(batch([
      { k: 'search', q: 'Call 98765 43210 me@x.in  WHEELS', n: 3 },
      { k: 'page', p: '/reset-password?token=secret123' }, { k: 'page', p: '/rate/secret123' },
      { k: 'page', p: `/order/${P1}/success` }, { k: 'pay_fail', o: P1, r: 'card <script>' },
    ]));
    expect(kept.events.map((e) => e.q ?? e.p ?? e.r)).toEqual([
      'call [number] [email] wheels', '/reset-password', '/rate', '/order/…/success', 'cardscript',
    ]);
  });

  test('ordinary searches keep their numbers', () => {
    expect(cleanBatch(batch([{ k: 'search', q: 'hilux 2026 265/65 R17', n: 0 }])).events[0].q).toBe('hilux 2026 265/65 r17');
    expect(pagePath('/categories/alloy-wheels/')).toBe('/categories/alloy-wheels');
  });
});

describe('one visit, one record', () => {
  test('a batch sent twice counts once', async () => {
    const body = batch([{ k: 'page', p: '/' }, { k: 'product', id: P1 }]);
    await send(body); await send(body);
    await close();
    expect(await JourneyVisit.countDocuments()).toBe(1);
    expect(await saved()).toMatchObject({ pages: 1, products: [new mongoose.Types.ObjectId(P1)], device: 'mobile', stage: STAGE.product });
  });

  test('two tabs are one visit; both are counted', async () => {
    await send(batch([{ k: 'page', p: '/' }]));
    await send(batch([{ k: 'page', p: '/cart' }], { b: 'tab2' }));
    await close();
    expect(await saved()).toMatchObject({ pages: 2 });
  });

  test('not saved while the visitor may still be there, and gone from Redis once saved', async () => {
    await send(batch([{ k: 'page', p: '/' }]));
    expect((await close(29 * 60_000)).saved).toBe(0);
    expect((await close()).saved).toBe(1);
    expect((await close(2 * HOUR)).saved).toBe(0);
  });

  test('a visitor who comes back while it is being saved is not lost', async () => {
    await send(batch([{ k: 'page', p: '/' }]));
    const store = await import('../services/journey/journeyStore.js');
    expect(await store.forget(visitId(1), 'an older time')).toBe(0);
    expect((await close()).saved).toBe(1);
  });
});

describe('being remembered', () => {
  const user = new mongoose.Types.ObjectId();

  test('without a yes: no visitor id, no account, even if the browser sends them', async () => {
    await send(batch([{ k: 'page', p: '/' }], { v: VISITOR, r: 1, u: 1 }));
    expect(await linkAccount(visitId(1), user)).toBe(false);
    await close();
    expect(await saved()).toMatchObject({ visitor: null, user: null, returning: false });
  });

  test('with a yes: the visitor and, after login, the account', async () => {
    await send(batch([{ k: 'page', p: '/' }], { v: VISITOR, c: 1, r: 1 }));
    expect(await linkAccount(visitId(1), user)).toBe(true);
    await close();
    expect(await saved()).toMatchObject({ visitor: VISITOR, user, returning: true });
  });

  test('a later no forgets them in the open visit and in the saved ones', async () => {
    await send(batch([{ k: 'page', p: '/' }], { v: VISITOR, c: 1 }));
    await linkAccount(visitId(1), user);
    await close();
    await send(batch([{ k: 'page', p: '/' }], { v: VISITOR, c: 1, s: visitId(2) }));
    const res = await request(app).post('/visits/forget').set('Content-Type', 'text/plain').send(JSON.stringify({ v: VISITOR, s: visitId(2) }));
    expect(res.status).toBe(204);
    await close();
    expect(await JourneyVisit.countDocuments({ $or: [{ visitor: { $ne: null } }, { user: { $ne: null } }] })).toBe(0);
    expect(await JourneyVisit.countDocuments()).toBe(2);
  });
});

describe('payment comes from the order', () => {
  const paying = (o) => batch([{ k: 'cart_add', id: P1 }, { k: 'checkout', s: 'payment' }, { k: 'pay_open', o }], { u: 1 });

  test('paid', async () => {
    await send(paying(await order('paid')));
    await close();
    expect(await saved()).toMatchObject({ stage: STAGE.order, outcome: 'paid', leftInCart: [] });
  });

  test('refunded later was still a sale', async () => {
    await send(paying(await order('refunded')));
    await close();
    expect((await saved()).outcome).toBe('paid');
  });

  test('a made-up order, or one that is not from the website, is no sale', async () => {
    await send(paying('c'.repeat(24)));
    await close();
    expect(await saved()).toMatchObject({ stage: STAGE.payment, outcome: null });
    await send({ ...paying(await order('paid', 'offline')), s: visitId(2) });
    await close();
    expect((await saved(2)).outcome).toBeNull();
  });

  test('waits for a payment that is still being confirmed, but not for ever', async () => {
    const id = await order('pending');
    await send(paying(id));
    expect(await close(HOUR)).toEqual({ saved: 0, waiting: 1 });
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { paymentStatus: 'paid' } });
    await close(2 * HOUR);
    expect((await saved()).outcome).toBe('paid');

    await send({ ...paying(await order('pending')), s: visitId(2) });
    await close(4 * HOUR);
    expect(await saved(2)).toMatchObject({ stage: STAGE.payment, outcome: 'unpaid' });
  });

  test('one order paid on a second visit is one sale, on that visit', async () => {
    const id = await order('paid');
    await send(paying(id));
    await send({ ...paying(id), s: visitId(2) });
    await close();
    expect([(await saved(1)).outcome, (await saved(2)).outcome]).toEqual(['unpaid', 'paid']);
  });

  test('no order id is stored', async () => {
    const id = await order('paid');
    await send(paying(id));
    await close();
    expect(JSON.stringify(await saved())).not.toContain(id);
  });
});

describe('the furthest step reached', () => {
  const at = Date.parse('2026-12-31T10:00:00+05:30');
  const fold = (events, meta = {}, o = null) =>
    foldVisit({ visit: visitId(1), events: events.map((e, i) => ({ i: String(i), at: at + i * 1000, ...e })), meta, order: o });

  test.each([
    ['one page', [{ k: 'page', p: '/' }], {}, 'visit'],
    ['a product', [{ k: 'product', id: P1 }], {}, 'product'],
    ['cart, not logged in', [{ k: 'cart_add', id: P1 }], {}, 'cart'],
    ['logged in before, cart', [{ k: 'cart_add', id: P1 }], { signedIn: '1' }, 'login'],
    ['logged in, only browsing', [{ k: 'product', id: P1 }], { signedIn: '1' }, 'product'],
    ['logged in here', [{ k: 'cart_add', id: P1 }, { k: 'page', p: '/login' }, { k: 'login_ok' }], {}, 'login'],
    ['failed login', [{ k: 'cart_add', id: P1 }, { k: 'page', p: '/login' }, { k: 'login_fail', r: 'wrong_details' }], {}, 'cart'],
    ['checkout with a cart from another day', [{ k: 'checkout', s: 'address' }], { signedIn: '1' }, 'checkout'],
    ['payment window', [{ k: 'pay_open' }], { signedIn: '1' }, 'payment'],
  ])('%s', (_name, events, meta, stage) => expect(fold(events, meta).stage).toBe(STAGE[stage]));

  test.each([
    ['browsing', [{ k: 'page', p: '/' }], {}],
    ['high_interest', [{ k: 'product', id: P1 }, { k: 'product', id: P1 }, { k: 'product', id: P1 }], {}],
    ['repeated_search', [{ k: 'search', q: 'fog lamp', n: 0 }, { k: 'search', q: 'fog light', n: 0 }], {}],
    ['browsing', [{ k: 'search', q: 'fog lamp', n: 0 }, { k: 'search', q: 'fog lamp', n: 0 }], {}],
    ['cart_left', [{ k: 'cart_add', id: P1 }], { signedIn: '1' }],
    ['login_left', [{ k: 'cart_add', id: P1 }, { k: 'page', p: '/login' }], {}],
    ['cart_left', [{ k: 'cart_add', id: P1 }, { k: 'page', p: '/login' }, { k: 'login_away' }], {}],
    ['checkout_left', [{ k: 'checkout', s: 'address' }], { signedIn: '1' }],
    ['payment_left', [{ k: 'pay_open' }], { signedIn: '1' }],
  ])('kind of visit: %s', (type, events, meta) => expect(VISIT_TYPES[fold(events, meta).type]).toBe(type));

  test('paid is converted', () => {
    expect(VISIT_TYPES[fold([{ k: 'pay_open' }], { signedIn: '1' }, { paid: true }).type]).toBe('converted');
  });

  test('a wrong password is not a technical fault; a server fault is', () => {
    expect(fold([{ k: 'login_fail', r: 'wrong_details' }, { k: 'login_fail', r: 'server_500' }, { k: 'error', f: 'checkout', r: 'quote' }]).problems)
      .toEqual([
        { kind: 'login', code: 'wrong_details', technical: false },
        { kind: 'login', code: 'server_500', technical: true },
        { kind: 'checkout', code: 'quote', technical: true },
      ]);
  });

  test('our own refusal (sold out, wrong address) is not a technical fault', () => {
    const codes = ['place-order.409', 'place-order.500', 'place-order.429', 'open'];
    expect(fold(codes.map((r) => ({ k: 'error', f: 'checkout', r }))).problems.map((x) => x.technical)).toEqual([false, true, true, true]);
  });

  test('left to log in with Google: nothing is claimed unless they are seen coming back', () => {
    const away = [{ k: 'cart_add', id: P1 }, { k: 'page', p: '/login' }, { k: 'login_away' }];
    expect(fold(away).login).toBe('away');
    expect(fold([...away, { k: 'login_ok' }])).toMatchObject({ login: 'here', stage: STAGE.login });
  });

  test('an item taken out again is not left in the cart', () => {
    const doc = fold([{ k: 'cart_add', id: P1 }, { k: 'cart_add', id: P2 }, { k: 'cart_remove', id: P1 }]);
    expect(doc.carted).toEqual([P1, P2]);
    expect(doc.leftInCart).toEqual([P2]);
  });
});

describe('the route, where they left, and why', () => {
  const at = Date.parse('2027-01-02T10:00:00+05:30');
  const page = (p, sec = 0) => ({ k: 'page', p, sec });
  /** `sec`: when it happened, seconds into the visit. */
  const fold = (events, meta = {}, o = null) => foldVisit({
    visit: visitId(1), events: events.map(({ sec, ...e }, i) => ({ i: String(i), at: at + (sec ?? i) * 1000, ...e })), meta, order: o,
  });
  const why = (...args) => { const { exitArea, reason } = fold(...args); return [exitArea, reason]; };

  test('the owner\'s example: home, products, home, a product, home, login, gone', () => {
    const doc = fold([page('/', 0), page('/products', 5), page('/', 20), page('/products/wheel', 30), { k: 'product', id: P1, sec: 31 }, page('/', 90), page('/login', 95), { k: 'hide', sec: 107 }]);
    expect(doc.steps.map((s) => [s.p, s.sec])).toEqual([['/', 5], ['/products', 15], ['/', 10], ['/products/wheel', 60], ['/', 5], ['/login', 12]]);
    expect(doc).toMatchObject({ route: 'home>products>home>product>home>login', exitArea: 'login', reason: 'login_not_tried', seconds: 107, did: ['product', 'login_open'] });
  });

  const CHECKOUT = [{ k: 'cart_add', id: P1 }, page('/checkout', 1), { k: 'checkout', s: 'payment' }];
  const IN = { signedIn: '1' };
  test.each([
    ['wrong password', [page('/login'), { k: 'login_fail', r: 'wrong_details' }], {}, ['login', 'login_refused']],
    ['wrong password, then home', [page('/login'), { k: 'login_fail', r: 'wrong_details' }, page('/', 2)], {}, ['home', 'login_refused']],
    ['wrong password, then went on shopping', [page('/login'), { k: 'login_fail', r: 'wrong_details' }, page('/products/wheel', 2), { k: 'product', id: P1 }, page('/blog', 4)], {}, ['articles', 'unknown']],
    ['our server failed at login', [page('/login'), { k: 'login_fail', r: 'server_500' }], {}, ['login', 'site_error']],
    ['off to Google', [page('/login'), { k: 'login_away' }], {}, ['login', 'social_login']],
    ['search with nothing', [page('/products/search'), { k: 'search', q: 'fog lamp', n: 0 }], {}, ['search', 'search_empty']],
    ['search with results', [page('/products/search'), { k: 'search', q: 'fog lamp', n: 4 }], {}, ['search', 'unknown']],
    ['WhatsApp', [page('/products/wheel'), { k: 'contact', r: 'whatsapp' }], {}, ['product', 'contacted']],
    ['looked at the cart', [{ k: 'cart_add', id: P1 }, page('/cart', 1)], {}, ['cart', 'cart_seen']],
    ['address not finished', [page('/checkout'), { k: 'checkout', s: 'address' }], IN, ['checkout', 'checkout_unfinished']],
    ['sold out at checkout', [...CHECKOUT, { k: 'error', f: 'checkout', r: 'place-order.409' }], IN, ['checkout', 'checkout_refused']],
    ['our fault at checkout', [...CHECKOUT, { k: 'error', f: 'checkout', r: 'place-order.500' }], IN, ['checkout', 'site_error']],
    ['closed the payment window', [...CHECKOUT, { k: 'pay_open' }, { k: 'pay_close' }], IN, ['payment', 'payment_closed']],
    ['declined, then closed: the decline is the reason', [...CHECKOUT, { k: 'pay_open' }, { k: 'pay_fail', r: 'bank' }, { k: 'pay_close' }], IN, ['payment', 'payment_declined']],
    ['gone in 4 seconds', [page('/', 0), { k: 'hide', sec: 4 }], {}, ['home', 'quick_exit']],
    ['one page, read for a while', [page('/', 0), { k: 'hide', sec: 40 }], {}, ['home', 'one_page']],
    ['one page, time not known: not called quick', [page('/', 0)], {}, ['home', 'one_page']],
  ])('%s', (_name, events, meta, expected) => expect(why(events, meta)).toEqual(expected));

  test('bought: no reason for leaving', () => {
    expect(fold([...CHECKOUT, { k: 'pay_open' }], IN, { paid: true }).reason).toBeNull();
  });

  test('time in another tab is not time on the page', () => {
    expect(fold([page('/', 0), { k: 'hide', sec: 10 }, page('/cart', 600), { k: 'hide', sec: 605 }]).steps.map((s) => s.sec)).toEqual([10, 5]);
  });

  test('only a closing tab is not a visit', () => expect(fold([{ k: 'hide' }])).toBeNull());

  test('a very long visit keeps its start and its end, and says how much is missing', () => {
    const { steps, route } = fold(Array.from({ length: 200 }, (_, i) => page(i % 2 ? '/cart' : `/products/p${i}`, i)));
    expect(steps).toHaveLength(60);
    expect(steps[15]).toEqual({ k: 'gap', n: 141 });
    expect(steps.at(-1).p).toBe('/cart');
    expect(route).toBe('product>cart>product>…>cart>product>cart');
  });

  test('saved as folded, without an order id or an exact match to a person', async () => {
    const id = await order('pending');
    await send(batch([{ k: 'page', p: '/' }, { k: 'wish_add', id: P1 }, { k: 'filter', x: 'brand=Bosch' }, { k: 'pay_method', r: 'razorpay' }, { k: 'pay_open', o: id }, { k: 'hide' }]));
    await close(4 * HOUR);
    const doc = await saved();
    expect(doc.steps.map((s) => s.k)).toEqual(['page', 'wish_add', 'filter', 'pay_method', 'pay_open']);
    expect(doc.did).toEqual(['filter', 'wish_add', 'pay_method', 'pay_open']);
    expect(JSON.stringify(doc)).not.toMatch(new RegExp(`${id}|Bosch`));
  });
});

describe('Indian days', () => {
  test('a visit just after midnight in India belongs to the new day', () => {
    expect(istDay(Date.parse('2026-12-31T18:29:59Z'))).toBe('2026-12-31');
    expect(istDay(Date.parse('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    expect(dayStart('2027-01-01').toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
  test('only real days', () => expect(['2026-12-31', '2026-02-31', '31-12-2026', null].map(isDay)).toEqual([true, false, false, false]));
});
