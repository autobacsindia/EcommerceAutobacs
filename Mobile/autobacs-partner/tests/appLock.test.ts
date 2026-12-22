import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPicking, LOCK_AFTER_MS, PICKING_MS, shouldLock, whilePicking } from '../src/settings/lockRules.ts';
import { DEFAULT_SETTINGS, mergeSettings, parseSettings, serializeSettings } from '../src/settings/settings.ts';

test('app lock is off by default, for older saved settings and for a bad value', () => {
  assert.equal(DEFAULT_SETTINGS.appLock, false);
  assert.equal(parseSettings('{"sound":false}').appLock, false);
  assert.equal(parseSettings('{"appLock":"yes"}').appLock, false);
  const on = mergeSettings(DEFAULT_SETTINGS, { appLock: true });
  assert.equal(parseSettings(serializeSettings(on)).appLock, true);
});

test('locks after a minute away, not after a quick look elsewhere', () => {
  const left = { at: 1_000, picking: false };
  assert.equal(shouldLock(left, 1_000 + LOCK_AFTER_MS - 1), false);
  assert.equal(shouldLock(left, 1_000 + LOCK_AFTER_MS), true);
  assert.equal(shouldLock(null, 9e12), false); // never left
  assert.equal(shouldLock(left, 500), true); // clock moved back
});

test('coming back from the camera or a file picker does not lock, within reason', () => {
  const left = { at: 0, picking: true };
  assert.equal(shouldLock(left, 5 * 60_000), false);
  assert.equal(shouldLock(left, PICKING_MS), true);
});

test('picking is over when the picker closes, also when it fails', async () => {
  let during = false;
  assert.equal(await whilePicking(async () => { during = isPicking(); return 7; }), 7);
  assert.equal(during, true);
  assert.equal(isPicking(), false);
  await assert.rejects(whilePicking(async () => { throw new Error('no camera'); }));
  assert.equal(isPicking(), false);
});
