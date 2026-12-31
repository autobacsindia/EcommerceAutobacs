/**
 * Supplier feedback and ratings (owner, 2026-12-31): procurement judges suppliers on the
 * past orders really bought from them.
 *
 * What must hold:
 *   - procurement (member and head) writes; the admin only reads; nobody else gets in
 *   - one entry per supplier per order: double taps, retries and two people at once save one,
 *     with no index beyond _id
 *   - only a supplier the order was really bought from, once that purchase is over
 *   - several suppliers on one order are judged apart; own stock has none
 *   - the server works out every number; "can't say" is never zero; no ratings is never zero
 *   - a correction needs a reason and keeps the earlier version, its author and its time
 *   - names not in the list, and suppliers that no longer exist, are shown but not rateable
 *   - nothing reaches accounts, other teams, partners, customers or the public
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierFeedback } = await import('../models/SupplierFeedback.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { buildIndexes } = await import('../scripts/create-supplier-bill-indexes.js');
const { TARGETS } = await import('../scripts/create-supplier-feedback-indexes.js');
const { CRITERIA_KEYS, cleanFeedback, feedbackIdFor, ratingView, scoreOf } = await import('../utils/supplierFeedback.js');

const BASE = '/api/v1';
const F = '/supplier-feedback';
const PW = 'SecurePass123!';
const oid = () => new mongoose.Types.ObjectId();
let n = 0;

async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const c = (res.headers['set-cookie'] || []).find((x) => x.startsWith('XSRF-TOKEN='));
  const csrf = c ? c.split(';')[0].split('=')[1] : '';
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
async function makeUser(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, isVerified: true, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, ...(await signIn(email)) };
}
const staff = (team, isHead = false) => ({ team, isHead, active: true });
const saveSupplier = (name, extra = {}) => Supplier.create({ name, nameKey: name.toLowerCase(), payment: { method: 'none' }, ...extra });

const line = (supplierName, extra = {}) => ({ name: 'Lift kit', stock: 'ordered', supplierName, ...extra });
/** An order in the team workflow, one workflow line per entry. */
async function makeOrder(lines, { status = 'delivered', ...extra } = {}) {
  n += 1;
  const items = lines.map((l) => ({ _id: oid(), product: oid(), name: l.name, price: 1000, quantity: 1 }));
  const when = new Date(Date.UTC(2026, 9, 10) + n * 3600_000);
  return (await Order.create({
    user: oid(), items, subtotal: 1000, totalAmount: 1000, status, paymentStatus: 'paid', paidAt: when, listDate: when,
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    workflow: { enteredAt: when, open: false, lines: lines.map(({ name: _name, ...l }, i) => ({ itemId: items[i]._id, stockAt: when, ...l })) },
    ...extra,
  })).toObject();
}
const pay = (order, itemIndex, payeeName, supplier = null, extra = {}) => {
  n += 1;
  return PaymentRequest.create({
    number: `PR-${n}`, kind: 'supplier', status: 'paid', team: 'procurement', requestedBy: oid(), requestedByName: 'P', amount: 500, category: 'supplier',
    payee: { name: payeeName, method: 'upi', upiId: 'x@okaxis' }, order: order._id, itemIds: [order.items[itemIndex]._id], supplier, ...extra,
  });
};
const all = (v) => Object.fromEntries(CRITERIA_KEYS.map((k) => [k, v]));
const good = { scores: all(5), problems: [], comment: 'Packed well' };
const bad = { scores: { ...all(2), quality: 1 }, problems: ['damaged'], comment: 'Box was crushed' };
const urlOf = (order, supplier) => `${F}/orders/${order._id}/suppliers/${supplier._id}`;

let head; let buyer; let other; let admin; let accounts; let customer;
let arb;

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(async () => {
  [head, buyer, other, admin, accounts, customer] = await Promise.all([
    makeUser('Head', 'staff', staff('procurement', true)), makeUser('Buyer', 'staff', staff('procurement')),
    makeUser('Other', 'staff', staff('procurement')), makeUser('Admin', 'admin'),
    makeUser('Acc', 'staff', staff('accounts', true)), makeUser('Cust', 'customer'),
  ]);
  arb = await saveSupplier('ARB Supplies');
});
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
  await dbHandler.closeDatabase();
});

