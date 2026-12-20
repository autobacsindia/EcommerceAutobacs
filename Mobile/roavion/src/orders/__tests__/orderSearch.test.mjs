/** My orders search + status filter. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterOrders, isFiltering, ORDER_STATUS_FILTERS } from '../orderSearch.ts';

const orders = [
  { id: '64aa00000000000000000001', code: 'AB-1A2B3C4D', status: 'delivered', items: [{ name: 'Seat Cover Black' }] },
  { id: '64aa00000000000000000002', code: '#1234', status: 'processing', items: [{ name: 'Floor Mat' }, { name: 'Dash Cam' }] },
  { id: '64aa00000000000000000003', code: 'AB-99FF00EE', status: 'cancelled', items: [] },
];

test('no search, all statuses: everything', () => assert.equal(filterOrders(orders, 'all', '  ').length, 3));
test('status filter', () => assert.deepEqual(filterOrders(orders, 'processing', '').map((o) => o.code), ['#1234']));
test('search by item name, case-insensitive', () => assert.deepEqual(filterOrders(orders, 'all', 'dash').map((o) => o.code), ['#1234']));
test('search by order number, with or without # / AB-', () => {
  assert.deepEqual(filterOrders(orders, 'all', '1a2b').map((o) => o.code), ['AB-1A2B3C4D']);
  assert.deepEqual(filterOrders(orders, 'all', 'ab-1a2b3c4d').map((o) => o.code), ['AB-1A2B3C4D']);
  assert.deepEqual(filterOrders(orders, 'all', '#1234').map((o) => o.code), ['#1234']);
  assert.deepEqual(filterOrders(orders, 'all', '1234').map((o) => o.code), ['#1234']);
});
test('search by raw id', () => assert.deepEqual(filterOrders(orders, 'all', '0003').map((o) => o.code), ['AB-99FF00EE']));
test('status and search together', () => assert.equal(filterOrders(orders, 'delivered', 'mat').length, 0));
test('filters mirror the website list', () => {
  assert.deepEqual(ORDER_STATUS_FILTERS.map((f) => f.value), ['all', 'awaiting_payment', 'processing', 'shipped', 'delivered', 'returned', 'cancelled']);
  assert.equal(isFiltering('all', ''), false);
  assert.equal(isFiltering('all', 'x'), true);
  assert.equal(isFiltering('shipped', ''), true);
});
