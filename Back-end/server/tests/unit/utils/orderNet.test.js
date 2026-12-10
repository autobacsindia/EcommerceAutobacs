import { describe, it, expect } from '@jest/globals';
import { orderNet, completedRefundsPaise, withoutRawCorrections } from '../../../utils/orderNet.js';
import { moneySummary } from '../../../services/orderOverviewService.js';

const LINE_A = '64b000000000000000000001';
const LINE_B = '64b000000000000000000002';
const order = (over = {}) => ({
  _id: '64a000000000000000000001',
  totalAmount: 11950,
  paymentStatus: 'paid',
  status: 'delivered',
  items: [
    { _id: LINE_A, name: 'Dash camera', price: 9950, quantity: 1 },
    { _id: LINE_B, name: 'Floor mats', price: 1000, quantity: 2 },
  ],
  ...over,
});
const correction = (over = {}) => ({
  _id: '64c000000000000000000001', lineId: LINE_A, lineName: 'Dash camera', units: 1,
  amountPaise: 80000, reason: 'missed_offer', status: 'paid', paidAt: new Date('2026-12-08'),
  raisedByName: 'Staff Person', note: 'internal note', payoutReference: 'UTR123',
  ...over,
});

describe('orderNet', () => {
  it('is null for an ordinary order — nothing on its response changes', () => {
    expect(orderNet(order())).toBeNull();
    expect(orderNet(null)).toBeNull();
  });

  it('a delivery-fee correction lowers the final amount but is not a product line', () => {
    const fee = correction({ _id: '64c000000000000000000009', lineId: undefined, lineName: 'Delivery fees', units: undefined, reason: 'delivery_fee', amountPaise: 166525 });
    const net = orderNet(order({ totalAmount: 34165.25, priceCorrections: [fee] }));
    expect(net).toMatchObject({ corrections: 1665.25, sentBack: 1665.25, finalAmount: 32500, lines: [] });
    expect(net.feeCorrections).toEqual([{
      id: '64c000000000000000000009', amount: 1665.25, reason: 'delivery_fee', reasonLabel: 'Delivery fee refunded',
      status: 'paid', paid: true, paidAt: new Date('2026-12-08'),
    }]);
    // Customer-safe: no staff name, note or payout reference on the row.
    expect(JSON.stringify(net)).not.toMatch(/Staff Person|internal note|UTR123/);
  });

  it("the owner's example: ₹11,950 with ₹800 sent back → ₹11,150, on that product's line", () => {
    const net = orderNet(order({ priceCorrections: [correction()] }));
    expect(net).toMatchObject({
      orderTotal: 11950, corrections: 800, correctionsPaid: 800, correctionsOwed: 0,
      refunded: 0, sentBack: 800, finalAmount: 11150, fullyRefunded: false,
    });
    expect(net.lines).toEqual([expect.objectContaining({
      lineId: LINE_A, name: 'Dash camera', original: 9950, reduced: 800, total: 9150,
    })]);
  });

  it('an approved correction is off the final amount already, shown as still owed', () => {
    const net = orderNet(order({ priceCorrections: [correction({ status: 'approved', paidAt: null })] }));
    expect(net).toMatchObject({ corrections: 800, correctionsPaid: 0, correctionsOwed: 800, finalAmount: 11150 });
    expect(net.lines[0].corrections[0]).toMatchObject({ status: 'approved', paid: false });
  });

  it('ignores corrections that never committed money', () => {
    for (const status of ['awaiting_approval', 'rejected', 'cancelled']) {
      expect(orderNet(order({ priceCorrections: [correction({ status })] }))).toBeNull();
    }
  });

  it('adds two corrections on one line and keeps lines apart', () => {
    const net = orderNet(order({
      priceCorrections: [
        correction(),
        correction({ _id: '64c000000000000000000002', amountPaise: 15050 }),
        correction({ _id: '64c000000000000000000003', lineId: LINE_B, lineName: 'Floor mats', units: 2, amountPaise: 20000 }),
      ],
    }));
    expect(net.corrections).toBe(1150.5);
    expect(net.finalAmount).toBe(10799.5);
    expect(net.lines.find((l) => l.lineId === LINE_A)).toMatchObject({ reduced: 950.5, total: 8999.5 });
    expect(net.lines.find((l) => l.lineId === LINE_B)).toMatchObject({ original: 2000, reduced: 200, total: 1800 });
  });

  it('never gives the customer staff names, notes or bank references', () => {
    const text = JSON.stringify(orderNet(order({ priceCorrections: [correction()] })));
    expect(text).not.toMatch(/Staff Person|internal note|UTR123/);
    expect(text).toMatch(/Offer not applied/);
  });

  it('counts completed line-cancellation refunds, not ones still in progress', () => {
    const net = orderNet(order({
      cancellations: [
        { refund: { status: 'completed', amountPaise: 100000 } },
        { refund: { status: 'processing', amountPaise: 50000 } },
        { refund: { status: 'due', amountPaise: 50000 } },
      ],
    }));
    expect(net).toMatchObject({ refunded: 1000, corrections: 0, finalAmount: 10950 });
  });

  it('with the returns in hand: sums every refunded return and skips the copy on the order', () => {
    const o = order({
      refundDetails: { status: 'completed', amount: 500, notes: 'Return 64d000000000000000000002' },
      priceCorrections: [correction()],
    });
    const returns = [
      { refund: { status: 'completed', finalAmount: 700 } },
      { refund: { status: 'completed', finalAmount: 500 } },
      { refund: { status: 'processing', finalAmount: 900 } },
    ];
    expect(orderNet(o, { returns })).toMatchObject({ refunded: 1200, corrections: 800, sentBack: 2000, finalAmount: 9950 });
  });

  it('without the returns (a list row): the copy on the order stands in for the return', () => {
    const o = order({ refundDetails: { status: 'completed', amount: 500, notes: 'Return 64d000000000000000000002' } });
    expect(orderNet(o)).toMatchObject({ refunded: 500, finalAmount: 11450 });
    expect(completedRefundsPaise(o, [])).toBe(0);
  });

  it('a whole-order refund after a correction comes to nothing, never below zero', () => {
    const o = order({
      status: 'cancelled', paymentStatus: 'refunded',
      refundDetails: { status: 'completed', amount: 11150 },
      priceCorrections: [correction()],
    });
    expect(orderNet(o)).toMatchObject({ corrections: 800, refunded: 11150, sentBack: 11950, finalAmount: 0, fullyRefunded: true });
  });

  it('a refunded order with no amount on its old records still comes to nothing', () => {
    expect(orderNet(order({ paymentStatus: 'refunded' }))).toMatchObject({ refunded: 11950, finalAmount: 0 });
  });

  it('records that add up to more than the order are capped at the order', () => {
    const o = order({
      cancellations: [{ refund: { status: 'completed', amountPaise: 1195000 } }],
      priceCorrections: [correction()],
    });
    expect(orderNet(o)).toMatchObject({ corrections: 800, refunded: 11150, finalAmount: 0 });
  });

  it('a price change the customer paid later is inside the final amount', () => {
    const net = orderNet(order({ priceCorrections: [correction()] }), { priceChange: 500 });
    expect(net).toMatchObject({ orderTotal: 11950, priceChange: 500, finalAmount: 11650 });
  });

  it('a correction on a line no longer on the order keeps its saved name', () => {
    const net = orderNet(order({ priceCorrections: [correction({ lineId: '64b0000000000000000000ff', lineName: 'Old line' })] }));
    expect(net.lines[0]).toMatchObject({ name: 'Old line', original: null, total: null, reduced: 800 });
  });
});

