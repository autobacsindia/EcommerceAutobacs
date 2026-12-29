import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartNotes, priceNow, mergeNotes } from '../cartRules.ts';

const removed = { type: 'REMOVED_OUT_OF_STOCK', productId: 'p1', productName: 'Roll Bar', createdAt: '2026-12-29T05:00:00Z', message: 'x' };

test('a product the server took out of the cart is named, never silently gone', () => {
  const [note] = cartNotes([removed]);
  assert.match(note.text, /^Roll Bar is no longer available/);
  assert.equal(cartNotes([{ type: 'REMOVED_OUT_OF_STOCK' }]).length, 1);
});

test('other changes and odd answers say nothing', () => {
  assert.deepEqual(cartNotes([{ type: 'PRICE_UPDATED', productId: 'p1' }]), []);
  assert.deepEqual(cartNotes(undefined), []);
  assert.deepEqual(cartNotes([null]), []);
});

test('the same removal on the next read is not said twice, nor after it was dismissed', () => {
  const first = mergeNotes([], cartNotes([removed]), new Set());
  assert.equal(first.length, 1);
  assert.equal(mergeNotes(first, cartNotes([removed]), new Set()), first); // same list, no re-render
  assert.deepEqual(mergeNotes([], cartNotes([removed]), new Set([first[0].key])), []);
  assert.equal(mergeNotes(first, cartNotes([{ ...removed, productId: 'p2' }]), new Set()).length, 2);
});

test("a price that moved since the item was added is reported; an unchanged one is not", () => {
  assert.equal(priceNow({ from: 500, to: 450 }), 450);
  assert.equal(priceNow({ from: 500, to: 500 }), null);
  assert.equal(priceNow(null), null);
  assert.equal(priceNow(undefined), null);
  assert.equal(priceNow({}), null);
});
