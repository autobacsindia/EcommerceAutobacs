import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVATAR_SIDE, avatarResize } from '../avatarRules.ts';

test('a big photo is shrunk by its longer side, whichever that is', () => {
  assert.deepEqual(avatarResize(4624, 3468), { width: AVATAR_SIDE });
  assert.deepEqual(avatarResize(3024, 4032), { height: AVATAR_SIDE });
  assert.deepEqual(avatarResize(3000, 3000), { width: AVATAR_SIDE });
});
test('a small photo is never blown up', () => {
  assert.equal(avatarResize(300, 200), null);
  assert.equal(avatarResize(AVATAR_SIDE, AVATAR_SIDE), null);
});
test('a photo of unknown size is still made small', () => {
  assert.deepEqual(avatarResize(), { width: AVATAR_SIDE });
  assert.deepEqual(avatarResize(0, 0), { width: AVATAR_SIDE });
});