describe('withoutRawCorrections', () => {
  it('drops the raw records and leaves the rest alone', () => {
    const o = order({ priceCorrections: [correction()] });
    const safe = withoutRawCorrections(o);
    expect(safe.priceCorrections).toBeUndefined();
    expect(safe.totalAmount).toBe(11950);
    expect(o.priceCorrections).toHaveLength(1); // the input is not changed
    const plain = order();
    expect(withoutRawCorrections(plain)).toBe(plain);
  });
});

describe('moneySummary with price corrections', () => {
  it('an ordinary order: final amount is the order total, nothing sent back', () => {
    const m = moneySummary({ order: order() });
    expect(m).toMatchObject({ corrections: 0, correctionsOwed: 0, finalAmount: 11950, refunded: 0, net: null });
  });

  it('a paid correction shows as refunded even when the Payment row missed it', () => {
    const m = moneySummary({ order: order({ priceCorrections: [correction()] }), payments: [] });
    expect(m).toMatchObject({ corrections: 800, refunded: 800, finalAmount: 11150 });
    expect(m.leftAfterSupplier).toBe(11150);
  });

  it('is not counted twice when the Payment row carries it too', () => {
    const m = moneySummary({
      order: order({ priceCorrections: [correction()] }),
      payments: [{ gatewayPaymentId: 'pay_1', refundAmount: 800 }],
    });
    expect(m.refunded).toBe(800);
  });

  it('an approved correction lowers the final amount but is not refunded yet', () => {
    const m = moneySummary({ order: order({ priceCorrections: [correction({ status: 'approved' })] }) });
    expect(m).toMatchObject({ corrections: 800, correctionsOwed: 800, refunded: 0, finalAmount: 11150 });
  });
});
