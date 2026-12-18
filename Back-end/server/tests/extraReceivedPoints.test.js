/**
 * Roav Points on "money already received" entries (OrderExtraCharge paidVia
 * 'received_outside'): earned at the order's rate, once per entry, and taken back
 * on void, on refund-due and with a whole-order cancel. Real MongoDB.
 */
import mongoose from 'mongoose';

process.env.INCENTIVES_START_MONTH = '2020-01';

const dbHandler = await import('./db-handler.js');
const { default: IncentiveLedgerEntry } = await import('../models/IncentiveLedgerEntry.js');
const { default: IncentiveMonth } = await import('../models/IncentiveMonth.js');
const { default: IncentiveRuleSet } = await import('../models/IncentiveRuleSet.js');
const ledger = await import('../services/incentives/ledgerService.js');
const months = await import('../services/incentives/monthService.js');
const { rulesCache } = await import('../services/incentives/ruleService.js');
const { bracketPoints, toCenti } = await import('../services/incentives/pointsMath.js');
const { INCENTIVE_DEFAULT_RULES } = await import('../config/incentiveDefaults.js');

const oid = () => new mongoose.Types.ObjectId();
const db = () => mongoose.connection.db;
const OCT = new Date('2026-10-10T06:00:00Z');
const OCT_LATER = new Date('2026-10-20T06:00:00Z');
const NOV_NOW = new Date('2026-11-11T06:00:00Z');
const seller = { _id: oid(), name: 'Asha Seller' };

async function makeOrder({ total = 118000, tax = 18000, ...over } = {}) {
  const _id = oid();
  await db().collection('orders').insertOne({
    _id, items: [{ _id: oid(), product: oid(), quantity: 1, price: total }], salesUser: seller._id,
    totalAmount: total, subtotal: total, tax, discount: 0, paymentStatus: 'paid', status: 'processing',
    paidAt: OCT, listDate: OCT, createdAt: OCT, updatedAt: OCT, ...over,
  });
  await db().collection('payments').insertOne({ order: _id, amount: total, paymentGateway: 'razorpay', gatewayPaymentId: `pay_${_id}`, status: 'completed', createdAt: OCT });
  return _id;
}
async function addReceived(order, amount, over = {}) {
  const _id = oid();
  await db().collection('order_extra_charges').insertOne({
    _id, order, amount, status: 'paid', paidVia: 'received_outside', paidAt: OCT_LATER, sequence: 1, clientKey: String(_id), ...over,
  });
  return _id;
}
const setExtra = (id, update) => db().collection('order_extra_charges').updateOne({ _id: id }, update);
const run = (orderId, now = NOV_NOW) => ledger.processOrderById(orderId, now);
const extraRows = (orderId) => IncentiveLedgerEntry.find({ order: orderId, component: 'extra' }).sort({ _id: 1 }).lean();
const sum = (rows) => rows.reduce((a, r) => a + r.centi, 0);
/** What 11,800 incl. GST adds on top of a ₹1,00,000 ex-GST order under the default rules. */
const expectedCenti = (orderValue, extraAmount) => {
  const r = INCENTIVE_DEFAULT_RULES;
  const value = extraAmount / (1 + r.gstRate);
  return toCenti(bracketPoints(orderValue + value, r).points - bracketPoints(orderValue, r).points);
};

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([IncentiveLedgerEntry.init(), IncentiveMonth.init(), IncentiveRuleSet.init()]);
});
beforeEach(async () => { await db().collection('users').insertOne({ ...seller, role: 'staff', email: 'asha@t.test' }); });
afterAll(() => dbHandler.closeDatabase());
afterEach(async () => {
  for (const c of ['users', 'orders', 'payments', 'order_extra_charges', 'incentiveledgerentries', 'incentivemonths']) {
    await db().collection(c).deleteMany({});
  }
});

