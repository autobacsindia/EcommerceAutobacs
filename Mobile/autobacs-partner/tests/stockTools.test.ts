import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Listing, StockTakeReport } from '../src/api/types.ts';
import { quickPlan } from '../src/features/quickEdit.ts';
import { monthLabel, stepMonth, thisMonth } from '../src/features/statement.ts';
import { stockAlertText } from '../src/features/stockAlert.ts';
import { earlierCount, moveFor } from '../src/features/stockSession.ts';
import { diffLabel, takeCsv, takeSummary } from '../src/features/stockTake.ts';
import { formatMoney } from '../src/lib/money.ts';

const L = (over: object = {}) => ({
  costPaise: 180000, stock: { tracked: true, qty: 5, lowAt: 2, state: 'ok' }, variants: [], ...over,
}) as unknown as Listing;
const form = (over: object = {}) => ({ price: '1800', lowAt: '2', rows: [{ variantId: null, price: '', qty: '' }], ...over });
const five = () => 5;

test('quick edit sends only what changed', () => {
  assert.deepEqual(quickPlan(L(), form(), five), { ok: true, fields: {}, counts: [] });
  assert.deepEqual(quickPlan(L(), form({ price: '1,750.50', lowAt: '' }), five), { ok: true, fields: { costPaise: 175050, lowStockAt: 0 }, counts: [] });
  assert.deepEqual(quickPlan(L(), form({ rows: [{ variantId: null, price: '', qty: '0' }] }), five), { ok: true, fields: {}, counts: [{ variantId: null, qty: 0 }] });
  assert.deepEqual(quickPlan(L(), form({ rows: [{ variantId: null, price: '', qty: '5' }] }), five), { ok: true, fields: {}, counts: [] });
});

test('a product never counted before is counted even at the number shown', () => {
  const l = L({ stock: { tracked: false, qty: 0, lowAt: 2, state: 'untracked' } });
  assert.deepEqual(quickPlan(l, form({ rows: [{ variantId: null, price: '', qty: '0' }] }), () => 0), { ok: true, fields: {}, counts: [{ variantId: null, qty: 0 }] });
});

test('one variant price sends the whole variant list, barcodes and all', () => {
  const l = L({ variants: [{ id: 'a', name: 'Red', sku: 'R', barcode: '8901', costPaise: null, qty: 1 }, { id: 'b', name: 'Blue', sku: '', barcode: '', costPaise: 90000, qty: 2 }] });
  const plan = quickPlan(l, form({ rows: [{ variantId: 'a', price: '1700', qty: '' }, { variantId: 'b', price: '900', qty: '3' }] }), (v) => (v === 'a' ? 1 : 2));
  assert.deepEqual(plan, {
    ok: true,
    fields: { variants: [{ id: 'a', name: 'Red', sku: 'R', barcode: '8901', costPaise: 170000 }, { id: 'b', name: 'Blue', sku: '', barcode: '', costPaise: 90000 }] },
    counts: [{ variantId: 'b', qty: 3 }],
  });
});

test('a bad price or level is refused, never sent as 0', () => {
  for (const f of [form({ price: '' }), form({ price: '0' }), form({ price: '12.345' }), form({ lowAt: 'x' }), form({ rows: [{ variantId: null, price: '', qty: '-1' }] })]) assert.equal(quickPlan(L(), f, five).ok, false);
});

test('the reorder pop-up speaks only when the server says the level was crossed', () => {
  const l = { stock: { tracked: true, qty: 2, lowAt: 3, state: 'low' } } as Listing;
  assert.equal(stockAlertText({ title: 'Horn', alert: null }, l), null);
  assert.equal(stockAlertText({ title: 'Horn' }, l), null); // older server
  assert.match(stockAlertText({ title: 'Horn', alert: 'low' }, l)!.message, /Horn: 2 left\. You asked to be told at 3\./);
  assert.equal(stockAlertText({ title: 'Horn', alert: 'out' }, l)!.title, 'None left');
});

test('a count is tagged with its stock take; receiving never is', () => {
  assert.equal(moveFor('count', 3, null, 'k', 'main', 't1').take, 't1');
  assert.equal('take' in moveFor('receive', 3, null, 'k', 'main', 't1'), false);
  assert.equal('take' in moveFor('count', 3, null, 'k'), false);
});

test('the latest count of the same product and size is the one added to', () => {
  const line = { title: '', variantName: '', delta: 0, qtyAfter: 0 };
  const lines = [{ ...line, key: '2', listingId: 'a', variantId: null, counted: 7 }, { ...line, key: '1', listingId: 'a', variantId: null, counted: 4 }];
  assert.deepEqual(earlierCount(lines, 'a', null), { counted: 7 });
  assert.equal(earlierCount(lines, 'a', 'v'), null);
});

test('stock take words and spreadsheet', () => {
  const totals = { products: 2, counted: 9, found: 1, missing: 3, foundPaise: 100, missingPaise: 300 };
  assert.equal(takeSummary(totals), '3 short, 1 over');
  assert.equal(takeSummary({ ...totals, found: 0, missing: 0 }), 'Everything matched');
  assert.equal(takeSummary({ ...totals, products: 0 }), 'Nothing counted yet');
  assert.deepEqual([diffLabel(-2), diffLabel(1), diffLabel(0)], ['2 short', '1 over', 'Correct']);
  const r = { rows: [{ title: '=Pads', variantName: '', expected: 5, counted: 2, diff: -3, diffPaise: -30050 }], notCounted: [{ title: 'Horn', variantName: 'Red', qty: 4 }] } as unknown as StockTakeReport;
  assert.equal(takeCsv(r), "Product,Variant,Expected,Counted,Difference,Difference value (Rs)\r\n'=Pads,,5,2,-3,-300.50\r\nHorn,Red,4,Not counted,,\r\n");
});

test('statement months cross the year; India time decides this month', () => {
  assert.equal(stepMonth('2027-01', -1), '2026-12');
  assert.equal(stepMonth('2026-12', 1), '2027-01');
  assert.equal(thisMonth(new Date('2026-12-31T19:00:00Z')), '2027-01');
  assert.equal(monthLabel('2026-12'), 'December 2026');
  assert.equal(formatMoney(120000, 'THB'), 'THB 1,200');
});
