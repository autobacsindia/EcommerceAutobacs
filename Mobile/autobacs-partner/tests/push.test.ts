/// <reference types="node" />
// Run: npm test. Where a notification tap may go (src/push/routes.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeCount, pushTarget } from '../src/push/routes.ts';

const ID = '64b7f0c2a1b2c3d4e5f60718';

test('a partner push opens the target the Updates tab would', () => {
  assert.deepEqual(pushTarget({ type: 'partner', kind: 'listing', target: { type: 'listing', id: ID } }), { type: 'listing', id: ID });
  assert.deepEqual(pushTarget({ type: 'partner', target: { type: 'enquiry', id: ID } }), { type: 'enquiry', id: ID });
  assert.deepEqual(pushTarget({ type: 'partner', kind: 'enquiry', target: { type: 'quote', id: ID } }), { type: 'quote', id: ID });
  for (const t of ['payments', 'products', 'profile', 'updates'] as const) {
    assert.deepEqual(pushTarget({ type: 'partner', target: { type: t } }), { type: t });
  }
});

test('extra fields in the payload are dropped', () => {
  assert.deepEqual(pushTarget({ type: 'partner', target: { type: 'payments', id: ID, path: '/evil' } }), { type: 'payments' });
});

test('an odd partner push falls back to the Updates tab', () => {
  assert.deepEqual(pushTarget({ type: 'partner', target: { type: 'listing', id: '../../admin' } }), { type: 'updates' });
  assert.deepEqual(pushTarget({ type: 'partner', target: { type: 'listing' } }), { type: 'updates' });
  assert.deepEqual(pushTarget({ type: 'partner', target: { type: 'quote', id: '../order' } }), { type: 'updates' });
  assert.deepEqual(pushTarget({ type: 'partner', target: { type: 'something-new' } }), { type: 'updates' });
  assert.deepEqual(pushTarget({ type: 'partner' }), { type: 'updates' });
});

test('a push that is not ours opens nothing', () => {
  for (const d of [null, undefined, 'x', 42, {}, { path: '/payslips' }, { type: 'hr', target: { type: 'payments' } }]) {
    assert.equal(pushTarget(d), null);
  }
});

test('icon badge is a small whole number', () => {
  assert.equal(badgeCount(3), 3);
  assert.equal(badgeCount(2.7), 2);
  assert.equal(badgeCount(-1), 0);
  assert.equal(badgeCount(500), 99);
  assert.equal(badgeCount(NaN), 0);
  assert.equal(badgeCount('4'), 0);
  assert.equal(badgeCount(undefined), 0);
});
