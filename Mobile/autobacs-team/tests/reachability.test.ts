/**
 * Offline banner signal and request timeouts (src/api/http.ts):
 * - could not connect → OFFLINE, and the app is told the server is unreachable;
 * - the server took too long → TIMEOUT (still transient, so queued punches
 *   retry), but the app is NOT told it is offline — a slow server is not "no internet";
 * - any answer, even an error status, means reachable again.
 */
import { ApiError, createHttp, type TokenStore } from '../src/api/http';
import { isRetryable } from '../src/punch/queue';

const tokens: TokenStore = {
  load: async () => ({ accessToken: 't', refreshToken: 'r', signedIn: true }),
  save: async () => undefined,
};

function make(fetchImpl: (signal: AbortSignal) => Promise<Response>) {
  const seen: boolean[] = [];
  const http = createHttp({
    baseUrl: 'https://api.test',
    tokens,
    timeoutMs: 30,
    fetch: ((_url: string, init: RequestInit) => fetchImpl(init.signal as AbortSignal)) as unknown as typeof fetch,
    onReachability: (ok) => seen.push(ok),
  });
  return { http, seen };
}

const reply = (status: number, body: unknown = {}) =>
  ({ ok: status < 300, status, text: async () => JSON.stringify(body) }) as Response;

/** A fetch that never answers until aborted (a hung server). */
const hang = (signal: AbortSignal) =>
  new Promise<Response>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));

describe('reachability + timeouts', () => {
  test('no connection → OFFLINE, reported unreachable', async () => {
    const { http, seen } = make(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(http.get('/hr/me')).rejects.toMatchObject({ status: 0, code: 'OFFLINE' });
    expect(seen).toEqual([false]);
  });

  test('server too slow → TIMEOUT, transient and retryable, but NOT reported offline', async () => {
    const { http, seen } = make(hang);
    const err = (await http.get('/hr/me').catch((e: unknown) => e)) as ApiError;
    expect(err).toMatchObject({ status: 0, code: 'TIMEOUT' });
    expect(err.transient).toBe(true);
    expect(isRetryable(err)).toBe(true); // a queued punch is kept and retried with the same id
    expect(err.message).toMatch(/took too long/);
    expect(seen).toEqual([]);
  });

  test('any answer — even a 500 — means reachable', async () => {
    const { http, seen } = make(async () => reply(500, { message: 'boom' }));
    await expect(http.get('/hr/me')).rejects.toMatchObject({ status: 500 });
    expect(seen).toEqual([true]);
  });

  test('ping: true when the server answers, false when it cannot be reached', async () => {
    expect(await make(async () => reply(200, { csrfToken: 'x' })).http.ping()).toBe(true);
    expect(
      await make(async () => {
        throw new TypeError('Network request failed');
      }).http.ping(),
    ).toBe(false);
  });
});
