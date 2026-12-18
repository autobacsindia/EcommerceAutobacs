import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Listing } from '../src/api/types.ts';
import { currentQty, deltaLabel, matchCode, moveFor, parseMode, parseQty, sessionQty, summarize } from '../src/features/stockSession.ts';

const listing = (over: Partial<Listing>): Listing => ({
  id: 'a', title: 'Seat cover', sku: 'SC-1', barcode: '8901234567890', variants: [],
  stock: { tracked: true, qty: 7, lowAt: 2, state: 'ok' },
  ...over,
} as Listing);

test('an unknown mode falls back to receiving', () => {
  assert.equal(parseMode('count'), 'count');
  assert.equal(parseMode(undefined), 'receive');
  assert.equal(parseMode('delete-everything'), 'receive');
});

test('only exact barcode or SKU matches count, ignoring case', () => {
  const items = [listing({}), listing({ id: 'b', title: 'Seat cover pro', sku: 'SC-10', barcode: '' })];
  assert.deepEqual(matchCode(items, 'sc-1').map((h) => h.listing.id), ['a']);
  assert.deepEqual(matchCode(items, '8901234567890').map((h) => h.listing.id), ['a']);
  assert.equal(matchCode(items, 'SC').length, 0);
  assert.equal(matchCode(items, '   ').length, 0);
});

test("a variant's own barcode picks that variant", () => {
  const l = listing({ barcode: '', sku: 'MAT', variants: [
    { id: 'v1', name: 'Black', sku: 'MAT-B', barcode: '111', costPaise: null, qty: 3 },
    { id: 'v2', name: 'Beige', sku: 'MAT-G', barcode: '222', costPaise: null, qty: 5 },
  ] });
  assert.deepEqual(matchCode([l], '222'), [{ listing: l, variantId: 'v2' }]);
  assert.deepEqual(matchCode([l], 'mat'), [{ listing: l, variantId: null }]);
  assert.equal(currentQty(l, 'v2'), 5);
});

test('receiving needs at least 1; a count may be 0', () => {
  assert.equal(parseQty('receive', '0'), null);
  assert.equal(parseQty('receive', '4'), 4);
  assert.equal(parseQty('count', '0'), 0);
  assert.equal(parseQty('count', ''), null);
  assert.equal(parseQty('count', '2.5'), null);
  assert.equal(parseQty('count', '12345678'), null);
});

test('receive sends an "in" move as received; count sends the number on the shelf', () => {
  assert.deepEqual(moveFor('receive', 5, null, 'k-12345678'), { type: 'in', qty: 5, key: 'k-12345678', reason: 'received' });
  assert.deepEqual(moveFor('count', 0, 'v1', 'k-12345678'), { type: 'count', qty: 0, key: 'k-12345678', variantId: 'v1' });
});

test('the session tally adds up what came in and what was missing', () => {
  const s = summarize([
    { key: '1', title: 'A', variantName: '', delta: 5, qtyAfter: 5 },
    { key: '2', title: 'B', variantName: '', delta: -2, qtyAfter: 1 },
    { key: '3', title: 'C', variantName: '', delta: 0, qtyAfter: 4 },
  ]);
  assert.deepEqual(s, { products: 3, added: 5, removed: 2 });
  assert.equal(deltaLabel(3), '+3');
  assert.equal(deltaLabel(-2), '−2');
  assert.equal(deltaLabel(0), 'no change');
});

// Regression (bug 4): with several godowns a count replaces ONE godown's number,
// so the screen shows that godown's quantity and the move names the godown.
test('with several godowns, the session shows and books the chosen godown', () => {
  const l = listing({ stock: { tracked: true, qty: 10, lowAt: 2, state: 'ok' }, godownStock: [
    { godownId: 'main', variantId: null, qty: 6 }, { godownId: 'g2', variantId: null, qty: 4 },
  ] } as Partial<Listing>);
  assert.equal(sessionQty(l, null, 'g2', true), 4);
  assert.equal(sessionQty(l, null, 'main', true), 6);
  assert.equal(sessionQty(l, null, 'g3', true), 0);
  assert.equal(sessionQty(l, null, 'main', false), 10, 'one godown: the product total');
  assert.equal(moveFor('count', 10, null, 'k', 'g2').godown, 'g2');
  assert.equal('godown' in moveFor('count', 10, null, 'k', 'main'), false, 'main is the server default');
  assert.equal('godown' in moveFor('receive', 1, null, 'k'), false);
});
