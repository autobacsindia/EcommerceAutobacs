/**
 * Price changes the customer paid outside the website (owner, 2026-12-04): the product
 * line shows the new price, totals and GST move, and the margin gets the money on the
 * right line. Pure functions — the order snapshot is never rewritten.
 */
import mongoose from 'mongoose';
import {
  linePricesWithExtras, orderAtCurrentPrice, priceUpdateOf, productReceivedByLine, mayRecordReceived, orderCollection,
} from '../../../utils/extraCharge.js';
import { lineSales } from '../../../utils/supplierMargin.js';

const oid = () => new mongoose.Types.ObjectId();
const winch = oid();
const mount = oid();
const order = {
  items: [{ _id: winch, name: 'Winch', price: 40500, quantity: 1 }, { _id: mount, name: 'Mount', price: 1000, quantity: 2 }],
  subtotal: 42500, tax: 6483.05, totalAmount: 42500, paymentStatus: 'paid', status: 'delivered', paidAt: new Date(),
};
const pc = (amount, over = {}) => ({
  _id: oid(), amount, status: 'paid', paidVia: 'received_outside',
  received: { purpose: 'product', gst: Math.round((amount - amount / 1.18) * 100) / 100, item: { lineId: winch } }, ...over,
});

describe('linePricesWithExtras', () => {
  it('a named line gets the whole price change; the others are not listed', () => {
    const m = linePricesWithExtras(order, [pc(500)]);
    expect([...m.keys()]).toEqual([String(winch)]);
    expect(m.get(String(winch))).toMatchObject({ original: 40500, added: 500, total: 41000, unitPrice: 41000 });
  });

  it('per-unit price on a quantity-2 line', () => {
    const m = linePricesWithExtras(order, [pc(300, { received: { purpose: 'product', gst: 0, item: { lineId: mount } } })]);
    expect(m.get(String(mount))).toMatchObject({ original: 2000, total: 2300, unitPrice: 1150 });
  });

  it('an older entry with no line is spread by value, to the paisa', () => {
    const m = linePricesWithExtras(order, [pc(425, { received: { purpose: 'product', gst: 0 } })]);
    const added = [...m.values()].reduce((s, v) => s + v.added, 0);
    expect(added).toBe(425);
    expect(m.get(String(winch)).added).toBeGreaterThan(m.get(String(mount)).added);
  });

  it('voided, refunded and delivery entries change no price', () => {
    const m = linePricesWithExtras(order, [
      pc(500, { status: 'voided' }), pc(500, { refund: { status: 'completed' } }),
      pc(500, { received: { purpose: 'delivery', gst: 0 } }),
    ]);
    expect(m.size).toBe(0);
    expect(priceUpdateOf(order, [])).toBeNull();
  });
});

describe('priceUpdateOf / orderAtCurrentPrice', () => {
  it('totals and GST move by the price change, from the snapshot', () => {
    const u = priceUpdateOf(order, [pc(500)], 36016.95);
    expect(u).toMatchObject({ added: 500, gst: 76.27, taxable: 423.73, tax: 6559.32, totalAmount: 43000, subtotalBeforeTax: 36440.68 });
  });

  it('the display copy carries the new line and totals; the original object is untouched', () => {
    const copy = orderAtCurrentPrice(order, [pc(500)]);
    expect(copy.items[0]).toMatchObject({ price: 41000, lineTotal: 41000 });
    expect(copy).toMatchObject({ subtotal: 43000, totalAmount: 43000 });
    expect(order.items[0].price).toBe(40500);
    expect(order.totalAmount).toBe(42500);
    expect(orderAtCurrentPrice(order, [])).toBe(order);
  });

  it('orderCollection splits a price change into the order total, apart from other extras', () => {
    const delivery = pc(150, { received: { purpose: 'delivery', gst: 0 } });
    const c = orderCollection(order, [pc(500), delivery]);
    expect(c).toMatchObject({ orderTotal: 42500, priceChange: 500, orderTotalNow: 43000, otherExtrasAdded: 150, extrasPaid: 650, totalToCollect: 43150 });
  });
});

describe('margin: the money lands on its own line', () => {
  it('productReceivedByLine + lineSales', () => {
    const extra = productReceivedByLine([pc(500), pc(200, { received: { purpose: 'product', gst: 0 } })]);
    expect(extra.byLine.get(String(winch))).toBe(50000);
    expect(extra.spread).toBe(20000);
    const plain = lineSales(order);
    const sales = lineSales(order, extra);
    const winchUp = sales.get(String(winch)) - plain.get(String(winch));
    const mountUp = sales.get(String(mount)) - plain.get(String(mount));
    expect(winchUp + mountUp).toBe(70000);
    expect(winchUp).toBeGreaterThanOrEqual(50000);
  });

  it('a plain number is still spread (older callers)', () => {
    const sales = lineSales(order, 10000);
    const plain = lineSales(order);
    expect([...sales.values()].reduce((a, b) => a + b, 0) - [...plain.values()].reduce((a, b) => a + b, 0)).toBe(10000);
  });
});

describe('who may record / edit / void', () => {
  const staff = (team, isHead = false) => ({ role: 'staff', staff: { team, isHead, active: true } });
  it('admin, Marketing head and Accounts — no one else', () => {
    expect(mayRecordReceived({ role: 'admin' })).toBe(true);
    expect(mayRecordReceived(staff('marketing', true))).toBe(true);
    expect(mayRecordReceived(staff('accounts'))).toBe(true);
    expect(mayRecordReceived(staff('marketing'))).toBe(false);
    expect(mayRecordReceived(staff('sales', true))).toBe(false);
    expect(mayRecordReceived({ role: 'customer' })).toBe(false);
  });
});
