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

test('sort: by date or by the amount shown, without changing the list passed in', async () => {
  const { sortOrders, parcelBadge } = await import('../orderSearch.ts');
  const list = [{ id: 1, placedAt: '2026-12-02', total: 50 }, { id: 2, placedAt: '2026-12-05', total: 10 }, { id: 3, placedAt: '', total: 90 }];
  const ids = (x) => sortOrders(list, x).map((o) => o.id);
  assert.deepEqual(ids('date-desc'), [2, 1, 3]);
  assert.deepEqual(ids('date-asc'), [3, 1, 2]);
  assert.deepEqual(ids('amount-desc'), [3, 1, 2]);
  assert.deepEqual(ids('amount-asc'), [2, 1, 3]);
  assert.deepEqual(list.map((o) => o.id), [1, 2, 3]);
  const box = (...st) => parcelBadge(st.map((status) => ({ status })));
  assert.equal(box('shipped'), '');
  assert.equal(box('shipped', 'lost'), '');
  assert.equal(box('shipped', 'delivered'), '1 of 2 parcels delivered');
  assert.equal(box('shipped', 'packed'), '1 of 2 parcels shipped');
  assert.equal(box('packed', 'packed'), '2 parcels · preparing');
  assert.equal(box('delivered', 'delivered'), 'All 2 parcels delivered');
});
