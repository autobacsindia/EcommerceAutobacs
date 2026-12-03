/**
 * The money to collect on one order — the formula every screen shares
 * (utils/extraCharge.js orderCollection / rowExtras), plus the Roav Points
 * payment proof ignoring extra-charge payments. Pure: no database.
 */
import { orderCollection, rowExtras, groupByOrder } from '../utils/extraCharge.js';
import { verifyPaid } from '../services/incentives/paymentProof.js';
import { moneySummary } from '../services/orderOverviewService.js';

const paidOrder = (over = {}) => ({
  _id: 'o1', totalAmount: 40000, paymentStatus: 'paid', status: 'processing', paidAt: new Date('2026-11-20'), ...over,
});
const extra = (amount, status, over = {}) => ({ order: 'o1', amount, status, ...over });

describe('orderCollection — the order header', () => {
  it('₹40,000 order + ₹2,500 extra the customer paid: ₹42,500 to collect, ₹42,500 paid, ₹0 due', () => {
    const c = orderCollection(paidOrder(), [extra(2500, 'paid')]);
    expect(c).toMatchObject({
      orderTotal: 40000, extrasAdded: 2500, extrasPaid: 2500, extrasUnpaid: 0,
      totalToCollect: 42500, paidSoFar: 42500, balanceDue: 0,
    });
  });

  it('an approved extra not paid yet is a balance due', () => {
    const c = orderCollection(paidOrder(), [extra(2500, 'approved')]);
    expect(c).toMatchObject({ totalToCollect: 42500, paidSoFar: 40000, balanceDue: 2500, extrasUnpaid: 2500 });
  });

  it('an extra still waiting for Accounts is shown apart and not owed yet', () => {
    const c = orderCollection(paidOrder(), [extra(2500, 'awaiting_accounts')]);
    expect(c).toMatchObject({ totalToCollect: 40000, balanceDue: 0, extrasAwaitingAccounts: 2500, extrasAdded: 0 });
  });

  it('rejected and cancelled extras add nothing', () => {
    const c = orderCollection(paidOrder(), [extra(900, 'rejected'), extra(700, 'cancelled')]);
    expect(c).toMatchObject({ totalToCollect: 40000, paidSoFar: 40000, balanceDue: 0, extrasAdded: 0 });
  });

  it('an old order with no extras is unchanged: total = its own snapshot', () => {
    const c = orderCollection(paidOrder(), []);
    expect(c).toMatchObject({ orderTotal: 40000, totalToCollect: 40000, paidSoFar: 40000, balanceDue: 0, extrasAdded: 0 });
    expect(rowExtras(paidOrder(), [])).toBeNull();
  });

  it('never changes the order it reads', () => {
    const order = paidOrder();
    const before = JSON.stringify(order);
    orderCollection(order, [extra(2500, 'paid')]);
    expect(JSON.stringify(order)).toBe(before);
  });

  it('an unpaid order paid in parts: counts only the paid parts', () => {
    const order = paidOrder({ paymentStatus: 'pending', status: 'awaiting_payment', paidAt: null,
      paymentParts: [{ amount: 15000, status: 'paid' }, { amount: 25000, status: 'pending' }] });
    expect(orderCollection(order, [])).toMatchObject({ paidSoFar: 15000, balanceDue: 25000 });
  });

  it('a closed order owes nothing', () => {
    const order = paidOrder({ paymentStatus: 'pending', status: 'cancelled', paidAt: null });
    expect(orderCollection(order, [extra(2500, 'approved')]).balanceDue).toBe(0);
  });

  it('a card offer at checkout lowers what the order owed', () => {
    const order = paidOrder({ gatewayOffer: { discount: 500, amountPaid: 39500 } });
    expect(orderCollection(order, [extra(2500, 'paid')])).toMatchObject({ totalToCollect: 42000, paidSoFar: 42000, balanceDue: 0 });
  });

  it('a refunded extra was still collected; the refund is its own figure', () => {
    const c = orderCollection(paidOrder(), [extra(2500, 'paid', { refund: { status: 'completed' } })]);
    expect(c).toMatchObject({ totalToCollect: 42500, paidSoFar: 42500, balanceDue: 0 });
  });

  it('adds in paise: no floating-point drift', () => {
    const c = orderCollection(paidOrder({ totalAmount: 0.1 }), [extra(0.2, 'paid'), extra(0.7, 'approved')]);
    expect(c.totalToCollect).toBe(1);
    expect(c.balanceDue).toBe(0.7);
  });

  it('the Admin overview box uses the same figures', () => {
    const extras = [extra(2500, 'paid'), extra(1000, 'approved')];
    const m = moneySummary({ order: paidOrder(), extras });
    const c = orderCollection(paidOrder(), extras);
    expect(m.totalToCollect).toBe(c.totalToCollect);
    expect(m.received).toBe(c.paidSoFar);
    expect(m.toCollect).toBe(c.balanceDue);
  });
});

describe('rowExtras / groupByOrder — the list rows', () => {
  it('a list row carries the extras and the total to collect', () => {
    expect(rowExtras(paidOrder(), [extra(2500, 'paid')])).toEqual({
      added: 2500, paid: 2500, unpaid: 0, awaitingAccounts: 0, totalToCollect: 42500, balanceDue: 0,
    });
  });

  it('groups one page of extras by order', () => {
    const m = groupByOrder([extra(1, 'paid', { order: 'a' }), extra(2, 'paid', { order: 'b' }), extra(3, 'approved', { order: 'a' })]);
    expect(m.get('a')).toHaveLength(2);
    expect(m.get('b')).toHaveLength(1);
  });
});

describe('verifyPaid — Roav Points payment proof', () => {
  const pay = (amount, over = {}) => ({ amount, paymentGateway: 'razorpay', gatewayPaymentId: `pay_${amount}`, status: 'completed', createdAt: new Date('2026-11-20'), ...over });
  const extraPay = (amount) => pay(amount, { gatewayPaymentId: `pay_x${amount}`, paymentDetails: { extraChargeLink: 'plink_1' } });

  it("does not count an extra charge's payment towards the order", () => {
    const proof = verifyPaid(paidOrder(), [pay(37500), extraPay(2500)]);
    expect(proof.verified).toBe(false);
    expect(proof.covered).toBe(37500);
  });

  it('the order paid in full plus a paid extra is verified on the order alone', () => {
    const proof = verifyPaid(paidOrder(), [pay(40000), extraPay(2500)]);
    expect(proof).toMatchObject({ verified: true, covered: 40000 });
  });

  it('the payment date never comes from the extra', () => {
    const order = paidOrder({ paidAt: null });
    const proof = verifyPaid(order, [pay(40000), { ...extraPay(2500), createdAt: new Date('2026-12-15') }]);
    expect(proof.paidAt).toEqual(new Date('2026-11-20'));
  });
});
