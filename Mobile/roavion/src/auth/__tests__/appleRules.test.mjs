/** "Sign in with Apple": cancel detection, error wording, name cleanup. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAppleCancel, appleErrorMessage, applePersonName, APPLE_CANCEL_CODE } from '../appleRules.ts';

test('closing Apple\'s sheet is a cancel, nothing else is', () => {
  assert.equal(isAppleCancel({ code: APPLE_CANCEL_CODE }), true);
  assert.equal(isAppleCancel({ code: 'ERR_REQUEST_FAILED' }), false);
  assert.equal(isAppleCancel(new Error('x')), false);
  assert.equal(isAppleCancel(null), false);
});

test('server refusals read as plain sentences', () => {
  assert.match(appleErrorMessage('NO_EMAIL'), /did not share an email/);
  assert.match(appleErrorMessage('ALREADY_LINKED'), /different Apple ID/);
  assert.equal(appleErrorMessage(undefined, 'Server said so.'), 'Server said so.');
  assert.match(appleErrorMessage(undefined), /did not finish/);
});

test('the name from the first sign-in drops blanks and nulls', () => {
  assert.deepEqual(applePersonName({ givenName: ' Asha ', familyName: null }), { givenName: 'Asha', familyName: undefined });
  assert.equal(applePersonName({ givenName: '', familyName: '  ' }), undefined);
  assert.equal(applePersonName(null), undefined);
});
