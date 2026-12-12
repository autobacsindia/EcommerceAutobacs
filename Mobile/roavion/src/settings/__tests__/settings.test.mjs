/**
 * Settings — saving, loading, surviving a restart, and the rules around them.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsStore, memoryStorage } from '../core.ts';
import {
  DEFAULT_SETTINGS, SETTINGS_KEY, clampVolume, effectiveVolume, needsRestart, parseSettings,
  resolveScheme, shouldAutoplay,
} from '../rules.ts';

test('a fresh phone gets the defaults: light, like the website', () => {
  const s = createSettingsStore(memoryStorage()).get();
  assert.deepEqual(s, DEFAULT_SETTINGS);
  assert.equal(s.appearance, 'light');
});

test('a change is saved and survives a restart (a new store on the same storage)', () => {
  const storage = memoryStorage();
  const first = createSettingsStore(storage);
  first.update({ appearance: 'dark', volume: 0.3, vibration: false, reelsSound: 'muted', textSize: 'large', reelsWifiOnly: true });
  const reopened = createSettingsStore(storage).get();
  assert.equal(reopened.appearance, 'dark');
  assert.equal(reopened.volume, 0.3);
  assert.equal(reopened.vibration, false);
  assert.equal(reopened.reelsSound, 'muted');
  assert.equal(reopened.textSize, 'large');
  assert.equal(reopened.reelsWifiOnly, true);
});

test('listeners hear a change; an unchanged value neither saves nor notifies', () => {
  const storage = memoryStorage();
  const store = createSettingsStore(storage);
  let calls = 0;
  const off = store.subscribe(() => calls++);
  store.update({ sounds: false });
  assert.equal(calls, 1);
  const saved = storage.data[SETTINGS_KEY];
  store.update({ sounds: false });
  assert.equal(calls, 1);
  assert.equal(storage.data[SETTINGS_KEY], saved);
  off();
  store.update({ sounds: true });
  assert.equal(calls, 1);
});

test('corrupt or partial storage falls back field by field, never throws', () => {
  assert.deepEqual(parseSettings('{not json'), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
  const s = parseSettings(JSON.stringify({ appearance: 'purple', vibration: false, volume: '9', future: 1 }));
  assert.equal(s.appearance, 'light');
  assert.equal(s.vibration, false);
  assert.equal(s.volume, DEFAULT_SETTINGS.volume);
  assert.equal('future' in s, false);
});

test('a storage that throws on read starts with defaults', () => {
  const store = createSettingsStore({ get: () => { throw new Error('keystore locked'); }, set: () => {} });
  assert.deepEqual(store.get(), DEFAULT_SETTINGS);
});

test('a failed save keeps the choice for this run and says so', () => {
  const store = createSettingsStore({ get: () => null, set: () => { throw new Error('disk full'); } });
  store.update({ appearance: 'dark' });
  assert.equal(store.get().appearance, 'dark');
  assert.equal(store.lastSaveFailed(), true);
});

test('update ignores bad values from callers', () => {
  const store = createSettingsStore(memoryStorage());
  store.update({ volume: 7, appearance: 'neon' });
  assert.equal(store.get().volume, 1);
  assert.equal(store.get().appearance, 'light');
});

test('volume clamps to 0–1 in 0.1 steps; sounds off means silent', () => {
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume(0.46), 0.5);
  assert.equal(clampVolume(Number.NaN), DEFAULT_SETTINGS.volume);
  assert.equal(effectiveVolume({ sounds: false, volume: 0.9 }), 0);
  assert.equal(effectiveVolume({ sounds: true, volume: 0.4 }), 0.4);
});

test('theme switch: light / dark are fixed; "same as phone" follows the phone, unknown → light', () => {
  assert.equal(resolveScheme('light', 'dark'), 'light');
  assert.equal(resolveScheme('dark', 'light'), 'dark');
  assert.equal(resolveScheme('system', 'dark'), 'dark');
  assert.equal(resolveScheme('system', 'light'), 'light');
  assert.equal(resolveScheme('system', null), 'light');
});

test('a colour or text-size change needs a reopen; other settings do not', () => {
  const started = { scheme: 'light', textSize: 'normal' };
  const base = { ...DEFAULT_SETTINGS };
  assert.equal(needsRestart(started, base, 'light'), false);
  assert.equal(needsRestart(started, { ...base, vibration: false, volume: 0.1 }, 'light'), false);
  assert.equal(needsRestart(started, { ...base, appearance: 'dark' }, 'light'), true);
  assert.equal(needsRestart(started, { ...base, appearance: 'system' }, 'dark'), true);
  assert.equal(needsRestart(started, { ...base, appearance: 'system' }, 'light'), false);
  assert.equal(needsRestart(started, { ...base, textSize: 'large' }, 'light'), true);
});

test('reels autoplay: everywhere by default; Wi-Fi only plays on Wi-Fi/wired, unknown = data', () => {
  assert.equal(shouldAutoplay(false, 'CELLULAR'), true);
  assert.equal(shouldAutoplay(true, 'WIFI'), true);
  assert.equal(shouldAutoplay(true, 'ETHERNET'), true);
  assert.equal(shouldAutoplay(true, 'CELLULAR'), false);
  assert.equal(shouldAutoplay(true, null), false);
  assert.equal(shouldAutoplay(true, 'UNKNOWN'), false);
});
