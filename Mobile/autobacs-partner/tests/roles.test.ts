/// <reference types="node" />
// Run: npm test. Which parts of the app an account has (src/features/roles.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rolesOf } from '../src/features/roles.ts';

test('an account from an older server is a warehouse partner only', () => {
  assert.deepEqual(rolesOf({}), { warehouse: true, buyer: false });
  assert.deepEqual(rolesOf(null), { warehouse: true, buyer: false });
});

test('roles follow the server', () => {
  assert.deepEqual(rolesOf({ roles: { warehouse: false, buyer: true } }), { warehouse: false, buyer: true });
  assert.deepEqual(rolesOf({ roles: { warehouse: true, buyer: true } }), { warehouse: true, buyer: true });
});
