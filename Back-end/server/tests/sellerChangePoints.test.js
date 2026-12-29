/**
 * Roav Points follow "Sold by" (orderAttributionService.setSeller), against a real MongoDB.
 *
 * What must hold:
 *   - clearing the seller of an order that earned takes the points back, at once
 *   - a points failure right after the save loses nothing: the next sweep does it
 *   - clearing and crediting again (same or another person) gives the points once
 *   - a locked month is never written to
 *   - orders cleared before this existed are left alone (the owner decides about those)
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

process.env.INCENTIVES_START_MONTH = '2020-01';

const dbHandler = await import('./db-handler.js');
const { default: IncentiveLedgerEntry } = await import('../models/IncentiveLedgerEntry.js');
const { default: IncentiveMonth } = await import('../models/IncentiveMonth.js');
const { default: IncentiveOrderFlag } = await import('../models/IncentiveOrderFlag.js');
const { default: IncentiveRuleSet } = await import('../models/IncentiveRuleSet.js');
const { default: Order } = await import('../models/Order.js');
const ledger = await import('../services/incentives/ledgerService.js');
const { monthOf, addMonths } = await import('../services/incentives/months.js');
const { setSeller } = await import('../services/orderAttributionService.js');

const oid = () => new mongoose.Types.ObjectId();
const db = () => mongoose.connection.db;
const DAY = 86400000;
const NOTE = 'Checked with the customer on a call';

const admin = { _id: oid(), name: 'Owner', role: 'admin' };
const asha = { _id: oid(), name: 'Asha Seller' };
const bilal = { _id: oid(), name: 'Bilal Seller' };
const idOf = (p) => (p ? String(p._id) : null);

let n = 0;
const change = (orderId, from, to) => {
  n += 1;
  return setSeller(admin, orderId, { salesUserId: idOf(to), expectedSalesUserId: idOf(from), note: NOTE, changeId: `change-${n}` });
};
const sweep = (opts = {}) => ledger.runSweep({ log: { error: () => {} }, ...opts });

async function paidOrder({ salesUser = asha._id, paidAt = new Date(), ...over } = {}) {
  const _id = oid();
  await db().collection('orders').insertOne({
    _id, items: [{ _id: oid(), product: oid(), name: 'Roof rack', quantity: 1, price: 118000 }],
    source: 'web', salesUser, totalAmount: 118000, subtotal: 118000, tax: 18000, discount: 0,
    paymentStatus: 'paid', status: 'processing', paidAt, listDate: paidAt, createdAt: paidAt, updatedAt: paidAt, ...over,
  });
  await db().collection('payments').insertOne({ order: _id, amount: 118000, paymentGateway: 'razorpay', gatewayPaymentId: `pay_${_id}`, status: 'completed', createdAt: paidAt });
  return _id;
}
const rowsOf = (order) => IncentiveLedgerEntry.find({ order }).sort({ _id: 1 }).lean();
const pointsOf = async (order, person) => (await rowsOf(order))
  .filter((r) => r.earnerKey === `u:${person._id}`).reduce((a, r) => a + r.centi, 0);
const FULL = 216000;

/** The points write fails, as if the database dropped right after the save. */
const breakLedger = () => jest.spyOn(IncentiveLedgerEntry, 'insertMany').mockRejectedValue(new Error('ledger down'));

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([Order.init(), IncentiveLedgerEntry.init(), IncentiveMonth.init(), IncentiveOrderFlag.init(), IncentiveRuleSet.init()]);
});
beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await db().collection('users').insertMany([asha, bilal].map((p) => ({
    ...p, role: 'staff', email: `${p._id}@t.test`, staff: { team: 'sales', active: true, isHead: false },
  })));
});
afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });
afterAll(() => dbHandler.closeDatabase());

describe('clearing "Sold by"', () => {
  test('earn, clear, sweep: the points are taken back once', async () => {
    const id = await paidOrder();
    await sweep();
    expect(await pointsOf(id, asha)).toBe(FULL);
    await change(id, asha, null);
    await sweep(); await sweep();
    expect(await pointsOf(id, asha)).toBe(0);
    const back = (await rowsOf(id)).filter((r) => r.type === 'reverse');
    expect(back).toHaveLength(2);
    expect(back.every((r) => r.reason === 'recompute')).toBe(true); // not a return: the return rate is untouched
  });

  test('the points go at once, before any sweep', async () => {
    const id = await paidOrder();
    await sweep();
    await change(id, asha, null);
    expect(await pointsOf(id, asha)).toBe(0);
  });

  test('a staff-made order with a CRM name on it: the CRM name does not keep the points', async () => {
    const rep = oid();
    await db().collection('salesreps').insertOne({ _id: rep, name: asha.name, user: asha._id });
    const id = await paidOrder({ source: 'offline', salesRep: rep });
    await sweep();
    expect(await pointsOf(id, asha)).toBe(FULL);
    await change(id, asha, null);
    await sweep();
    expect(await pointsOf(id, asha)).toBe(0);
  });
});