describe('Roav Points on money already received', () => {
  test('the seller earns on it at the order\'s rate, in the month it came in, with no second order bonus', async () => {
    const order = await makeOrder();
    const x = await addReceived(order, 11800);
    await run(order);
    const rows = await extraRows(order);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'earn', earnerKey: `u:${seller._id}`, month: '2026-10', lineId: null,
      centi: expectedCenti(100000, 11800), inputs: expect.objectContaining({ extraId: String(x), extraAmount: 11800, orderValueExGst: 100000 }),
    });
    expect(rows[0].centi).toBeGreaterThan(0);
    expect(rows[0].inputs.valueExGst).toBeUndefined(); // not mistaken for the order's own snapshot
    const all = await IncentiveLedgerEntry.find({ order }).lean();
    expect(all.filter((r) => r.component === 'order')).toHaveLength(1);
  });

  test('a discounted order keeps the same share on its extra', async () => {
    const order = await makeOrder();
    await addReceived(order, 11800);
    await run(order);
    const core = await IncentiveLedgerEntry.findOne({ order, component: 'core' }).lean();
    const [row] = await extraRows(order);
    expect(row.inputs.discountKeep).toBe(core.inputs.discountKeep);
    expect(row.inputs.sourcingKeep).toBe(core.inputs.sourcingKeep);
  });

  test('no double award: three runs and a second entry → one row per entry', async () => {
    const order = await makeOrder();
    await addReceived(order, 11800);
    await run(order); await run(order); await run(order);
    expect(await extraRows(order)).toHaveLength(1);
    await addReceived(order, 5900, { sequence: 2 });
    await Promise.all([run(order), run(order)]);
    expect(await extraRows(order)).toHaveLength(2);
  });

  test('voided → taken back in full, once', async () => {
    const order = await makeOrder();
    const x = await addReceived(order, 11800);
    await run(order);
    const [earn] = await extraRows(order);
    await setExtra(x, { $set: { status: 'voided', voidedAt: NOV_NOW } });
    await run(order); await run(order);
    const rows = await extraRows(order);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ type: 'reverse', reverses: earn.key, reason: 'extra_void', centi: -earn.centi });
    expect(sum(rows)).toBe(0);
    // The order's own points are untouched.
    const own = await IncentiveLedgerEntry.find({ order, component: { $ne: 'extra' } }).lean();
    expect(own.every((r) => r.type === 'earn')).toBe(true);
  });

  test('edited amount → the old award is reversed (extra_edit) and the new amount earns once', async () => {
    const order = await makeOrder();
    const x = await addReceived(order, 11800);
    await run(order);
    const [first] = await extraRows(order);
    expect(first.centi).toBe(expectedCenti(100000, 11800));
    await setExtra(x, { $set: { amount: 23600, rev: 1, editedAt: NOV_NOW } });
    await run(order); await run(order);
    const rows = await extraRows(order);
    expect(rows).toHaveLength(3);
    const reversal = rows.find((r) => r.type === 'reverse');
    const fresh = rows.find((r) => r.type === 'earn' && r.key !== first.key);
    expect(reversal).toMatchObject({ reverses: first.key, reason: 'extra_edit', centi: -first.centi });
    expect(fresh).toMatchObject({ centi: expectedCenti(100000, 23600) });
    expect(fresh.key).toMatch(/\.v1:/);
    expect(sum(rows)).toBe(expectedCenti(100000, 23600));
    // Changed to a delivery charge: the award goes, no new one.
    await setExtra(x, { $set: { 'received.purpose': 'delivery', rev: 2 } });
    await run(order);
    expect(sum(await extraRows(order))).toBe(0);
  });

  test('flagged for refund → taken back, and stays taken back if the refund later fails', async () => {
    const order = await makeOrder();
    const x = await addReceived(order, 11800);
    await run(order);
    await setExtra(x, { $set: { refund: { status: 'due', dueReason: 'Order cancelled' } } });
    await run(order);
    expect(sum(await extraRows(order))).toBe(0);
    await setExtra(x, { $set: { 'refund.status': 'failed' } });
    await run(order);
    const rows = await extraRows(order);
    expect(rows).toHaveLength(2);
    expect(rows[1].reason).toBe('extra_refund');
  });

  test('whole order cancelled → the extra goes with it', async () => {
    const order = await makeOrder();
    await addReceived(order, 11800);
    await run(order);
    await db().collection('orders').updateOne({ _id: order }, { $set: { status: 'cancelled', paymentStatus: 'refunded' } });
    await run(order);
    expect(sum(await extraRows(order))).toBe(0);
  });

  test('delivery / packing / other charges earn no points; only product money does', async () => {
    const order = await makeOrder();
    await addReceived(order, 500, { received: { purpose: 'delivery' } });
    await addReceived(order, 300, { sequence: 2, received: { purpose: 'packing' } });
    await addReceived(order, 200, { sequence: 3, received: { purpose: 'other' } });
    await run(order);
    expect(await extraRows(order)).toHaveLength(0);
    await addReceived(order, 11800, { sequence: 4, received: { purpose: 'product' } });
    await run(order);
    expect(await extraRows(order)).toHaveLength(1);
  });

  test('a paid extra charge turned into a price change earns like product money; a plain one does not', async () => {
    const order = await makeOrder();
    const x = await addReceived(order, 11800, { paidVia: 'bank_transfer', received: undefined });
    await db().collection('order_extra_charges').updateOne({ _id: x }, { $unset: { received: '' } });
    await run(order);
    expect(await extraRows(order)).toHaveLength(0);
    await setExtra(x, { $set: { received: { purpose: 'product', gst: 1800 } } });
    await run(order); await run(order);
    const rows = await extraRows(order);
    expect(rows).toHaveLength(1);
    expect(rows[0].centi).toBe(expectedCenti(100000, 11800));
  });

  test('a website order with no seller earns nothing', async () => {
    const order = await makeOrder({ salesUser: null });
    await addReceived(order, 11800);
    await run(order);
    expect(await IncentiveLedgerEntry.countDocuments({ order })).toBe(0);
  });

  test('an extra in a later month is not counted as another order in that month', async () => {
    const order = await makeOrder();
    await addReceived(order, 11800, { paidAt: new Date('2026-11-05T06:00:00Z') });
    await run(order);
    const [row] = await extraRows(order);
    expect(row.month).toBe('2026-11');
    const { statements: [asha] } = await months.computeStatements('2026-11');
    expect(asha).toMatchObject({ earnerKey: `u:${seller._id}`, orders: 0 });
    expect(asha.ledgerPoints).toBeGreaterThan(0);
  });

  describe('money that came in before Roav Points started (upgrade moved onto a new order)', () => {
    const DEC = new Date('2026-12-16T10:00:00Z');
    const DEC_NOW = new Date('2026-12-17T10:00:00Z');
    afterEach(() => { process.env.INCENTIVES_START_MONTH = '2020-01'; });
    const decOrder = async () => {
      const order = await makeOrder({ paidAt: DEC, listDate: DEC, createdAt: DEC });
      await db().collection('payments').updateOne({ order }, { $set: { createdAt: DEC } });
      return order;
    };

    test('an October advance moved onto a December order earns nothing; the order itself still earns', async () => {
      process.env.INCENTIVES_START_MONTH = '2026-11';
      const order = await decOrder();
      await addReceived(order, 185000, { paidAt: OCT });
      await run(order, DEC_NOW);
      expect(await extraRows(order)).toHaveLength(0);
      const core = await IncentiveLedgerEntry.find({ order, component: { $in: ['core', 'order'] } }).lean();
      expect(core).toHaveLength(2);
      expect(core.every((r) => r.month === '2026-12')).toBe(true);
    });

    test('an award already written for it is taken back once, with its own reason', async () => {
      const order = await decOrder();
      await addReceived(order, 185000, { paidAt: OCT });
      await run(order, DEC_NOW); // written while the start month did not cover it
      expect(sum(await extraRows(order))).toBeGreaterThan(0);
      process.env.INCENTIVES_START_MONTH = '2026-11';
      await run(order, DEC_NOW);
      await run(order, DEC_NOW);
      const rows = await extraRows(order);
      const reversals = rows.filter((r) => r.type === 'reverse');
      expect(reversals).toHaveLength(1);
      expect(reversals[0].reason).toBe('extra_before_start');
      expect(sum(rows)).toBe(0);
    });

    test('money that came in from November on still earns', async () => {
      process.env.INCENTIVES_START_MONTH = '2026-11';
      const order = await decOrder();
      await addReceived(order, 11800, { paidAt: new Date('2026-11-05T06:00:00Z') });
      await run(order, DEC_NOW);
      const rows = await extraRows(order);
      expect(rows).toHaveLength(1);
      expect(rows[0].centi).toBeGreaterThan(0);
    });
  });

  test('the sweep picks it up too', async () => {
    const order = await makeOrder();
    await addReceived(order, 11800);
    await ledger.runSweep({ now: NOV_NOW, log: { error: () => {} } });
    expect(await extraRows(order)).toHaveLength(1);
  });

  test('uses the order\'s rule set even when rules change later', async () => {
    const order = await makeOrder();
    await addReceived(order, 11800);
    const getRules = rulesCache();
    const { version } = await getRules('2026-10');
    await run(order);
    const [row] = await extraRows(order);
    expect(row.rulesVersion).toBe(version);
  });
});
