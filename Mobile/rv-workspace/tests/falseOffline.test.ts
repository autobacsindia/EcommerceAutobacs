/** One failed request must not show "You're offline" while the server is up (29 Dec 2026). */
import { createHttp, type TokenStore } from '../src/api/http';
import { __resetConnectivity, isOnline, reportNetworkFailure, reportNetworkSuccess, retryOnce, subscribe } from '../src/net/connectivity';

const tokens: TokenStore = { load: async () => ({ accessToken: 't', refreshToken: 'r', signedIn: true }), save: async () => undefined };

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

test('a request that always fails on the phone: said plainly, no banner', async () => {
  const { http } = phone(() => true);
  const banner: boolean[] = [];
  subscribe(() => banner.push(!isOnline()));
  await expect(http.post('/broken')).rejects.toMatchObject({ status: 0, code: 'NOT_SENT', transient: true });
  expect(banner).toEqual([]);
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

test('a busy server (429) is not asked again at once', () => {
  expect(retryOnce(0, { status: 429 })).toBe(false);
  expect(retryOnce(0, { status: 503 })).toBe(true);
  expect(retryOnce(1, { status: 503 })).toBe(false);
});
