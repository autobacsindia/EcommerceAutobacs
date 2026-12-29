/** The order screen's records: the server's figures in RV web's words, and nothing worked out on the phone. */
import type { Http } from '../src/api/http';
import { createMoneyApi, moneyPaths } from '../src/api/money';
import { createOrdersApi, orderFiles } from '../src/api/orders';
import type { OrderNet, WorkCollection, WorkMoney } from '../src/api/types';
import { collectionText, hasSummaryPdf, linePriceTexts, moneyRows, moneyWarning, netCorrections, netRows } from '../src/lib/orderMoney';

const money: WorkMoney = { lines: [], itemsTotal: 1000, subtotal: 1000, discount: 0, couponCode: '', shipping: 0, tax: 152.54, total: 1000 };
const labels = (m: WorkMoney) => moneyRows(m, 2).map((r) => `${r.label}: ${r.value}`);

test('a plain order: items, delivery, total, GST', () => {
  expect(labels(money)).toEqual(['Items (2): ₹1,000', 'Delivery: Free', 'Order total: ₹1,000', 'Includes GST of: ₹152.54']);
});

test('discount, delivery, price change and bank offer each have their own line, as sent', () => {
  // The figures do not add up on purpose: the app must print them, not correct them.
  expect(labels({
    ...money, discount: 100, couponCode: 'DEC10', itemsPaid: 899, rounding: 0.5, shipping: 80, priceChange: { priceChange: 500, total: 7777, tax: 11 },
    gatewayOffer: { name: 'HDFC', discount: 50, amountPaid: 6666 },
  })).toEqual([
    'Items (2): ₹1,000', 'Discount (DEC10): −₹100', 'Items after discount: ₹899', 'Paise rounding: ₹0.5', 'Delivery: ₹80', 'Order total at checkout: ₹1,000',
    'Price change paid after ordering: +₹500', 'Order total: ₹7,777', 'Includes GST of: ₹11', 'Bank offer at payment (HDFC): −₹50', 'Customer paid: ₹6,666',
  ]);
});

test('an older order without saved prices says so', () => {
  expect(moneyRows({ ...money, subtotal: null, total: null }, 1)[0].value).toBe('Price not saved');
  expect(moneyWarning({ ...money, itemsTotal: null })).toMatch(/no saved price/);
  expect(moneyWarning({ ...money, itemsTotal: 900 })).toBe("The items add up to ₹900, but the order's items amount is ₹1,000.");
  expect(moneyWarning(money)).toBe('');
});

test('one item: price, discount share, and the GST of a price change shown apart, not added', () => {
  const l = { itemId: 'a', quantity: 3, price: 100, listPrice: 120, lineTotal: 300 };
  expect(linePriceTexts({ ...l, discountShare: 30, paid: 270, gst: 41 })).toEqual(['₹100 × 3 = ₹300 (listed at ₹120)', 'Discount share −₹30, after discount ₹270', 'Includes GST of ₹41']);
  expect(linePriceTexts({ ...l, listPrice: null, gst: 41, priceChange: { added: 50, total: 350, gst: 7 } })).toEqual([
    '₹100 × 3 = ₹300', '+ ₹50 price change = ₹350', 'Includes GST of ₹41 on the first price', 'Includes GST of ₹7 on the price change',
  ]);
  expect(linePriceTexts({ ...l, price: null })).toEqual(['Price not saved']);
});

test('to collect: extras, a price change, or just paid; an unpaid order is never called paid', () => {
  const c = { orderTotal: 1000, extrasAdded: 200, totalToCollect: 1200, paidSoFar: 1000, balanceDue: 200 } as WorkCollection;
  const o = { totalAmount: 1000, paymentStatus: 'paid' };
  expect(collectionText({ ...o, collection: c })).toEqual({ text: '₹1,000 order + ₹200 extra = ₹1,200 · ₹200 still due', due: true });
  expect(collectionText({ ...o, collection: { ...c, otherExtrasAdded: 0, priceChange: 200, balanceDue: 0 } })).toEqual({ text: '₹1,200 (incl. ₹200 price change) · all paid', due: false });
  expect(collectionText(o)).toEqual({ text: '₹1,000 paid', due: false });
  expect(collectionText({ ...o, paymentStatus: 'pending', collection: null })).toEqual({ text: '₹1,000 · not paid yet', due: true });
});

test('money sent back: nothing on an ordinary order, else the server final amount', () => {
  const net = { corrections: 100, correctionsOwed: 0, refunded: 50, sentBack: 150, finalAmount: 4242, fullyRefunded: false, lines: [{ lineId: 'a', name: 'Mat', corrections: [{ id: 'c', amount: 100, reasonLabel: 'Price match', paid: true, paidAt: null }] }], feeCorrections: [{ id: 'f', amount: 5, reasonLabel: 'Delivery fee refunded', paid: false, paidAt: null }] } as OrderNet;
  expect(netRows(null)).toEqual([]);
  expect(netRows({ ...net, sentBack: 0 })).toEqual([]);
  expect(netRows(net).map((r) => r.value)).toEqual(['−₹100', '−₹50', '₹4,242']);
  expect(netCorrections(net).map((c) => c.item)).toEqual(['Mat', '']);
});

test('the summary PDF is offered once paid; files open through the staff-only addresses', () => {
  expect(['paid', 'refunded', 'pending'].map((paymentStatus) => hasSummaryPdf({ paymentStatus }))).toEqual([true, true, false]);
  expect(orderFiles.summary('o 1')).toBe('/api/v1/staff/orders/o%201/order-summary');
  expect(orderFiles.saleProof('o1', 'f1')).toBe('/api/v1/staff/attribution/orders/o1/proof/f1');
  expect(orderFiles.productProof('o1', 'c1', 'f1')).toBe('/api/v1/staff/orders/o1/product-changes/c1/proof/f1');
});

test('product changes, bills and linked credit: an older server sends no bills and offers no change', async () => {
  const calls: string[] = [];
  const http = { get: async (p: string) => { calls.push(p); return {}; } } as unknown as Http;
  expect(await createOrdersApi(http).productChanges('o1')).toEqual({ changes: [], invoiceNeedsReplacing: false, changeable: [], agreementChannels: [] });
  const api = createMoneyApi({ http } as never);
  expect((await api.orderPayments('o1')).bills).toEqual([]);
  await api.orderCredit('o1', 'c 2');
  expect(calls).toEqual(['/staff/orders/o1/product-changes', moneyPaths.orderPayments('o1'), '/suppliers/credit/by-order/o1?after=c%202']);
});
