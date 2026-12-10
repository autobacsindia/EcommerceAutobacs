import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Listing } from '../src/api/types.ts';
import { clampCopies, codeOf, itemsParam, mergeRows, parseItemsParam, rowsFor, sheetCount } from '../src/features/labels.ts';

const A = 'a'.repeat(24);
const V = 'b'.repeat(24);
const listing = (over: Partial<Listing>) => ({ id: A, title: 'Wiper', sku: 'WB', barcode: '', variants: [], ...over }) as unknown as Listing;

test('the label carries the barcode, else the SKU (what the scanner matches)', () => {
  assert.equal(codeOf({ barcode: '8901234567890', sku: 'WB' }), '8901234567890');
  assert.equal(codeOf({ barcode: '', sku: 'WB' }), 'WB');
  assert.equal(codeOf({ barcode: 'X', sku: 'WB' }, { barcode: '', sku: 'WB-18' }), 'WB-18');
  assert.equal(codeOf({ barcode: '', sku: '' }), '');
});

test('a product with variants becomes one row per variant', () => {
  const l = listing({ variants: [{ id: V, name: '18 in', sku: 'WB-18', barcode: '', costPaise: null, qty: 0 }, { id: 'c'.repeat(24), name: '20 in', sku: '', barcode: '', costPaise: null, qty: 0 }] });
  const rows = rowsFor(l, 3);
  assert.deepEqual(rows.map((r) => [r.variantName, r.code, r.copies]), [['18 in', 'WB-18', 3], ['20 in', '', 3]]);
  assert.equal(rowsFor(l, 1, V).length, 1);
  assert.deepEqual(rowsFor(listing({}), 0).map((r) => [r.variantId, r.code, r.copies]), [[null, 'WB', 1]]);
});

test('adding the same row again adds copies, capped at 200', () => {
  const one = rowsFor(listing({}), 150);
  const merged = mergeRows(one, rowsFor(listing({}), 100));
  assert.equal(merged.length, 1);
  assert.equal(merged[0].copies, 200);
  assert.equal(one[0].copies, 150); // the original list is not changed
  assert.equal(clampCopies(Number.NaN), 1);
});

test('sheets: skip fills a part-used sheet; a roll is one label per page', () => {
  assert.deepEqual(sheetCount([{ copies: 5 }], 'a4-24', 20), { labels: 5, pages: 2 });
  assert.deepEqual(sheetCount([{ copies: 5 }], 'a4-24', 0), { labels: 5, pages: 1 });
  assert.deepEqual(sheetCount([{ copies: 3 }], 'roll-50x25', 9), { labels: 3, pages: 3 });
  assert.deepEqual(sheetCount([], 'a4-65', 0), { labels: 0, pages: 0 });
});

test('the items param round-trips, and bad pieces are dropped', () => {
  const items = [{ listingId: A, variantId: null, copies: 2 }, { listingId: A, variantId: V, copies: 12 }];
  assert.deepEqual(parseItemsParam(itemsParam(items)), items);
  assert.deepEqual(parseItemsParam(`${A}::0,../x::1,${A}:bad id:1,${A}::999`), [{ listingId: A, variantId: null, copies: 200 }]);
  assert.deepEqual(parseItemsParam(undefined), []);
});