describe('the points write fails right after the save', () => {
  test('the seller change stands, and a later sweep finishes it — even on an order older than the sweep looks back', async () => {
    const old = new Date(Date.now() - 200 * DAY);
    const id = await paidOrder({ paidAt: old });
    await ledger.processOrderById(id);
    expect(await pointsOf(id, asha)).toBe(FULL);

    breakLedger();
    await change(id, asha, null);
    expect((await Order.findById(id).lean()).salesUser).toBeNull();
    expect((await sweep()).failed).toBe(1); // still down: kept for next time
    expect(await pointsOf(id, asha)).toBe(FULL);

    jest.restoreAllMocks();
    await sweep();
    expect(await pointsOf(id, asha)).toBe(0);
    expect(await IncentiveOrderFlag.countDocuments({ sellerChangedAt: { $type: 'date' } })).toBe(0);
  });

  test('refunded before the sweep got to it: still taken back in full, once', async () => {
    const id = await paidOrder();
    await sweep();
    breakLedger();
    await change(id, asha, null);
    jest.restoreAllMocks();
    await Order.collection.updateOne({ _id: id }, { $set: { paymentStatus: 'refunded', status: 'cancelled' } });
    await sweep(); await sweep();
    expect(await pointsOf(id, asha)).toBe(0);
  });

  test('a sweep that read the order just before the change cannot bring the points back', async () => {
    const id = await paidOrder();
    await sweep();
    const stale = await Order.findById(id).lean();
    await change(id, asha, null);
    const b = await ledger.loadBatchContext([stale]);
    const k = String(id);
    await ledger.processOrder(stale, {
      getRules: (await import('../services/incentives/ruleService.js')).rulesCache(), months: ledger.monthStatusCache(),
      now: new Date(), cache: {}, payments: b.payments.get(k), transfers: [], returns: [], flag: b.flags.get(k), ledger: b.ledger.get(k),
    });
    await sweep();
    expect(await pointsOf(id, asha)).toBe(0);
  });
});

describe('crediting again after clearing', () => {
  test.each([['the same person', asha, bilal], ['another person', bilal, asha]])('%s: the points once', async (_, to, other) => {
    const id = await paidOrder();
    await sweep();
    await change(id, asha, null);
    await change(id, null, to);
    await sweep(); await sweep();
    expect(await pointsOf(id, to)).toBe(FULL);
    expect(await pointsOf(id, other)).toBe(0);
  });

  test('moved to another person and back: the first person has them once', async () => {
    const id = await paidOrder();
    await sweep();
    await change(id, asha, bilal);
    expect(await pointsOf(id, bilal)).toBe(FULL);
    await change(id, bilal, asha);
    await sweep();
    expect(await pointsOf(id, asha)).toBe(FULL);
    expect(await pointsOf(id, bilal)).toBe(0);
  });

  test('cleared and credited again while the points write was down: once', async () => {
    const id = await paidOrder();
    await sweep();
    breakLedger();
    await change(id, asha, null);
    await change(id, null, asha);
    jest.restoreAllMocks();
    await sweep(); await sweep();
    expect(await pointsOf(id, asha)).toBe(FULL);
  });

  test('a special-sourcing order keeps its 75% when credited again', async () => {
    const id = await paidOrder();
    await IncentiveOrderFlag.create({ order: id, specialSourcing: true, rev: 1 });
    await sweep();
    const before = await pointsOf(id, asha);
    await change(id, asha, null);
    await change(id, null, asha);
    expect(before).toBeLessThan(FULL);
    expect(await pointsOf(id, asha)).toBe(before);
  });
});

test('a locked month is untouched: the points come off, and go back on, in the open month', async () => {
  const thisMonth = monthOf(new Date());
  const last = addMonths(thisMonth, -1);
  const id = await paidOrder({ paidAt: new Date(`${last}-10T06:00:00Z`) });
  await sweep();
  await IncentiveMonth.create({ month: last, status: 'locked' });
  await change(id, asha, null);
  await sweep();
  const inMonth = async (m) => (await rowsOf(id)).filter((r) => r.month === m).reduce((a, r) => a + r.centi, 0);
  expect([await inMonth(last), await inMonth(thisMonth)]).toEqual([FULL, -FULL]);
  await change(id, null, asha);
  await sweep();
  expect([await inMonth(last), await inMonth(thisMonth)]).toEqual([FULL, 0]);
});

test('a refused change (someone else got there first) does not touch the points', async () => {
  const id = await paidOrder();
  await sweep();
  await expect(change(id, bilal, null)).rejects.toThrow(/Someone else/);
  await sweep();
  expect(await IncentiveOrderFlag.countDocuments({})).toBe(0);
  expect(await rowsOf(id)).toHaveLength(2);
});

test('an order cleared before this rule existed is left as it is', async () => {
  const id = await paidOrder();
  await sweep();
  await Order.collection.updateOne({ _id: id }, { $set: { salesUser: null } });
  await sweep();
  await ledger.processOrderById(id);
  expect(await pointsOf(id, asha)).toBe(FULL);
});
