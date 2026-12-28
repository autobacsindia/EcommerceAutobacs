/// <reference types="node" />
// Run: npm test. Which Firebase file the build picks up (app.config.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { withPush } = require('../app.config.js');
const base = { name: 'RV Partner', android: { package: 'in.autobacs.partner' }, extra: {} };
const only = (...paths: string[]) => (p: string) => paths.includes(p);

test('reads GOOGLE_SERVICES_JSON, the name the APK workflow sets', () => {
  const out = withPush(base, { GOOGLE_SERVICES_JSON: '/tmp/gs.json' }, only('/tmp/gs.json'));
  assert.equal(out.android.googleServicesFile, '/tmp/gs.json');
  assert.equal(out.android.package, 'in.autobacs.partner');
});

test('still reads the older GOOGLE_SERVICES_FILE name', () => {
  const out = withPush(base, { GOOGLE_SERVICES_FILE: '/tmp/old.json' }, only('/tmp/old.json'));
  assert.equal(out.android.googleServicesFile, '/tmp/old.json');
});

test('a variable pointing at a missing file is ignored', () => {
  const out = withPush(base, { GOOGLE_SERVICES_JSON: '/nope.json' }, () => false);
  assert.equal(out.android.googleServicesFile, undefined);
});

test('no Firebase file: the app still builds, with no push set-up', () => {
  const out = withPush(base, {}, () => false);
  assert.equal(out.android.googleServicesFile, undefined);
  assert.equal(out.extra.eas, undefined);
});

test('EAS project id comes through for push tokens', () => {
  const out = withPush(base, { EAS_PROJECT_ID: 'abc' }, () => false);
  assert.equal(out.extra.eas.projectId, 'abc');
});

// Without all three, a phone installs fine but never receives a fix over the air,
// and nobody is told: that was the case up to 1.3.1.
test('the app can receive over-the-air updates', () => {
  const { expo } = require('../app.json');
  const { withPush: push } = require('../app.config.js');
  const out = push(expo, {}, () => false);
  assert.equal(out.updates.url, `https://u.expo.dev/${out.extra.eas.projectId}`);
  assert.deepEqual(out.runtimeVersion, { policy: 'appVersion' });
  assert.ok(require('../package.json').dependencies['expo-updates']);
});
