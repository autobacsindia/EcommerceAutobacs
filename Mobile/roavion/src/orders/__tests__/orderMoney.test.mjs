/** Order price breakdown + address: the server's numbers, read as they are. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerFeeLines, refundStatusLabel, toRefundInfo, toOrderMoney, toShippingAddress } from '../orderMoney.ts';

test('fee lines: docket, fuel and payment fold into Shipping fee, to the paisa', () => {
  const out = customerFeeLines([
    { code: 'shipping', label: 'Shipping fee', amount: 100.1 },
    { code: 'docket', label: 'Docket', amount: 0.2 },
    { code: 'fuel', label: 'Fuel', amount: 12.35 },
    { code: 'remote', label: 'Remote area', amount: 50 },
  ]);
  assert.deepEqual(out, [
    { code: 'shipping', label: 'Shipping fee', amount: 112.65 },
    { code: 'remote', label: 'Remote area', amount: 50 },
  ]);
  assert.deepEqual(customerFeeLines([{ code: 'payment', label: 'Platform', amount: 5 }]), [{ code: 'shipping', label: 'Shipping fee', amount: 5 }]);
  const plain = [{ code: 'shipping', label: 'Shipping fee', amount: 80 }];
  assert.deepEqual(customerFeeLines(plain), plain);
});

test('an ordinary order: snapshot amounts as sent, nothing invented', () => {
  const m = toOrderMoney({ subtotalBeforeTax: 1000, tax: 180, shippingCost: 0, discount: 0, totalAmount: 1180 });
  assert.equal(m.subtotalBeforeTax, 1000);
  assert.equal(m.tax, 180);
  assert.equal(m.total, 1180);
  assert.equal(m.deliveryFees, null);
  assert.equal(m.net, null);
  assert.equal(m.gatewayOffer, null);
  assert.deepEqual(m.extras, []);
  assert.equal(m.extraTotals, null);
  assert.equal(m.emiLabel, null);
  assert.equal(m.priceUpdate, null);
});

test('missing subtotal stays unknown (shown as —), not zero', () => {
  assert.equal(toOrderMoney({ totalAmount: 5 }).subtotalBeforeTax, null);
});

test('price change paid after ordering restates subtotal, tax and total from the server', () => {
  const m = toOrderMoney({
    subtotalBeforeTax: 1000, tax: 180, totalAmount: 1180,
    priceUpdate: { subtotalBeforeTax: 1100, tax: 198, totalAmount: 1298, added: 118, gst: 18 },
  });
  assert.equal(m.subtotalBeforeTax, 1100);
  assert.equal(m.tax, 198);
  assert.equal(m.total, 1298);
  assert.deepEqual(m.priceUpdate, { added: 118, gst: 18 });
});

test('delivery fees, discount, offer, refunds, extras and EMI come straight through', () => {
  const m = toOrderMoney({
    totalAmount: 2000,
    discount: 100,
    salesDiscount: { percent: 5, amount: 100 },
    deliveryFees: { lines: [{ code: 'shipping', label: 'Shipping fee', amount: 90 }, { code: 'fuel', label: 'Fuel', amount: 10 }], total: 100, charged: 0, offer: { code: 'BF', applied: true, saving: 100 } },
    savings: { discount: 100, deliveryFees: 100, total: 200 },
    gatewayOffer: { name: 'HDFC 5% off', discount: 50, amountPaid: 1950 },
    net: {
      sentBack: 300, corrections: 200, correctionsOwed: 50, refunded: 100, finalAmount: 1650, fullyRefunded: false,
      lines: [{ name: 'Seat cover', corrections: [{ id: 'c1', amount: 200, reasonLabel: 'Price drop', paid: true, paidAt: '2026-12-01T00:00:00Z' }] }],
      feeCorrections: [{ id: 'c2', amount: 0, reasonLabel: 'Delivery fee refunded', paid: false, paidAt: null }],
    },
    extraCharges: [{ id: 'e1', amount: 500, reason: 'Fitting', statusLabel: 'Waiting for payment', payUrl: 'https://rzp.io/l/x', hasReceipt: false }, { amount: 1 }],
    extraChargeTotals: { extrasPaid: 0, finalAmount: 2000 },
    payment: { methodDetails: { emi: { duration: 6 } }, emiPlanLabel: 'Credit Card EMI · HDFC' },
  });
  assert.deepEqual(m.deliveryFees.lines, [{ code: 'shipping', label: 'Shipping fee', amount: 100 }]);
  assert.equal(m.deliveryFees.offer.applied, true);
  assert.equal(m.discountPercent, 5);
  assert.deepEqual(m.savings, { discount: 100, deliveryFees: 100, total: 200 });
  assert.deepEqual(m.gatewayOffer, { name: 'HDFC 5% off', discount: 50, amountPaid: 1950 });
  assert.equal(m.net.finalAmount, 1650);
  assert.equal(m.net.rows.length, 2);
  assert.equal(m.net.rows[0].lineName, 'Seat cover');
  assert.equal(m.extras.length, 1, 'an extra with no id is dropped');
  assert.equal(m.extras[0].payUrl, 'https://rzp.io/l/x');
  assert.equal(m.emiLabel, 'Credit Card EMI · HDFC');
});

test('net with nothing sent back is not shown', () => {
  assert.equal(toOrderMoney({ net: { sentBack: 0, finalAmount: 10, lines: [] } }).net, null);
});

test('delivery address: the order snapshot, one street part per line', () => {
  assert.deepEqual(
    toShippingAddress({ fullName: 'A B', phone: '98', houseNumber: '12A', addressLine1: 'MG Road', landmark: ' Near park ', city: 'Kochi', state: 'Kerala', postalCode: '682001' }),
    { fullName: 'A B', street: ['12A', 'MG Road', 'Landmark: Near park'], cityLine: 'Kochi, Kerala', postalCode: '682001', phone: '98', alternatePhone: '' },
  );
  assert.equal(toShippingAddress(null), null);
  assert.equal(toShippingAddress({ landmark: '  ' }), null);
});

test('refund information: only a real refund, and "Refunded" only when completed', () => {
  assert.equal(toRefundInfo(undefined), null);
  assert.equal(toRefundInfo({ status: 'pending', amount: 0 }), null); // empty record on older orders
  assert.deepEqual(toRefundInfo({ requestedAt: '2026-12-01', amount: 499.5, status: 'failed', refundMethod: 'offline' }), { amount: 499.5, status: 'failed', method: 'offline' });
  assert.equal(refundStatusLabel('completed'), 'Refunded');
  for (const s of ['pending', 'processing', 'failed']) assert.doesNotMatch(refundStatusLabel(s), /Refunded/);
});
