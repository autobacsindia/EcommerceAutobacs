/**
 * Regression: signing out (or switching account) must drop the previous
 * customer's cached orders / updates. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldClearCustomerCache } from '../sessionCache.ts';

test('sign-out and account switch clear the cache', () => {
  assert.equal(shouldClearCustomerCache('a', null), true, 'sign-out');
  assert.equal(shouldClearCustomerCache('a', 'b'), true, 'switch account');
  assert.equal(shouldClearCustomerCache(null, 'b'), true, 'sign-in after browsing as guest');
});

test('launch and no-change keep the cache', () => {
  assert.equal(shouldClearCustomerCache(undefined, 'a'), false, 'launch: first answer is not a change');
  assert.equal(shouldClearCustomerCache(undefined, null), false);
  assert.equal(shouldClearCustomerCache('a', 'a'), false, 'same customer refreshed');
  assert.equal(shouldClearCustomerCache(null, null), false);
});
