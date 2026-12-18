/**
 * Regression: signing out (or switching account) must drop the previous
 * customer's cached orders / updates. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meFailureOutcome, parseCachedCustomer, shouldClearCustomerCache } from '../sessionCache.ts';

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

// ── offline launch must not sign the customer out (2026-12-18) ──────────────

test('only 401/403 sign out; offline, timeout and server errors are unknown', () => {
  assert.equal(meFailureOutcome({ status: 401 }), 'signed-out');
  assert.equal(meFailureOutcome({ status: 403 }), 'signed-out');
  assert.equal(meFailureOutcome({ status: 0 }), 'unknown');
  assert.equal(meFailureOutcome({ status: 503 }), 'unknown');
  assert.equal(meFailureOutcome(new Error('boom')), 'unknown');
  assert.equal(meFailureOutcome(null), 'unknown');
});

test('cached profile: valid JSON restores, junk or missing id reads as none', () => {
  assert.deepEqual(parseCachedCustomer('{"id":"u1","name":"Asha","email":"a@x.in","role":"customer"}'), { id: 'u1', name: 'Asha', email: 'a@x.in', role: 'customer' });
  assert.equal(parseCachedCustomer('{"name":"x"}'), null);
  assert.equal(parseCachedCustomer('not json'), null);
  assert.equal(parseCachedCustomer(null), null);
  assert.equal(parseCachedCustomer('{"id":"u1","email":"a@x.in","role":"root"}').role, 'customer');
});
