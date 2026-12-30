/// <reference types="node" />
/**
 * Offline signal + request timeout (ported from the customer app). Run: npm test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isOnline, reportNetworkFailure, reportNetworkSuccess, retryOnce, serverStillAnswers, subscribe, __resetConnectivity } from '../src/net/connectivity.ts';
import { fetchWithTimeout, TimeoutError } from '../src/net/timeout.ts';

beforeEach(() => __resetConnectivity());

test('starts online; a failure flips offline; any answer flips back', () => {
  assert.equal(isOnline(), true);
  reportNetworkFailure();
  assert.equal(isOnline(), false);
  reportNetworkSuccess();
  assert.equal(isOnline(), true);
});

test('listeners fire only on a real change, and can unsubscribe', () => {
  let calls = 0;
  const off = subscribe(() => calls++);
  reportNetworkSuccess(); // already online → no event
  reportNetworkFailure();
  reportNetworkFailure(); // already offline → no event
  reportNetworkSuccess();
  assert.equal(calls, 2);
  off();
  reportNetworkFailure();
  assert.equal(calls, 2);
});

/** A fake fetch that never answers until aborted. */
const hanging = ((_url: string, init: RequestInit) =>
  new Promise<Response>((_, reject) => {
    const fail = () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      reject(e);
    };
    // Like real fetch: an already-aborted signal rejects straight away.
    const signal = init.signal as AbortSignal;
    if (signal.aborted) return fail();
    signal.addEventListener('abort', fail);
  })) as unknown as typeof fetch;

test('a slow request rejects with TimeoutError (not a silent AbortError)', async () => {
  await assert.rejects(fetchWithTimeout('x', {}, 20, hanging), (e: unknown) => e instanceof TimeoutError);
});

test('a caller abort stays an AbortError, so unmounted screens stay silent', async () => {
  const c = new AbortController();
  const p = fetchWithTimeout('x', { signal: c.signal }, 5_000, hanging);
  c.abort();
  await assert.rejects(p, (e: Error) => e.name === 'AbortError');
});

test('an already-aborted signal aborts immediately', async () => {
  const c = new AbortController();
  c.abort();
  await assert.rejects(fetchWithTimeout('x', { signal: c.signal }, 5_000, hanging), (e: Error) => e.name === 'AbortError');
});

test('a fast response passes straight through', async () => {
  const res = await fetchWithTimeout('x', {}, 1_000, (async () => ({ ok: true, status: 200 })) as unknown as typeof fetch);
  assert.equal(res.status, 200);
});

// 29 Dec 2026: one failed request showed "You're offline" while the server was up.
test('one failed request is checked with the server first, and requests failing together share the check', async () => {
  let asked = 0;
  const up = async () => { asked += 1; return true; };
  assert.deepEqual(await Promise.all([serverStillAnswers(up, 1), serverStillAnswers(up, 1), serverStillAnswers(up, 1)]), [true, true, true]);
  assert.equal(asked, 1);
});

test('no signal: asked twice, then really offline; while offline it is not asked again', async () => {
  let asked = 0;
  const down = async () => { asked += 1; throw new Error('Network request failed'); };
  assert.equal(await serverStillAnswers(down, 1), false);
  assert.equal(asked, 2);
  reportNetworkFailure();
  assert.equal(await serverStillAnswers(down, 1), false);
  assert.equal(asked, 2);
});

test('a phone just woken up: the second look finds the server', async () => {
  let asked = 0;
  assert.equal(await serverStillAnswers(async () => ++asked > 1, 1), true);
});

test('a busy server (429) is not asked again at once', () => {
  assert.equal(retryOnce(0, { status: 429 }), false);
  assert.equal(retryOnce(0, { status: 0 }), true);
  assert.equal(retryOnce(1, { status: 0 }), false);
});
