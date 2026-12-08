/** Staying signed in: reading the token pair, when to refresh, one refresh at a time. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTokenPair, shouldRefresh, refreshOutcome, singleFlight } from '../session.ts';

test('reads the pair from a login answer', () => {
  assert.deepEqual(readTokenPair({ accessToken: 'a', refreshToken: 'r' }), { accessToken: 'a', refreshToken: 'r' });
  assert.deepEqual(readTokenPair({ token: 'a' }), { accessToken: 'a', refreshToken: null });
});

test('no access token means no session, never a half one', () => {
  for (const body of [{}, null, undefined, 'x', { refreshToken: 'r' }, { accessToken: '' }, { accessToken: 5 }]) {
    assert.equal(readTokenPair(body), null);
  }
});

test('a 401 on a normal call is refreshed once', () => {
  const base = { status: 401, path: '/orders', hasRefreshToken: true, replayed: false };
  assert.equal(shouldRefresh(base), true);
  assert.equal(shouldRefresh({ ...base, path: '/auth/me' }), true);
  assert.equal(shouldRefresh({ ...base, path: '/orders?limit=5' }), true);
  assert.equal(shouldRefresh({ ...base, replayed: true }), false);
  assert.equal(shouldRefresh({ ...base, hasRefreshToken: false }), false);
  for (const status of [200, 400, 403, 404, 500, 0]) assert.equal(shouldRefresh({ ...base, status }), false, String(status));
});

test('the sign-in calls themselves are never refreshed-and-replayed', () => {
  for (const path of ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/google/app/exchange', '/csrf-token']) {
    assert.equal(shouldRefresh({ status: 401, path, hasRefreshToken: true, replayed: false }), false, path);
  }
});

test('only a clear "no" from the server ends the session; a bad connection never does', () => {
  const pair = { accessToken: 'a', refreshToken: 'r' };
  assert.equal(refreshOutcome(200, pair), 'renewed');
  assert.equal(refreshOutcome(200, null), 'later');
  assert.equal(refreshOutcome(401, null), 'ended');
  assert.equal(refreshOutcome(403, null), 'ended');
  for (const status of [0, 429, 500, 502, 503]) assert.equal(refreshOutcome(status, null), 'later', String(status));
});

test('parallel callers share one refresh; the next round starts a new one', async () => {
  let runs = 0;
  let release;
  const refresh = singleFlight(() => {
    runs += 1;
    return new Promise((resolve) => { release = () => resolve(runs); });
  });
  const a = refresh();
  const b = refresh();
  assert.equal(a, b);
  release();
  assert.deepEqual(await Promise.all([a, b]), [1, 1]);
  const c = refresh();
  release();
  assert.equal(await c, 2);
});

test('a failed refresh does not block the next try', async () => {
  let n = 0;
  const refresh = singleFlight(async () => {
    n += 1;
    if (n === 1) throw new Error('offline');
    return 'ok';
  });
  await assert.rejects(refresh());
  assert.equal(await refresh(), 'ok');
});