describe('rating maths', () => {
  const totals = (list) => {
    const scores = list.map(scoreOf);
    return {
      count: list.length, scoreSum: scores.reduce((a, b) => a + b, 0), lowCount: scores.filter((s) => s < 3).length, problemOrders: 0, lastAt: null,
      criteria: Object.fromEntries(CRITERIA_KEYS.map((k) => {
        const given = list.map((s) => s[k]).filter((v) => v != null);
        return [k, { sum: given.reduce((a, b) => a + b, 0), count: given.length }];
      })),
    };
  };
  test('"can\'t say" is left out, never zero', () => {
    expect(scoreOf({ ...all(null), quality: 5, delivery: 3 })).toBe(4);
    expect(scoreOf(all(null))).toBeNull();
  });
  test('no ratings is null, not 0', () => {
    expect(ratingView(undefined)).toMatchObject({ count: 0, overall: null, band: 'none', bandLabel: 'No ratings yet' });
  });
  test('one or two ratings are not a track record, however good or bad', () => {
    expect(ratingView(totals([all(5)]))).toMatchObject({ overall: 5, band: 'few' });
    expect(ratingView(totals([all(1), all(1)]))).toMatchObject({ overall: 1, band: 'few' });
  });
  test('good, mixed and poor', () => {
    expect(ratingView(totals([all(5), all(4), all(5)])).band).toBe('good');
    expect(ratingView(totals([all(5), all(5), all(5), all(1)])).band).toBe('mixed'); // 4.0, but one order in four was bad
    expect(ratingView(totals([all(3), all(4), all(3)])).band).toBe('mixed');
    expect(ratingView(totals([all(5), all(5), all(1), all(1)])).band).toBe('poor'); // half were bad
    expect(ratingView(totals([all(2), all(3), all(3)])).band).toBe('poor');
  });
  test('the label is judged on the number shown', () => {
    const r = ratingView({ count: 20, scoreSum: 79.2, lowCount: 0 }); // 3.96 shows as 4
    expect(r).toMatchObject({ overall: 4, band: 'good' });
  });
  test('bad input is refused', () => {
    for (const input of [{}, { scores: all(null) }, { scores: all(0) }, { scores: all(6) }, { scores: all(4.5) }, { scores: all('5') },
      { scores: all(5), problems: ['made_up'] }, { scores: all(5), problems: 'late' }, { scores: { ...all(5), service: 2 } },
      { scores: all(5), problems: ['late'] }, { scores: all(5), comment: 'x'.repeat(1001) }]) {
      expect(() => cleanFeedback(input)).toThrow();
    }
  });
});

describe('who may do what', () => {
  test('procurement writes, the admin only reads, nobody else sees anything', async () => {
    const order = await makeOrder([line('ARB Supplies')]);
    const reads = [`${F}/suppliers`, `${F}/suppliers/${arb._id}`, `${F}/orders`, `${F}/orders/${order._id}`];
    for (const who of [head, buyer, admin]) for (const url of reads) expect((await who.get(url)).status).toBe(200);
    for (const who of [accounts, customer]) for (const url of reads) expect((await who.get(url)).status).toBe(403);
    for (const url of reads) expect((await request(app).get(`${BASE}${url}`)).status).toBe(401);

    for (const who of [admin, accounts, customer]) expect((await who.post(urlOf(order, arb), good)).status).toBe(403);
    expect(await SupplierFeedback.countDocuments()).toBe(0);
    expect((await admin.get(`${F}/orders/${order._id}`)).body.order.suppliers[0].can.give).toBe(false);

    const res = await buyer.post(urlOf(order, arb), good);
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.entry).toMatchObject({ byName: 'Buyer', score: 5, rev: 1, supplierName: 'ARB Supplies', items: ['Lift kit'] });
    expect((await admin.put(`${F}/entries/${res.body.entry.id}`, { ...bad, reason: 'no', rev: 1 })).status).toBe(403);
  });

  test('someone removed from procurement loses it at once', async () => {
    await User.updateOne({ _id: buyer.user._id }, { $set: { 'staff.active': false } });
    expect((await buyer.get(`${F}/suppliers`)).status).toBeGreaterThanOrEqual(401);
  });
});

