/**
 * 29 Dec 2026: apps said "You're offline" while the server was up, and one RV Team
 * phone asked for its status 6 times a second. A clock-in that could not be built on
 * the phone counted as "no signal"; the next answer counted as "back online", which
 * sent the clock-in again, and so on without end.
 */
import { createHttp, type TokenStore } from '../src/api/http';
import { __resetConnectivity, isOnline, onBackOnline, reportNetworkFailure, reportNetworkSuccess, retryOnce, subscribe } from '../src/net/connectivity';

const tokens: TokenStore = { load: async () => ({ accessToken: 't', refreshToken: 'r', signedIn: true }), save: async () => undefined };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `up` = the server answers; a request to /broken can never be built. */
function phone(up: () => boolean) {
  const calls: string[] = [];
  const http = createHttp({
    baseUrl: '',
    tokens,
    secondLookMs: 1,
    onReachability: (ok) => (ok ? reportNetworkSuccess() : reportNetworkFailure()),
    fetch: (async (url: string) => {
      calls.push(url);
      if (url === '/broken') throw new Error('The file to send is no longer on this phone.');
      if (!up()) throw new TypeError('Network request failed');
      return { ok: true, status: 200, text: async () => '{}' } as Response;
    }) as unknown as typeof fetch,
  });
  return { http, calls };
}

beforeEach(() => __resetConnectivity());

test('a request that always fails on the phone: no banner, no endless status calls', async () => {
  const { http, calls } = phone(() => true);
  const banner: boolean[] = [];
  subscribe(() => banner.push(!isOnline()));
  // What the app does when it thinks the signal is back: send the clock-in, ask for the status.
  const catchUp = () => {
    void http.post('/broken').catch(() => undefined);
    void http.get('/status').catch(() => undefined);
  };
  const off = onBackOnline(catchUp);
  catchUp();
  await wait(150);
  off();
  expect(banner).toEqual([]);
  expect(calls.filter((c) => c === '/status')).toHaveLength(1);
  await expect(http.post('/broken')).rejects.toMatchObject({ status: 0, code: 'NOT_SENT', transient: true });
});

test('really no signal: the banner shows, and clears with the first answer', async () => {
  let up = false;
  const { http } = phone(() => up);
  await expect(http.get('/status')).rejects.toMatchObject({ code: 'OFFLINE' });
  expect(isOnline()).toBe(false);
  up = true;
  expect(await http.ping()).toBe(true);
  expect(isOnline()).toBe(true);
});

test('the phone wakes up and its network needs a moment: no banner', async () => {
  let n = 0;
  const { http } = phone(() => ++n > 2); // the request and the first check fail, the second check lands
  await expect(http.get('/status')).rejects.toMatchObject({ code: 'NOT_SENT' });
  expect(isOnline()).toBe(true);
});

test('requests that fail together share one check', async () => {
  const { http, calls } = phone(() => true);
  await Promise.allSettled(Array.from({ length: 8 }, () => http.post('/broken')));
  expect(calls.filter((c) => c === '/csrf-token')).toHaveLength(1);
});

test('a signal that comes and goes: at most one catch-up per gap, and the last return is not missed', async () => {
  const run = jest.fn();
  const off = onBackOnline(run, 60);
  for (let i = 0; i < 20; i += 1) {
    reportNetworkFailure();
    reportNetworkSuccess();
  }
  expect(run).toHaveBeenCalledTimes(1);
  await wait(90);
  expect(run).toHaveBeenCalledTimes(2);
  off();
});

test('a busy server (429) is not asked again at once', () => {
  expect(retryOnce(0, { status: 429 })).toBe(false);
  expect(retryOnce(0, { status: 503 })).toBe(true);
  expect(retryOnce(1, { status: 503 })).toBe(false);
});
