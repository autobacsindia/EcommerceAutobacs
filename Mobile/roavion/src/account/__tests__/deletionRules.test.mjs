/** "Delete my account" wording. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deletionConfirmMessage, blockerAlert, deletionErrorMessage } from '../deletionRules.ts';

test('the confirm message says orders stay, it cannot be undone, and points are lost', () => {
  const m = deletionConfirmMessage(120);
  assert.match(m, /past orders stay on record/);
  assert.match(m, /You will lose 120 Roav Points\./);
  assert.match(m, /cannot be undone\.$/);
  assert.match(deletionConfirmMessage(1), /You will lose 1 Roav Point\./);
  assert.doesNotMatch(deletionConfirmMessage(0), /Roav Point/);
});

test('blockers: store credit offers support, an order on its way does not', () => {
  assert.deepEqual(blockerAlert({ code: 'OPEN_ORDERS', message: 'On its way.' }), { title: 'An order is on its way', message: 'On its way.', contact: false });
  assert.equal(blockerAlert({ code: 'STORE_CREDIT', message: 'x' }).contact, true);
  assert.equal(blockerAlert({ code: 'STAFF_ACCOUNT', message: 'x' }).contact, false);
  assert.equal(blockerAlert({ code: 'SOMETHING_NEW', message: '' }).message, 'Please contact us to delete your account.');
});

test('final-step errors: the server reason when known, plain words otherwise', () => {
  assert.equal(deletionErrorMessage({ code: 'OPEN_ORDERS', message: 'Wait for delivery.' }), 'Wait for delivery.');
  assert.equal(deletionErrorMessage({ status: 401 }), 'Please sign in again, then delete your account.');
  assert.match(deletionErrorMessage({ status: 500, message: 'Internal' }), /could not delete/);
  assert.match(deletionErrorMessage(null), /could not delete/);
});