describe('one entry per supplier per order', () => {
  test('a double tap and a retry save one; no index but _id is needed', async () => {
    await SupplierFeedback.collection.dropIndexes().catch(() => {});
    const order = await makeOrder([line('ARB Supplies')]);
    const taps = await Promise.all([1, 2, 3, 4].map(() => buyer.post(urlOf(order, arb), good)));
    expect(taps.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
    expect(new Set(taps.map((r) => r.body.entry.id)).size).toBe(1);
    expect((await buyer.post(urlOf(order, arb), good)).status).toBe(200);
    expect(await SupplierFeedback.countDocuments()).toBe(1);
    expect((await admin.get(`${F}/suppliers/${arb._id}`)).body.supplier.rating.count).toBe(1);
  });

  test('two people at once: one is saved, the other is told who did it', async () => {
    const order = await makeOrder([line('ARB Supplies')]);
    const [a, b] = await Promise.all([buyer.post(urlOf(order, arb), good), other.post(urlOf(order, arb), bad)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const refused = a.status === 409 ? a : b;
    expect(refused.body.message || refused.body.error).toMatch(/already gave feedback for ARB Supplies/);
    expect(await SupplierFeedback.countDocuments()).toBe(1);
  });

  test('the model refuses an entry whose _id is not the one for that pair', async () => {
    const doc = { supplier: arb._id, order: oid(), supplierName: 'ARB', scores: all(5), score: 5, by: oid(), createdBy: oid(), at: new Date() };
    await expect(SupplierFeedback.create({ _id: oid(), ...doc })).rejects.toThrow(/feedbackIdFor/);
    await SupplierFeedback.create({ _id: feedbackIdFor(doc.supplier, doc.order), ...doc });
  });

  test('client-sent totals are ignored', async () => {
    const order = await makeOrder([line('ARB Supplies')]);
    const res = await buyer.post(urlOf(order, arb), { ...bad, score: 5, overall: 5, byName: 'Someone else', rev: 9 });
    expect(res.body.entry).toMatchObject({ score: 1.8, byName: 'Buyer', rev: 1 });
  });
});

describe('only suppliers the order was really bought from', () => {
  test('several suppliers on one order are judged apart', async () => {
    const [mount, dropped, typo] = await Promise.all([saveSupplier('Mount Co'), saveSupplier('Late Traders'), saveSupplier('Never Bought')]);
    const t = new Date('2026-10-12');
    const order = await makeOrder([
      { name: 'Jerry can', stock: 'in_stock', partsRev: 1, parts: [
        { _id: oid(), what: 'Can', supplierName: 'ARB Supplies', status: 'active', orderedAt: t },
        { _id: oid(), what: 'Mount', supplierName: ' mount  CO ', status: 'active', orderedAt: t },
        { _id: oid(), supplierName: 'Late Traders', status: 'replaced', orderedAt: t, reasonCode: 'quality' },
        { _id: oid(), supplierName: 'Never Bought', status: 'replaced', reasonCode: 'out_of_stock' },
        { _id: oid(), supplierName: 'Never Bought', status: 'removed' },
      ] },
      { name: 'Floor mat', stock: 'own_stock', supplierName: 'Never Bought' },
    ]);
    const { order: seen } = (await buyer.get(`${F}/orders/${order._id}`)).body;
    expect(seen.suppliers.map((s) => s.name).sort()).toEqual(['ARB Supplies', 'Late Traders', 'Mount Co']);
    expect(seen.suppliers.find((s) => s.name === 'Late Traders').items[0].outcome).toBe('We changed the supplier: Quality problem');
    expect((await buyer.post(urlOf(order, arb), good)).status).toBe(201);
    expect((await buyer.post(urlOf(order, dropped), bad)).status).toBe(201);
    expect((await buyer.post(urlOf(order, typo), bad)).status).toBe(409);

    // Mount Co is still waiting, so the order still is.
    expect((await buyer.get(`${F}/orders`)).body.orders.map((o) => o.id)).toEqual([String(order._id)]);
    expect((await buyer.get(`${F}/orders?supplier=${arb._id}`)).body.orders).toEqual([]);
    expect((await buyer.post(urlOf(order, mount), good)).status).toBe(201);
    expect((await buyer.get(`${F}/orders`)).body.orders).toEqual([]);
    expect((await buyer.get(`${F}/orders?view=done`)).body.orders).toHaveLength(1);
  });

  test('an order still on its way cannot be judged yet', async () => {
    const order = await makeOrder([line('ARB Supplies')], { status: 'processing' });
    const res = await buyer.post(urlOf(order, arb), good);
    expect(res.status).toBe(409);
    expect((await buyer.get(`${F}/orders`)).body.orders).toEqual([]);
    expect((await buyer.get(`${F}/orders?view=all`)).body.orders).toHaveLength(1);
  });

  test('cancelled: only when the supplier had been paid', async () => {
    const unpaid = await makeOrder([line('ARB Supplies', { stock: 'in_stock' })], { status: 'cancelled' });
    const paid = await makeOrder([line('ARB Supplies', { stock: 'in_stock' })], { status: 'cancelled' });
    await pay(paid, 0, 'ARB Supplies', arb._id);
    expect((await buyer.post(urlOf(unpaid, arb), good)).status).toBe(409);
    expect((await buyer.post(urlOf(paid, arb), good)).status).toBe(201);
  });

  test('the supplier picked on the payment wins over the typed name; an unpaid request proves nothing', async () => {
    const order = await makeOrder([line('A R B old name')]);
    await pay(order, 0, 'A R B old name', arb._id);
    const stranger = await saveSupplier('Stranger');
    await pay(order, 0, 'Stranger', stranger._id, { status: 'declined' });
    const { order: seen } = (await buyer.get(`${F}/orders/${order._id}`)).body;
    expect(seen.suppliers.map((s) => s.name)).toEqual(['ARB Supplies']);
    expect(seen.unlinked).toEqual([]);
  });

  test('a name not in the list, and a supplier that no longer exists, are shown but cannot be rated', async () => {
    const typed = await makeOrder([line('Unknown Shop')]);
    const gone = oid();
    const orphan = await makeOrder([line('Gone Traders')]);
    await pay(orphan, 0, 'Gone Traders', gone);
    const unnamed = await makeOrder([{ name: 'Mystery', stock: 'pending' }]);
    const un = (await buyer.get(`${F}/orders?view=unlinked`)).body.orders;
    expect(un.map((o) => o.unlinked[0].name).sort()).toEqual(['Gone Traders', 'Unknown Shop']);
    expect((await buyer.get(`${F}/orders`)).body.orders).toEqual([]);
    expect((await buyer.post(`${F}/orders/${orphan._id}/suppliers/${gone}`, good)).status).toBe(409);
    expect((await buyer.get(`${F}/orders/${unnamed._id}`)).body.order).toMatchObject({ suppliers: [], unlinked: [] });
    // Saving the supplier under that name makes it rateable; no order was touched.
    const saved = await saveSupplier('Unknown Shop');
    expect((await buyer.post(urlOf(typed, saved), good)).status).toBe(201);
  });

  test('orders with no team workflow (the old website), bad ids and unknown orders answer 404', async () => {
    const old = await makeOrder([line('ARB Supplies')], { workflow: undefined });
    for (const id of [old._id, oid(), 'nonsense']) {
      expect((await buyer.get(`${F}/orders/${id}`)).status).toBe(404);
      expect((await buyer.post(`${F}/orders/${id}/suppliers/${arb._id}`, good)).status).toBe(404);
    }
    expect((await buyer.get(`${F}/suppliers/${oid()}`)).status).toBe(404);
  });

  test('the customer\'s return is shown beside the item', async () => {
    const order = await makeOrder([line('ARB Supplies')], { status: 'returned' });
    await ReturnRequest.collection.insertOne({ order: order._id, status: 'refunded', items: [{ orderItemId: order.items[0]._id, reason: 'transit_damage' }] });
    const item = (await buyer.get(`${F}/orders/${order._id}`)).body.order.suppliers[0].items[0];
    expect(item).toMatchObject({ outcome: 'Returned by the customer', returnReasons: ['Damaged in transit'] });
  });

  test('giving feedback changes no order, payment or supplier record', async () => {
    const order = await makeOrder([line('ARB Supplies')]);
    await pay(order, 0, 'ARB Supplies', arb._id);
    const snap = async () => JSON.stringify([await Order.find().lean(), await PaymentRequest.find().lean(), await Supplier.find().lean()]);
    const before = await snap();
    expect((await buyer.post(urlOf(order, arb), bad)).status).toBe(201);
    expect(await snap()).toBe(before);
  });
});

describe('corrections and history', () => {
  test('keeps the earlier version, its author and time; needs a reason; a stale one is refused', async () => {
    const order = await makeOrder([line('ARB Supplies')]);
    const { entry } = (await buyer.post(urlOf(order, arb), bad)).body;
    const url = `${F}/entries/${entry.id}`;
    expect((await other.put(url, { ...good, reason: 'I disagree', rev: 1 })).status).toBe(403);
    expect((await buyer.put(url, { ...good, rev: 1 })).status).toBe(400);
    const fixed = (await head.put(url, { ...good, reason: 'Wrong order', rev: 1 })).body.entry;
    expect(fixed).toMatchObject({ score: 5, byName: 'Head', reason: 'Wrong order', rev: 2 });
    expect(fixed.earlier).toEqual([expect.objectContaining({ score: 1.8, byName: 'Buyer', comment: 'Box was crushed', at: entry.at })]);
    // The retry of that correction adds nothing; a different one on the old version is refused.
    expect((await head.put(url, { ...good, reason: 'Wrong order', rev: 1 })).body.entry.rev).toBe(2);
    expect((await buyer.put(url, { ...bad, reason: 'No, it was bad', rev: 1 })).status).toBe(409);
    // The writer may still correct their own after the head did, and the rating follows.
    expect((await buyer.put(url, { ...bad, reason: 'No, it was bad', rev: 2 })).status).toBe(200);
    const seen = (await admin.get(`${F}/suppliers/${arb._id}`)).body;
    expect(seen.supplier.rating).toMatchObject({ count: 1, overall: 1.8, problemOrders: 1, lowCount: 1 });
    expect(seen.options.criteria.map((c) => c.key)).toEqual(CRITERIA_KEYS);
    expect(seen.entries[0].earlier.map((v) => v.byName)).toEqual(['Head', 'Buyer']);
  });

  test('two corrections at once: one wins', async () => {
    const order = await makeOrder([line('ARB Supplies')]);
    const { entry } = (await buyer.post(urlOf(order, arb), bad)).body;
    const res = await Promise.all([
      buyer.put(`${F}/entries/${entry.id}`, { ...good, reason: 'First', rev: 1 }),
      head.put(`${F}/entries/${entry.id}`, { scores: all(3), reason: 'Second', rev: 1 }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await SupplierFeedback.findById(entry.id).lean()).history).toHaveLength(1);
  });
});

describe('lists', () => {
  const rate = (supplier, scores) => Promise.all(scores.map((v) => {
    const order = oid();
    return SupplierFeedback.create({
      _id: feedbackIdFor(supplier._id, order), supplier: supplier._id, order, supplierName: supplier.name, orderNumber: '#X',
      scores: all(v), score: v, by: oid(), createdBy: oid(), byName: 'B', at: new Date(),
    });
  }));

  test('every supplier with its rating: proven ones first, unrated last, never as zero', async () => {
    const [ok, poor, lucky] = await Promise.all([saveSupplier('OK Parts'), saveSupplier('Poor Parts'), saveSupplier('Lucky Parts')]);
    await saveSupplier('Hidden Parts', { active: false });
    await rate(ok, [4, 4, 5]); await rate(poor, [1, 2, 2]); await rate(lucky, [5]);
    const best = (await admin.get(`${F}/suppliers`)).body;
    expect(best.suppliers.map((s) => s.name)).toEqual(['OK Parts', 'Poor Parts', 'Lucky Parts', 'ARB Supplies']);
    expect(best.suppliers.map((s) => s.rating.band)).toEqual(['good', 'poor', 'few', 'none']);
    expect(best.suppliers[3].rating.overall).toBeNull();
    expect((await admin.get(`${F}/suppliers?sort=worst`)).body.suppliers[0].name).toBe('Poor Parts');
    expect((await admin.get(`${F}/suppliers?rating=good`)).body.suppliers.map((s) => s.name)).toEqual(['OK Parts']);
    expect((await admin.get(`${F}/suppliers?status=inactive`)).body.suppliers.map((s) => s.name)).toEqual(['Hidden Parts']);
    // The directory and the picker show the same numbers.
    const directory = (await buyer.get('/suppliers')).body.suppliers;
    for (const s of best.suppliers) expect(directory.find((d) => d.id === s.id).rating).toEqual(s.rating);
  });

  test('pages of suppliers, entries and orders neither repeat nor skip', async () => {
    await Supplier.insertMany(Array.from({ length: 60 }, (_, i) => ({ name: `S ${i}`, nameKey: `s ${String(i).padStart(2, '0')}`, payment: { method: 'none' } })));
    await rate(arb, Array.from({ length: 25 }, () => 4));
    const orders = [];
    for (let i = 0; i < 55; i += 1) orders.push(await makeOrder([line(i % 2 ? 'ARB Supplies' : 'Nobody')]));
    const walk = async (url, key) => {
      const ids = []; let after = ''; let pages = 0;
      do {
        const { body } = await buyer.get(`${url}${url.includes('?') ? '&' : '?'}after=${after}`);
        ids.push(...body[key].map((r) => r.id)); after = body.nextAfter; pages += 1;
      } while (after && pages < 20);
      expect(new Set(ids).size).toBe(ids.length);
      return ids;
    };
    for (const sort of ['best', 'worst', 'most', 'name']) expect(await walk(`${F}/suppliers?sort=${sort}`, 'suppliers')).toHaveLength(61);
    expect(await walk(`${F}/suppliers/${arb._id}`, 'entries')).toHaveLength(25);
    const waiting = await walk(`${F}/orders`, 'orders');
    expect(waiting).toEqual(orders.filter((_, i) => i % 2).reverse().map((o) => String(o._id)));
  });

  test('finds an order by its number and by date', async () => {
    const [a] = [await makeOrder([line('ARB Supplies')]), await makeOrder([line('ARB Supplies')])];
    const no = String(a._id).slice(-8).toUpperCase();
    expect((await buyer.get(`${F}/orders?q=${encodeURIComponent(`#${no}`)}`)).body.orders.map((o) => o.id)).toEqual([String(a._id)]);
    expect((await buyer.get(`${F}/orders?q=ravi`)).status).toBe(400);
    expect((await buyer.get(`${F}/orders?from=2027-01-01`)).body.orders).toEqual([]);
  });

  test('the index script builds what the schema declares, and only with --apply', async () => {
    await SupplierFeedback.collection.dropIndexes().catch(() => {});
    const run = (apply) => buildIndexes({ apply, targets: TARGETS, retired: [], log: () => {} });
    expect((await run(false)).map((r) => r[1])).toEqual(['would build', 'would build']);
    expect((await run(true)).map((r) => r[1])).toEqual(['built', 'built']);
    expect((await run(true)).map((r) => r[1])).toEqual(['already there', 'already there']);
  });
});

describe('ratings stay inside', () => {
  const SECRET = /zebra-crushed|"rating"|bandLabel|supplierFeedback|Often poor/i;

  test('accounts and other teams get suppliers without ratings; partners, customers and the public get nothing', async () => {
    const order = await makeOrder([line('ARB Supplies')], { user: customer.user._id });
    expect((await buyer.post(urlOf(order, arb), { ...bad, comment: 'zebra-crushed box' })).status).toBe(201);
    expect(JSON.stringify((await buyer.get('/suppliers')).body)).toMatch(/"rating"/);

    const sales = await makeUser('Gtm', 'staff', staff('sales', true));
    for (const [who, url] of [[accounts, '/suppliers'], [accounts, `/suppliers/${arb._id}`], [sales, '/suppliers?prefix=arb'],
      [customer, `/orders/${order._id}`], [customer, '/orders']]) {
      const res = await who.get(url);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(SECRET);
    }

    const account = await SupplierAccount.create({
      email: 'arb@example.com', emailKey: 'arb@example.com', passwordHash: 'x'.repeat(60), companyName: 'ARB Supplies', contactName: 'J', phone: '9800000001',
      status: 'approved', supplierId: arb._id,
    });
    const token = `Bearer ${signSupplierToken(account)}`;
    for (const url of ['/partner/me', '/partner/dashboard', '/partner/payments', '/partner/notifications', '/partner/enquiries']) {
      const res = await request(app).get(`${BASE}${url}`).set('Authorization', token);
      expect([url, res.status]).toEqual([url, 200]);
      expect(JSON.stringify(res.body)).not.toMatch(SECRET);
    }
    for (const url of [`${F}/suppliers`, `${F}/suppliers/${arb._id}`, `${F}/orders/${order._id}`]) {
      expect((await request(app).get(`${BASE}${url}`).set('Authorization', token)).status).toBe(401);
    }
  });

  test('only the staff files read supplier feedback', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
    const allowed = new Set([
      'models/SupplierFeedback.js', 'repositories/supplierFeedbackRepository.js', 'services/supplierFeedbackService.js',
      'services/supplierService.js', 'routes/supplierFeedback.js', 'routes/index.js', 'utils/supplierFeedback.js',
      'scripts/create-supplier-feedback-indexes.js',
    ]);
    const found = [];
    const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).forEach((e) => {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.js$/.test(e.name) && /supplierFeedback|supplier_feedback/i.test(fs.readFileSync(path.join(root, rel), 'utf8'))) found.push(rel);
    });
    ['controllers', 'middleware', 'models', 'queue', 'repositories', 'routes', 'scripts', 'services', 'utils'].forEach(walk);
    expect(found.filter((f) => !allowed.has(f))).toEqual([]);
  });
});
