/// <reference types="node" />
/**
 * Offline signal + request timeout (ported from the customer app). Run: npm test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isOnline, reportNetworkFailure, reportNetworkSuccess, subscribe, __resetConnectivity } from '../src/net/connectivity.ts';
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
