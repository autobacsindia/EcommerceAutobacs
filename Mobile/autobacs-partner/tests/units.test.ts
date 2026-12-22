import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseUnitsParam, unitsParam } from '../src/features/labels.ts';
import { receivedLabelItems, serialMoveFor } from '../src/features/stockSession.ts';
import { unitActions, unitMove } from '../src/features/unitActions.ts';

const ID = '64b000000000000000000001';

test('unit label requests survive the trip through the URL', () => {
  for (const u of [{ moveId: ID }, { listingId: ID }, { ids: [ID, '64b000000000000000000002'] }]) assert.deepEqual(parseUnitsParam(unitsParam(u)), u);
  for (const bad of [undefined, '', 'move:', 'other:abc', 'ids:!!', 'move']) assert.equal(parseUnitsParam(bad), null);
});

test('receiving by serial: new codes send how many, known serials send the list and no quantity', () => {
  assert.deepEqual(serialMoveFor('receive', null, 5, null, 'k'), { type: 'in', qty: 5, key: 'k', reason: 'received', makeCodes: true });
  assert.deepEqual(serialMoveFor('receive', ['A', 'B'], 0, 'v1', 'k', 'g1'), { type: 'in', key: 'k', variantId: 'v1', godown: 'g1', reason: 'received', serials: ['A', 'B'] });
  assert.deepEqual(serialMoveFor('count', [], 0, null, 'k'), { type: 'count', key: 'k', serials: [] });
});

test('units with serials get unit QR labels, not copies of the product label', () => {
  const base = { title: '', variantName: '', delta: 2, qtyAfter: 2, variantId: null };
  assert.deepEqual(receivedLabelItems([{ ...base, key: '1', listingId: 'a', units: 2 }, { ...base, key: '2', listingId: 'b', units: 0 }]), [{ listingId: 'b', variantId: null, copies: 2 }]);
});

test('what a unit offers depends on where it stands', () => {
  assert.deepEqual(unitActions('in_stock', false), ['sell', 'damage']);
  assert.deepEqual(unitActions('in_stock', true), ['sell', 'move', 'damage']);
  assert.deepEqual(unitActions('sold', true), ['return']);
  assert.deepEqual(unitActions('missing', true), []);
});

test('a unit leaves from the godown it is at, and names only itself', () => {
  const u = { serial: 'S1', variantId: null, godownId: 'g2' };
  assert.deepEqual(unitMove(u, 'sell', 'main', 'k'), { serials: ['S1'], key: 'k', type: 'out', reason: 'sold', godown: 'g2' });
  assert.deepEqual(unitMove(u, 'move', 'main', 'k'), { serials: ['S1'], key: 'k', type: 'transfer', godown: 'g2', toGodown: 'main' });
  assert.deepEqual(unitMove({ ...u, variantId: 'v' }, 'return', 'main', 'k'), { serials: ['S1'], key: 'k', variantId: 'v', type: 'in', reason: 'returned', godown: 'main' });
});
