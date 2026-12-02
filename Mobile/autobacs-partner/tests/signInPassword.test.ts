/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetSignInPassword, rememberSignInPassword, signInPasswordFor } from '../src/auth/signInPassword.ts';

test('sign-in password is handed back only for the same account email', () => {
  rememberSignInPassword('  Supplier@Example.com ', 'Temp2345ab');
  assert.equal(signInPasswordFor('supplier@example.com'), 'Temp2345ab');
  assert.equal(signInPasswordFor('SUPPLIER@example.com '), 'Temp2345ab');
  assert.equal(signInPasswordFor('other@example.com'), null);
  assert.equal(signInPasswordFor(undefined), null);
  assert.equal(signInPasswordFor(''), null);
});

test('forget (sign-out / password saved / rejected) clears it', () => {
  rememberSignInPassword('a@b.co', 'Temp2345ab');
  forgetSignInPassword();
  assert.equal(signInPasswordFor('a@b.co'), null);
});

test('an empty password is never held', () => {
  rememberSignInPassword('a@b.co', '');
  assert.equal(signInPasswordFor('a@b.co'), null);
});
