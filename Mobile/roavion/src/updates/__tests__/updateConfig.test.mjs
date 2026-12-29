/**
 * Without all of these a phone installs fine but never receives a fix over the
 * air, and nobody is told: that was the case up to 1.2.2.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../../../${name}`, import.meta.url), 'utf8'));

test('the app can receive over-the-air updates', () => {
  const { expo } = read('app.json');
  assert.equal(expo.updates.url, `https://u.expo.dev/${expo.extra.eas.projectId}`);
  assert.equal(expo.updates.checkAutomatically, 'ON_LOAD');
  assert.equal(expo.updates.fallbackToCacheTimeout, 0, 'opening the app never waits for a download');
  assert.deepEqual(expo.runtimeVersion, { policy: 'appVersion' });
  assert.ok(expo.plugins.includes('expo-updates'));
  assert.ok(read('package.json').dependencies['expo-updates']);
});

test('test updates cannot reach customers: each build profile has its own channel', () => {
  const { build } = read('eas.json');
  assert.equal(build.preview.channel, 'preview');
  assert.equal(build['ota-test'].extends, 'preview');
  assert.equal(new Set(Object.values(build).map((p) => p.channel)).size, Object.keys(build).length);
});
