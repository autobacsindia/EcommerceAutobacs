import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SLOT_RUNS, istCron, triggerConfig, onceKey, dispatchSlotRun,
} from '../services/releaseSlots/trigger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ON = { enabled: true, token: 't', repo: 'o/r', workflow: 'release-slots.yml', ref: 'main' };
const run = SLOT_RUNS.find((r) => r.ist === '8:04');
const NOW = new Date('2026-12-16T02:34:00Z'); // 8:04 AM IST

function fakeRedis() {
  const store = new Map();
  return {
    store,
    async set(k, v, ...args) { if (args.includes('NX') && store.has(k)) return null; store.set(k, v); return 'OK'; },
    async del(k) { store.delete(k); return 1; },
  };
}
const ok204 = () => jest.fn(async () => ({ status: 204, text: async () => '' }));

describe('release-slot trigger', () => {
  test('SLOT_RUNS match the crons in release-slots.yml (IST → UTC)', () => {
    const yml = readFileSync(path.join(here, '../../../.github/workflows/release-slots.yml'), 'utf8');
    const crons = [...yml.matchAll(/- cron: "([^"]+)"/g)].map((m) => m[1]).sort();
    const toUtc = (ist) => { const [h, m] = ist.split(':').map(Number); const t = (h * 60 + m - 330 + 1440) % 1440; return `${t % 60} ${Math.floor(t / 60)} * * *`; };
    expect(SLOT_RUNS.map((r) => toUtc(r.ist)).sort()).toEqual(crons);
    expect(SLOT_RUNS).toHaveLength(16);
  });

  test('istCron', () => {
    expect(istCron('8:04')).toBe('4 8 * * *');
    expect(istCron('22:27')).toBe('27 22 * * *');
  });

  test('disabled with no token, when switched off, and under tests', () => {
    expect(triggerConfig({ NODE_ENV: 'production' }).enabled).toBe(false);
    expect(triggerConfig({ NODE_ENV: 'production', RELEASE_TRIGGER_TOKEN: '  ' }).enabled).toBe(false);
    expect(triggerConfig({ NODE_ENV: 'production', RELEASE_TRIGGER_TOKEN: 'x', RELEASE_TRIGGER_ENABLED: 'false' }).enabled).toBe(false);
    expect(triggerConfig({ NODE_ENV: 'test', RELEASE_TRIGGER_TOKEN: 'x' }).enabled).toBe(false);
    const on = triggerConfig({ NODE_ENV: 'production', RELEASE_TRIGGER_TOKEN: 'x' });
    expect(on).toMatchObject({ enabled: true, repo: 'autobacsindia/EcommerceAutobacs', workflow: 'release-slots.yml', ref: 'main' });
  });

  test('disabled config never calls GitHub', async () => {
    const f = ok204();
    expect(await dispatchSlotRun(run, { config: { ...ON, enabled: false }, fetch: f })).toEqual({ ok: false, skipped: 'disabled' });
    expect(f).not.toHaveBeenCalled();
  });

  test('204 → ok, with the right request; a second call for the same slot is skipped', async () => {
    const f = ok204();
    const redis = fakeRedis();
    expect(await dispatchSlotRun(run, { config: ON, fetch: f, redis, now: NOW })).toEqual({ ok: true, status: 204 });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/o/r/actions/workflows/release-slots.yml/dispatches');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('Bearer t');
    expect(JSON.parse(init.body)).toEqual({ ref: 'main', inputs: { mode: 'release', dry_run: false } });
    expect(await dispatchSlotRun(run, { config: ON, fetch: f, redis, now: NOW })).toEqual({ ok: true, skipped: 'already-dispatched' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(redis.store.has(onceKey(run, NOW))).toBe(true); // kept on success
  });

  test('a non-204 releases the claim so a retry can dispatch', async () => {
    const redis = fakeRedis();
    const bad = jest.fn(async () => ({ status: 403, text: async () => 'Resource not accessible' }));
    const r = await dispatchSlotRun(run, { config: ON, fetch: bad, redis, now: NOW });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(redis.store.size).toBe(0);
    const f = ok204();
    expect((await dispatchSlotRun(run, { config: ON, fetch: f, redis, now: NOW })).ok).toBe(true);
  });

  test('a network error never throws and releases the claim', async () => {
    const redis = fakeRedis();
    const boom = jest.fn(async () => { throw new Error('ECONNRESET'); });
    expect(await dispatchSlotRun(run, { config: ON, fetch: boom, redis, now: NOW })).toEqual({ ok: false, error: 'ECONNRESET' });
    expect(redis.store.size).toBe(0);
  });

  test('no Redis → still dispatches', async () => {
    const f = ok204();
    expect((await dispatchSlotRun(run, { config: ON, fetch: f, redis: null })).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });

  test('onceKey uses the IST date, mode and time', () => {
    expect(onceKey(run, NOW)).toBe('release-trigger:2026-12-16:8:04:release');
    // 22:27 IST on 16 Dec is 16:57Z the same day
    const late = SLOT_RUNS.find((r) => r.ist === '22:27');
    expect(onceKey(late, new Date('2026-12-16T16:57:00Z'))).toBe('release-trigger:2026-12-16:22:27:release');
  });
});
