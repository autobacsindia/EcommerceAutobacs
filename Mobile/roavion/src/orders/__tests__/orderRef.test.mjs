/**
 * The app shows the same order ID as the emails and the website. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerOrderRef } from '../orderRef.ts';

test('a Mongo id becomes AB- plus its last 8 characters, upper case', () => {
  assert.equal(customerOrderRef('64b7f0c2a1b2c3d4e5f60718'), 'AB-E5F60718');
});

test('anything that is not an order id gives an empty string, never "AB-undefined"', () => {
  for (const v of [undefined, null, '', 'abc', '#12345', '64b7f0c2a1b2c3d4e5f6071z']) {
    assert.equal(customerOrderRef(v), '');
  }
});
