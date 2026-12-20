/**
 * Saved items ↔ account wishlist rules. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountAfterMerge, addOutcome, idsToMerge, leftAfterMerge, readWishlist, readWishlists, toggleId,
} from '../savedRules.ts';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);

test('toggleId adds newest first and removes', () => {
  assert.deepEqual(toggleId([A], B), { next: [B, A], saved: true });
  assert.deepEqual(toggleId([B, A], B), { next: [A], saved: false });
  assert.deepEqual(toggleId([A, B], C, 2).next, [C, A]);
});

test('readWishlists uses the FIRST list (website parity), newest first, skipping deleted products', () => {
  const res = {
    wishlists: [
      { _id: 'L1', items: [{ product: { _id: A } }, { product: null }, { product: B }, { product: { _id: A } }] },
      { _id: 'L2', items: [{ product: { _id: C } }] },
    ],
  };
  assert.deepEqual(readWishlists(res), { listId: 'L1', ids: [A, B] });
});

test('no wishlist yet / junk answers read as empty', () => {
  assert.deepEqual(readWishlists({ wishlists: [] }), { listId: null, ids: [] });
  assert.deepEqual(readWishlists(null), { listId: null, ids: [] });
  assert.deepEqual(readWishlist({ items: [] }), { listId: null, ids: [] });
});

test('idsToMerge sends only what the account lacks, oldest first, valid ids only', () => {
  // phone list is newest first: C newest, A oldest
  assert.deepEqual(idsToMerge([C, 'junk', B, A], [B]), [A, C]);
  assert.deepEqual(idsToMerge([A], [A]), []);
});

test('addOutcome: already-there counts as added; gone products are dropped; failures retried', () => {
  assert.equal(addOutcome(null), 'added');
  assert.equal(addOutcome({ status: 400, message: 'Product already in wishlist' }), 'added');
  assert.equal(addOutcome({ status: 400, message: 'Product ID must be a valid MongoDB ObjectId' }), 'gone');
  assert.equal(addOutcome({ status: 404, message: 'Product not found or not available' }), 'gone');
  assert.equal(addOutcome({ status: 404, message: 'Wishlist not found' }), 'retry');
  assert.equal(addOutcome({ status: 0, message: 'No internet connection.' }), 'retry');
  assert.equal(addOutcome({ status: 401, message: 'Not authorized' }), 'retry');
  assert.equal(addOutcome({ status: 429 }), 'retry');
  assert.equal(addOutcome({ status: 500 }), 'retry');
});

test('after a merge the phone keeps only what could not move; the account shows what did', () => {
  const local = [C, B, A];
  const sent = idsToMerge(local, []); // [A, B, C]
  const outcomes = { [A]: 'added', [B]: 'retry', [C]: 'gone' };
  assert.deepEqual(leftAfterMerge(local, outcomes), [B]);
  assert.deepEqual(accountAfterMerge([], sent, outcomes), [A]);
  // An id never attempted (the run stopped) stays on the phone.
  assert.deepEqual(leftAfterMerge([A, B], { [A]: 'added' }), [B]);
});

test('accountAfterMerge puts merged ids on top without duplicating', () => {
  assert.deepEqual(accountAfterMerge([B], [A, C], { [A]: 'added', [C]: 'added' }), [C, A, B]);
});
