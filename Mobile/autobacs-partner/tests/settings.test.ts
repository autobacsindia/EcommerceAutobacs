/// <reference types="node" />
// Run: npm test. App settings: defaults, saving and loading (src/settings/settings.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALERT_KINDS, alertAllowed, clampVolume, DEFAULT_SETTINGS, loadSettings, mergeSettings, mutedKinds, parseSettings,
  isLookSafeRoute, nextPhoneScheme, resolveScheme, saveSettings, STORAGE_KEY, type SettingsStorage,
} from '../src/settings/settings.ts';

function memoryStorage(seed: Record<string, string> = {}): SettingsStorage & { data: Record<string, string> } {
  const data = { ...seed };
  return { data, get: (k) => data[k] ?? null, set: (k, v) => { data[k] = v; } };
}

test('a fresh install gets the defaults: light (matches the website), sounds and all alerts on', () => {
  const s = loadSettings(memoryStorage());
  assert.deepEqual(s, DEFAULT_SETTINGS);
  assert.equal(s.appearance, 'light');
  assert.equal(s.textSize, 'normal');
  assert.ok(ALERT_KINDS.every((k) => s.alerts[k]));
});

test('saved settings survive a restart (save → load on a new start)', () => {
  const store = memoryStorage();
  const changed = mergeSettings(DEFAULT_SETTINGS, { appearance: 'dark', textSize: 'large', volume: 30, vibration: false, alerts: { stock: false } });
  assert.equal(saveSettings(store, changed), true);
  assert.ok(store.data[STORAGE_KEY]);
  assert.deepEqual(loadSettings(store), changed);
  assert.equal(loadSettings(store).alerts.enquiry, true, 'a partial alerts change keeps the others');
});

test('corrupt or foreign saved data falls back per field, never throws', () => {
  for (const raw of ['{not json', '[]', 'null', '42', '"dark"', '']) assert.deepEqual(parseSettings(raw), DEFAULT_SETTINGS);
  const s = parseSettings(JSON.stringify({ appearance: 'purple', textSize: 'large', volume: 'loud', sound: 'yes', alerts: { stock: false, orders: false, payment: 1 } }));
  assert.equal(s.appearance, 'light');
  assert.equal(s.textSize, 'large', 'the valid field is kept');
  assert.equal(s.volume, DEFAULT_SETTINGS.volume);
  assert.equal(s.sound, true);
  assert.equal(s.alerts.stock, false);
  assert.equal(s.alerts.payment, true);
  assert.equal('orders' in s.alerts, false, 'unknown kinds are dropped');
});

test('a phone that refuses to save or read does not crash the app', () => {
  const broken: SettingsStorage = { get: () => { throw new Error('keystore'); }, set: () => { throw new Error('keystore'); } };
  assert.deepEqual(loadSettings(broken), DEFAULT_SETTINGS);
  assert.equal(saveSettings(broken, DEFAULT_SETTINGS), false);
});

test('volume is 0–100 in steps of 10', () => {
  assert.equal(clampVolume(-5), 0);
  assert.equal(clampVolume(140), 100);
  assert.equal(clampVolume(44), 40);
  assert.equal(clampVolume(45), 50);
  assert.equal(clampVolume(Number.NaN), DEFAULT_SETTINGS.volume);
});

test('"Same as phone" follows the phone; Light/Dark ignore it', () => {
  assert.equal(resolveScheme('system', 'dark'), 'dark');
  assert.equal(resolveScheme('system', 'light'), 'light');
  assert.equal(resolveScheme('system', null), 'light');
  assert.equal(resolveScheme('light', 'dark'), 'light');
  assert.equal(resolveScheme('dark', 'light'), 'dark');
});

test('muted kinds go to the server; alerts respect the master switch and each kind', () => {
  const s = mergeSettings(DEFAULT_SETTINGS, { alerts: { stock: false, account: false } });
  assert.deepEqual(mutedKinds(s), ['stock', 'account']);
  assert.deepEqual(mutedKinds(DEFAULT_SETTINGS), []);
  assert.equal(alertAllowed(s, 'stock'), false);
  assert.equal(alertAllowed(s, 'enquiry'), true);
  assert.equal(alertAllowed(s, 'many'), true, 'a summary of several updates still alerts');
  assert.equal(alertAllowed(mergeSettings(s, { notifications: false }), 'enquiry'), false);
});

// Regression (bug 7): the phone's automatic dark mode re-mounted a form and lost typing.
test('phone-made look changes wait while a form is open', () => {
  for (const p of ['/home', '/products', '/settings', '/updates/', '/']) assert.equal(isLookSafeRoute(p), true, p);
  for (const p of ['/listing/new', '/listing/abc/edit', '/listing/abc', '/enquiry/abc', '/expenses/edit', '/stock-session', '/sign-up', '/onboarding']) {
    assert.equal(isLookSafeRoute(p), false, p);
  }
  assert.equal(nextPhoneScheme('light', 'dark', true), 'light', 'held on a form');
  assert.equal(nextPhoneScheme('light', 'dark', false), 'dark', 'applies once off the form');
});
