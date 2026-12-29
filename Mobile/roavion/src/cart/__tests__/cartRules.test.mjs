import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartNotes, linePrice, mergeNotes } from '../cartRules.ts';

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

test("a line shows today's price, and the price it was added at when that moved", () => {
  assert.deepEqual(linePrice(500, { from: 500, to: 450 }), { price: 450, was: 500 });
  assert.deepEqual(linePrice(500, null), { price: 500, was: null });
  assert.deepEqual(linePrice(500, { from: 500, to: 500 }), { price: 500, was: null });
  assert.deepEqual(linePrice(undefined, undefined), { price: 0, was: null });
});
