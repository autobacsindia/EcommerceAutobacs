/**
 * The "Payment" filter on Order processing / Delivered (utils/teamOrderPayment.js),
 * over HTTP with real auth and a real in-memory Mongo.
 *
 * What must hold:
 *   - Customer already paid = money arrived (paid, refunded, and pay-later paid since);
 *     Pay later = let ship before payment and still owing; All = both, nobody twice;
 *     unpaid / part-paid / cancelled-unpaid orders are in none
 *   - the count, the totals, every page and the export follow the filter, and money
 *     not received is never added into the paid total
 *   - Operations and Procurement see them too, without the payment link or the reason; not asking for the filter
 *     (the mobile app) gives paid orders only, as before
 *   - an unpaid GTM order on accounts' Pay later page opens for them, for nobody new
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { payLaterOrdersFilter } = await import('../utils/teamOrderPayment.js');

jest.setTimeout(120000);
afterAll(() => {
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

const PASSWORD = 'SecurePass123!';
let hash;
let n = 0;
async function login(team, { isHead = false, ...extra } = {}) {
  hash ??= await bcrypt.hash(PASSWORD, 4);
  n += 1;
  const admin = team === 'admin';
  const user = await User.create({
    name: `${team} ${n}`, email: `top-${n}@autobacs.test`, phone: '9000000001', passwordHash: hash,
    role: admin ? 'admin' : 'staff', ...(admin ? {} : { staff: { team, isHead, active: true, ...extra } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
  const get = (path) => request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  return { user, get };
}

const at = (day, h = 10) => new Date(`2026-12-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00+05:30`);
const seller = new mongoose.Types.ObjectId();
const doc = ({ day = 10, amount = 1000, gtm = true, inWork = true, ...extra } = {}) => ({
  _id: new mongoose.Types.ObjectId(), user: new mongoose.Types.ObjectId(), source: gtm ? 'offline' : 'web',
  items: [{ _id: new mongoose.Types.ObjectId(), name: 'Seat cover', price: amount, quantity: 1 }],
  subtotal: amount, totalAmount: amount, shippingAddress: { fullName: 'Test Buyer', phone: '9000000000', city: 'Kochi' },
  createdAt: at(day), listDate: at(day), status: 'processing', paymentStatus: 'paid',
  ...(gtm ? { salesUser: seller, buyerTypeCheck: { status: 'approved', type: 'b2c' } } : {}),
  ...(inWork ? { workflow: { enteredAt: at(day), open: true, lines: [], history: [] } } : {}),
  ...extra,
});
const LATER = (extra = {}) => ({ approvedAt: at(9), approvedByName: 'Acc', reason: 'Regular', ...extra });

let o;
beforeEach(async () => {
  await User.collection.insertOne({ _id: seller, name: 'Test Seller', email: 'seller@autobacs.test', role: 'staff', staff: { team: 'sales', active: true } });
  o = {
    website: doc({ day: 1, amount: 100, gtm: false }),
    gtm: doc({ day: 2, amount: 200 }),
    refunded: doc({ day: 3, amount: 400, gtm: false, paymentStatus: 'refunded' }),
    paidAfterDispatch: doc({ day: 4, amount: 800, status: 'shipped', payLater: LATER({ dispatchedAt: at(3), dueAt: at(6) }) }),
    laterNotSent: doc({ day: 5, amount: 1600, paymentStatus: 'pending', payLater: LATER() }),
    laterShipped: doc({ day: 6, amount: 3200, status: 'shipped', paymentStatus: 'pending', payLater: LATER({ dispatchedAt: at(7), dueAt: at(10) }) }),
    laterDelivered: doc({ day: 7, amount: 6400, status: 'delivered', paymentStatus: 'pending', payLater: LATER({ dispatchedAt: at(8), dueAt: at(11) }) }),
    // In no group:
    laterClosed: doc({ day: 8, amount: 9999, status: 'cancelled', paymentStatus: 'pending', payLater: LATER() }),
    unpaid: doc({ day: 8, amount: 9999, inWork: false, status: 'awaiting_payment', paymentStatus: 'pending', buyerTypeCheck: { status: 'pending', type: 'b2b' } }),
    partPaid: doc({ day: 8, amount: 9999, inWork: false, status: 'awaiting_payment', paymentStatus: 'pending', paymentParts: [{ n: 1, amount: 5000, status: 'paid' }, { n: 2, amount: 4999, status: 'pending' }] }),
  };
  await Order.collection.insertMany(Object.values(o));
});
const ids = (res) => res.body.orders.map((x) => x.id);
const idsOf = (...names) => names.map((k) => String(o[k]._id));
const URL = '/staff/orders/paid?stage=processing';

it('Customer already paid / Pay later / All, with paid and unpaid money kept apart', async () => {
  const acc = await login('accounts');
  const paid = await acc.get(`${URL}&payment=paid`);
  expect(paid.status).toBe(200);
  expect(ids(paid)).toEqual(idsOf('paidAfterDispatch', 'refunded', 'gtm', 'website'));
  expect(paid.body.summary).toEqual({ count: 4, capped: false, total: 1500 });

  const later = await acc.get(`${URL}&payment=pay_later`);
  expect(ids(later)).toEqual(idsOf('laterShipped', 'laterNotSent'));
  expect(later.body.summary).toEqual({ count: 2, capped: false, total: 0, notPaid: { count: 2, total: 4800 } });
  expect(later.body.orders.every((x) => x.paymentStatus === 'pending' && x.payLater.due)).toBe(true);

  const all = await acc.get(`${URL}&payment=all`);
  expect(ids(all)).toEqual(idsOf('laterShipped', 'laterNotSent', 'paidAfterDispatch', 'refunded', 'gtm', 'website'));
  expect(all.body.summary).toEqual({ count: 6, capped: false, total: 1500, notPaid: { count: 2, total: 4800 } });
});

it('a delivered order that still owes is on Delivered, under Pay later', async () => {
  const acc = await login('accounts');
  const res = await acc.get('/staff/orders/paid?stage=delivered&payment=pay_later');
  expect(ids(res)).toEqual(idsOf('laterDelivered'));
});

it('combines with source, dates, amounts, search and the amount sorts', async () => {
  const acc = await login('accounts');
  expect(ids(await acc.get(`${URL}&payment=all&source=website`))).toEqual(idsOf('refunded', 'website'));
  expect(ids(await acc.get(`${URL}&payment=all&from=2026-12-04&to=2026-12-05`))).toEqual(idsOf('laterNotSent', 'paidAfterDispatch'));
  expect(ids(await acc.get(`${URL}&payment=all&min=800&max=1600&sort=amount_asc`))).toEqual(idsOf('paidAfterDispatch', 'laterNotSent'));
  expect(ids(await acc.get(`${URL}&payment=all&sort=amount_desc`))).toEqual(idsOf('laterShipped', 'laterNotSent', 'paidAfterDispatch', 'refunded', 'gtm', 'website'));
  const number = String(o.laterShipped._id).slice(-8);
  expect(ids(await acc.get(`${URL}&payment=pay_later&q=${number}`))).toEqual(idsOf('laterShipped'));
  expect(ids(await acc.get(`${URL}&payment=paid&q=${number}`))).toEqual([]);
});

it.each(['newest', 'oldest', 'amount_desc'])('pages through all of them once each (%s)', async (sort) => {
  const more = Array.from({ length: 40 }, (_, i) => doc({
    day: 11 + (i % 5), amount: 50 + i, gtm: i % 2 === 0,
    ...(i % 4 === 0 ? { paymentStatus: 'pending', payLater: LATER() } : {}),
  }));
  await Order.collection.insertMany(more);
  const acc = await login('accounts');
  const seen = [];
  let cursor = '';
  do {
    const res = await acc.get(`${URL}&payment=all&sort=${sort}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    expect(res.status).toBe(200);
    seen.push(...ids(res));
    cursor = res.body.nextCursor;
  } while (cursor && seen.length < 200);
  expect(seen).toHaveLength(46);
  expect(new Set(seen).size).toBe(46);
});

it('who gets it: everyone with the list; nobody else', async () => {
  for (const who of [await login('accounts', { isHead: true }), await login('sales', { isHead: true }), await login('admin'), await login('operations'), await login('procurement')]) {
    expect(ids(await who.get(`${URL}&payment=pay_later`))).toEqual(idsOf('laterShipped', 'laterNotSent'));
  }
  expect((await (await login('sales', { gtmRole: 'lead' })).get(`${URL}&payment=all`)).status).toBe(403);
  expect((await (await login('marketing')).get(`${URL}&payment=all`)).status).toBe(403);
  expect((await request(app).get(`/api/v1${URL}&payment=all`)).status).toBe(401);
});

it('Operations and Procurement find a delivered unpaid order, marked not paid, without its payment link or reason', async () => {
  const link = { paymentLinkId: 'plink_x', paymentLinkUrl: 'https://rzp.io/i/secret', paymentLinkExpiresAt: new Date(Date.now() + 86_400_000) };
  await Order.collection.updateOne({ _id: o.laterDelivered._id }, { $set: link });
  const url = '/staff/orders/paid?stage=delivered&payment=all';
  for (const team of ['operations', 'procurement']) {
    const res = await (await login(team)).get(url);
    expect(ids(res)).toEqual(idsOf('laterDelivered'));
    expect(res.body.orders[0]).toMatchObject({ paymentStatus: 'pending', paymentLinkUrl: null, payLater: { due: true, payUrl: null, reason: '', approvedBy: '' } });
    expect(res.text).not.toContain('rzp.io');
    expect(res.body.summary).toMatchObject({ total: 0, notPaid: { count: 1, total: 6400 } });
  }
  const [row] = (await (await login('accounts')).get(url)).body.orders;
  expect(row.payLater).toMatchObject({ payUrl: link.paymentLinkUrl, reason: 'Regular', approvedBy: 'Acc' });
});

it('not asked for: paid orders only (the mobile app); an unknown value is refused', async () => {
  const acc = await login('accounts');
  expect(ids(await acc.get(URL))).toEqual(idsOf('paidAfterDispatch', 'refunded', 'gtm', 'website'));
  expect((await acc.get(`${URL}&payment=credit`)).status).toBe(400);
});

describe('export of the list', () => {
  const EXPORT = '/staff/orders/export?from=2026-12-01&to=2026-12-31&format=csv&match=list&stage=processing';
  const refs = (res) => res.text.split('\r\n').slice(1).filter(Boolean).map((l) => l.split(',')[0]);
  const ref = (...names) => names.map((k) => `AB-${String(o[k]._id).slice(-8).toUpperCase()}`);

  it('holds the same orders as the screen, unpaid ones as nothing received', async () => {
    const acc = await login('accounts');
    expect(refs(await acc.get(`${EXPORT}&payment=paid`))).toEqual(ref('website', 'gtm', 'refunded', 'paidAfterDispatch'));
    expect(refs(await acc.get(`${EXPORT}&payment=all&source=website`))).toEqual(ref('website', 'refunded'));
    const later = await acc.get(`${EXPORT}&payment=pay_later`);
    expect(refs(later)).toEqual(ref('laterNotSent', 'laterShipped'));
    const [head, first] = later.text.replace(/^\uFEFF/, '').split('\r\n')
      .map((l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map((c) => c.replace(/,$/, ''))); // a quoted cell may hold a comma
    const cell = (name) => first[head.indexOf(name)];
    expect(cell('Order total (₹)')).toBe('1600.00');
    expect(cell('Total received (₹)')).toBe('0.00');
    expect(cell('Ship before payment')).toBe('Ship before payment — not sent yet');
  });

  it('follows the search, amounts and dates (the day paid, or placed while unpaid)', async () => {
    const acc = await login('accounts');
    expect(refs(await acc.get(`${EXPORT}&payment=all&min=800&max=1600`))).toEqual(ref('paidAfterDispatch', 'laterNotSent'));
    expect(refs(await acc.get(EXPORT.replace('12-01', '12-05').replace('12-31', '12-05') + '&payment=all'))).toEqual(ref('laterNotSent'));
  });

  it('Operations gets the same orders as on screen; a seller and marketing do not have the list', async () => {
    expect(refs(await (await login('operations')).get(`${EXPORT}&payment=all`))).toEqual(ref('website', 'gtm', 'refunded', 'paidAfterDispatch', 'laterNotSent', 'laterShipped'));
    expect((await (await login('sales', { gtmRole: 'lead' })).get(EXPORT)).status).toBe(403);
    expect((await (await login('marketing')).get(EXPORT)).status).toBe(403);
  });
});

describe('opening an unpaid order from the Pay later page', () => {
  const open = (who, k) => who.get(`/staff/work/orders/${o[k]._id}`);

  it('accounts (and the GTM head) can; it says nothing is paid and offers no action', async () => {
    for (const who of [await login('accounts'), await login('sales', { isHead: true })]) {
      const res = await open(who, 'unpaid');
      expect(res.status).toBe(200);
      expect(res.body.order).toMatchObject({ paymentStatus: 'pending', collection: { paidSoFar: 0, balanceDue: 9999 } });
      expect(res.body.order.lines.flatMap((l) => l.actions)).toEqual([]);
    }
  });

  it('nobody else gains anything', async () => {
    await Order.collection.updateOne({ _id: o.partPaid._id }, { $unset: { buyerTypeCheck: '' } });
    expect((await open(await login('accounts'), 'partPaid')).status).toBe(404); // not on accounts' lists
    for (const team of ['procurement', 'operations', 'hr']) expect((await open(await login(team), 'unpaid')).status).toBe(404);
  });
});

it('the pay-later read stays on its small index', async () => {
  await Order.syncIndexes();
  await Order.collection.insertMany(Array.from({ length: 500 }, () => doc({ gtm: false })));
  const e = await Order.find(payLaterOrdersFilter()).hint('order_pay_later').sort({ listDate: -1, _id: -1 }).limit(26).explain('executionStats');
  expect(e.executionStats.totalDocsExamined).toBeLessThanOrEqual(5);
});
