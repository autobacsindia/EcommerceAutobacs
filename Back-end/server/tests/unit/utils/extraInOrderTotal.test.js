/**
 * Fathima (Accounts head, 2026-12-11): extra money the customer paid for a product goes
 * INTO the order total, with the GST worked out on the combined total —
 * ₹15,000 already paid + ₹5,000 price change = ₹20,000. A voided or refunded price
 * change drops out (owner, 2026-12-11). The order snapshot is never rewritten.
 */
import { describe, it, expect } from '@jest/globals';
import mongoose from 'mongoose';
import {
  orderCollection, orderTotalWithPriceChanges, priceUpdateOf, productReceivedPaise, gstSplitPaise,
} from '../../../utils/extraCharge.js';
import { orderNet } from '../../../utils/orderNet.js';

const oid = () => new mongoose.Types.ObjectId();
const line = oid();
const gstInside = (rupees) => gstSplitPaise(Math.round(rupees * 100), 0.18).gst / 100;
// ₹15,000 GST-inclusive: GST ₹2,288.14 inside.
const order = (over = {}) => ({
  items: [{ _id: line, name: 'Roof box', price: 15000, quantity: 1 }],
  subtotal: 15000, tax: gstInside(15000), totalAmount: 15000,
  paymentStatus: 'paid', status: 'delivered', paidAt: new Date(), ...over,
});
const priceChange = (amount, over = {}) => ({
  _id: oid(), amount, status: 'paid', paidVia: 'received_outside',
  received: { purpose: 'product', gst: gstInside(amount), item: { lineId: line } }, ...over,
});

describe('extra paid for a product is inside the order total and its GST', () => {
  it('₹15,000 + ₹5,000 = ₹20,000, GST the same as GST inside ₹20,000', () => {
    const o = order();
    const now = orderTotalWithPriceChanges(o, [priceChange(5000)]);
    expect(now).toEqual({
      originalTotal: 15000, originalTax: 2288.14, priceChange: 5000, priceChangeGst: 762.71, total: 20000, tax: 3050.85,
    });
    expect(now.tax).toBe(gstInside(20000));
    // Every screen reads the same figure.
    expect(priceUpdateOf(o, [priceChange(5000)])).toMatchObject({ totalAmount: 20000, tax: 3050.85 });
    expect(orderCollection(o, [priceChange(5000)])).toMatchObject({ orderTotal: 15000, orderTotalNow: 20000, priceChange: 5000 });
    // The order record itself is untouched.
    expect(o).toMatchObject({ totalAmount: 15000, tax: 2288.14, subtotal: 15000 });
  });

  it('two price changes add up', () => {
    const now = orderTotalWithPriceChanges(order(), [priceChange(5000), priceChange(2000)]);
    expect(now).toMatchObject({ priceChange: 7000, total: 22000 });
    expect(Math.abs(now.tax - gstInside(22000))).toBeLessThanOrEqual(0.01); // per-entry paise rounding
  });

  it('a voided price change drops out of the total and the GST', () => {
    const extras = [priceChange(5000), priceChange(2000, { status: 'voided' })];
    expect(orderTotalWithPriceChanges(order(), extras)).toMatchObject({ priceChange: 5000, total: 20000, tax: 3050.85 });
    expect(orderCollection(order(), extras)).toMatchObject({ orderTotalNow: 20000 });
  });

  it('a refunded price change drops out everywhere (the admin overview included); a failed refund still counts', () => {
    const refunded = [priceChange(5000, { refund: { status: 'completed' } })];
    expect(orderTotalWithPriceChanges(order(), refunded)).toMatchObject({ priceChange: 0, total: 15000, tax: 2288.14 });
    expect(orderCollection(order(), refunded)).toMatchObject({ priceChange: 0, orderTotalNow: 15000 });
    expect(priceUpdateOf(order(), refunded)).toBeNull();
    const failed = [priceChange(5000, { refund: { status: 'failed' } })];
    expect(orderTotalWithPriceChanges(order(), failed)).toMatchObject({ total: 20000 });
  });

  it('other extra charges (delivery, packing, a plain extra charge) stay apart: not in the order total or its GST', () => {
    const delivery = priceChange(300, { received: { purpose: 'delivery', gst: 0 } });
    const plain = { _id: oid(), amount: 800, status: 'paid', paidVia: 'razorpay_link' };
    const now = orderTotalWithPriceChanges(order(), [priceChange(5000), delivery, plain]);
    expect(now).toMatchObject({ priceChange: 5000, total: 20000, tax: 3050.85 });
    expect(orderCollection(order(), [priceChange(5000), delivery, plain]))
      .toMatchObject({ orderTotalNow: 20000, otherExtrasAdded: 1100, totalToCollect: 21100 });
  });

  it('a refund after a price change: the final amount counts the ₹5,000 once, never twice', () => {
    const correction = {
      _id: oid(), lineId: line, lineName: 'Roof box', units: 1, amountPaise: 100000, reason: 'missed_offer', status: 'paid', paidAt: new Date(),
    };
    const extras = [priceChange(5000)];
    const net = orderNet(order({ priceCorrections: [correction] }), { priceChange: productReceivedPaise(extras) / 100 });
    expect(net).toMatchObject({ orderTotal: 15000, priceChange: 5000, sentBack: 1000, finalAmount: 19000 });

    // Whole order cancelled: the price change is flagged "refund due" and goes back on its
    // own payment, so it is out of the order's figure — the order refund is ₹15,000, not ₹20,000.
    const due = [priceChange(5000, { refund: { status: 'due' } })];
    const cancelled = orderNet(order({ paymentStatus: 'refunded', status: 'cancelled' }), { priceChange: productReceivedPaise(due) / 100 });
    expect(cancelled).toMatchObject({ refunded: 15000, sentBack: 15000, finalAmount: 0 });
  });
});
