import { ApiError, createHttp, errorMessage, OFFLINE_MESSAGE, tokenExpiry, tokenOwner, type TokenPair, type TokenStore } from '../src/api/http';

/** The ApiError a call rejected with (fails the test if it resolved). */
const failure = (p: Promise<unknown>): Promise<ApiError> =>
  p.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (e: ApiError) => e,
  );

type Reply = { status: number; body?: unknown; raw?: string } | 'network';

function harness(replies: Record<string, Reply[]>, start: Partial<TokenPair> = {}, now?: () => number) {
  let saved: TokenPair = { accessToken: null, refreshToken: null, signedIn: false, ...start };
  const tokens: TokenStore = { load: async () => saved, save: async (p) => void (saved = p) };
  const calls: { path: string; method: string; headers: Record<string, string>; credentials?: string; body?: string }[] = [];
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://api.test/api/v1', '');
    calls.push({
      path,
      method: (init.method as string) ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      credentials: init.credentials as string | undefined,
      body: init.body as string | undefined,
    });
    const queue = replies[path] ?? [];
    const r = queue.length > 1 ? queue.shift()! : queue[0];
    if (!r) throw new Error(`unexpected call ${path}`);
    if (r === 'network') throw new TypeError('Network request failed');
    const text = r.raw ?? (r.body === undefined ? '' : JSON.stringify(r.body));
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => text, json: async () => JSON.parse(text) } as Response;
  }) as unknown as typeof fetch;
  const signedOut = jest.fn();
  const http = createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens, onSignedOut: signedOut, now });
  return { http, calls, signedOut, saved: () => saved };
}

describe('API client', () => {
  test('401 → refresh fails → signed out: handler fires, tokens cleared, SIGNED_OUT thrown (never a success)', async () => {
    const h = harness(
      { '/hr/me': [{ status: 401, body: { success: false, message: 'Token expired' } }], '/auth/refresh': [{ status: 401, body: {} }] },
      { accessToken: 'old', refreshToken: 'r1', signedIn: true },
    );
    const err = await failure(h.http.get('/hr/me'));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(401);
    expect(err.code).toBe('SIGNED_OUT');
    expect(h.signedOut).toHaveBeenCalledTimes(1);
    expect(h.saved()).toEqual({ accessToken: null, refreshToken: null, signedIn: false });
    expect(await h.http.isSignedIn()).toBe(false);
  });

  test.each([
    ['the network drops', 'network' as const, 0],
    ['the server is restarting (502)', { status: 502, body: {} }, 502],
    ['the office is rate limited (429)', { status: 429, body: { message: 'Too many requests' } }, 429],
    ['the office address is blocked (403)', { status: 403, body: { message: 'Forbidden' } }, 403],
  ])('401 → refresh cannot be made because %s → still signed in, tokens kept', async (_why, reply, status) => {
    const h = harness(
      { '/hr/me': [{ status: 401, body: {} }], '/auth/refresh': [reply] },
      { accessToken: 'old', refreshToken: 'r1', signedIn: true },
    );
    const err = await failure(h.http.get('/hr/me'));
    expect(err.status).toBe(status);
    expect(err.code).not.toBe('SIGNED_OUT');
    expect(err.transient || status === 403).toBe(true);
    expect(h.signedOut).not.toHaveBeenCalled();
    expect(h.saved()).toEqual({ accessToken: 'old', refreshToken: 'r1', signedIn: true });
    expect(await h.http.isSignedIn()).toBe(true);
  });

  test('401 → refresh succeeds → request replayed once with the new token', async () => {
    const h = harness(
      {
        '/hr/me': [{ status: 401, body: {} }, { status: 200, body: { employee: { id: 'e1' } } }],
        '/auth/refresh': [{ status: 200, body: { accessToken: 'new', refreshToken: 'r2' } }],
      },
      { accessToken: 'old', refreshToken: 'r1', signedIn: true },
    );
    const r = await h.http.get<{ employee: { id: string } }>('/hr/me');
    expect(r.employee.id).toBe('e1');
    expect(h.signedOut).not.toHaveBeenCalled();
    const me = h.calls.filter((c) => c.path === '/hr/me');
    expect(me.map((c) => c.headers.Authorization)).toEqual(['Bearer old', 'Bearer new']);
    expect(h.saved().refreshToken).toBe('r2');
  });

  test('a second 401 after a good refresh still signs out (no loop)', async () => {
    const h = harness(
      { '/hr/me': [{ status: 401, body: {} }], '/auth/refresh': [{ status: 200, body: {} }] },
      { signedIn: true },
    );
    const err = await failure(h.http.get('/hr/me'));
    expect(err.code).toBe('SIGNED_OUT');
    expect(h.calls.filter((c) => c.path === '/hr/me')).toHaveLength(2);
    expect(h.signedOut).toHaveBeenCalledTimes(1);
  });

  test('parallel 401s share one refresh', async () => {
    const h = harness(
      {
        '/a': [{ status: 401 }, { status: 200, body: { ok: 1 } }],
        '/b': [{ status: 401 }, { status: 200, body: { ok: 2 } }],
        '/auth/refresh': [{ status: 200, body: { accessToken: 'new' } }],
      },
      { accessToken: 'old', signedIn: true },
    );
    await Promise.all([h.http.get('/a'), h.http.get('/b')]);
    expect(h.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
  });

  test('a wrong password on login is a plain error, not a sign-out', async () => {
    const h = harness({ '/csrf-token': [{ status: 200, body: { csrfToken: 'x' } }], '/auth/login': [{ status: 401, body: { message: 'Invalid email or password' } }] });
    const err = await failure(h.http.request('/auth/login', { method: 'POST', body: {}, noAuthRetry: true }));
    expect(err.status).toBe(401);
    expect(err.message).toBe('Invalid email or password');
    expect(h.signedOut).not.toHaveBeenCalled();
  });

  test('network failure → status 0, offline, transient', async () => {
    const h = harness({ '/hr/me': ['network'] });
    const err = await failure(h.http.get('/hr/me'));
    expect(err.offline).toBe(true);
    expect(err.transient).toBe(true);
  });

  test('an undeployed endpoint ("Route not found") is NOT_AVAILABLE; a real 404 keeps its message', async () => {
    const h = harness({
      '/hr/me/payslips': [{ status: 404, body: { success: false, message: 'Route not found' } }],
      '/hr/me': [{ status: 404, body: { success: false, message: 'Your HR profile is not set up yet' } }],
      '/x': [{ status: 404, raw: '<html>404</html>' }],
    });
    expect((await failure(h.http.get('/hr/me/payslips'))).notAvailable).toBe(true);
    expect((await failure(h.http.get('/x'))).notAvailable).toBe(true);
    const real = await failure(h.http.get('/hr/me'));
    expect(real.notAvailable).toBe(false);
    expect(errorMessage(real)).toBe('Your HR profile is not set up yet');
  });

  test('a 422 refusal carries its reason code and extra fields', async () => {
    const h = harness({
      '/csrf-token': [{ status: 200, body: { csrfToken: 'x' } }],
      '/hr/me/punches': [{ status: 422, body: { success: false, code: 'outside_fence', message: 'You are 900 m away', distanceM: 900 } }],
    });
    const err = await failure(h.http.post('/hr/me/punches', {}));
    expect(err.code).toBe('outside_fence');
    expect(err.extra.distanceM).toBe(900);
    expect(err.transient).toBe(false);
  });

  test('writes send the CSRF token; a bare 403 refetches it and replays once', async () => {
    const h = harness({
      '/csrf-token': [{ status: 200, body: { csrfToken: 'one' } }, { status: 200, body: { csrfToken: 'two' } }],
      '/hr/me/leave': [{ status: 403, body: { message: 'CSRF' } }, { status: 201, body: { request: {} } }],
    });
    await h.http.post('/hr/me/leave', {});
    const writes = h.calls.filter((c) => c.path === '/hr/me/leave');
    expect(writes.map((c) => c.headers['X-XSRF-TOKEN'])).toEqual(['one', 'two']);
  });

  test('5xx and 429 get a plain sentence when the server sends none', async () => {
    const h = harness({ '/a': [{ status: 502, raw: 'Bad gateway' }], '/b': [{ status: 429 }] });
    expect((await failure(h.http.get('/a'))).message).toMatch(/server had a problem/);
    expect((await failure(h.http.get('/b'))).message).toMatch(/Too many tries/);
  });

  describe('Bearer mode (X-Client: rv-chats)', () => {
    test('every call says it is the app; with a token: no cookie jar, no CSRF fetch', async () => {
      const h = harness({ '/hr/me/leave': [{ status: 201, body: { request: {} } }], '/hr/me': [{ status: 200, body: {} }] }, { accessToken: 'a1', refreshToken: 'r1', signedIn: true });
      await h.http.get('/hr/me');
      await h.http.post('/hr/me/leave', {});
      expect(h.calls.map((c) => c.path)).toEqual(['/hr/me', '/hr/me/leave']); // no /csrf-token
      for (const c of h.calls) {
        expect(c.headers['X-Client']).toBe('rv-chats');
        expect(c.headers.Authorization).toBe('Bearer a1');
        expect(c.credentials).toBe('omit');
        expect(c.headers['X-XSRF-TOKEN']).toBeUndefined();
      }
    });

    test('refresh sends the stored refresh token in the body, without cookies', async () => {
      const h = harness(
        { '/hr/me': [{ status: 401 }, { status: 200, body: {} }], '/auth/refresh': [{ status: 200, body: { accessToken: 'a2', refreshToken: 'r2' } }] },
        { accessToken: 'a1', refreshToken: 'r1', signedIn: true },
      );
      await h.http.get('/hr/me');
      const r = h.calls.find((c) => c.path === '/auth/refresh')!;
      expect(JSON.parse(r.body!)).toEqual({ refreshToken: 'r1' });
      expect(r.credentials).toBe('omit');
      expect(r.headers['X-Client']).toBe('rv-chats');
      expect(h.saved()).toMatchObject({ accessToken: 'a2', refreshToken: 'r2' });
    });

    test('logout revokes the refresh token on the server and forgets it, even if the call fails', async () => {
      const ok = harness({ '/auth/logout': [{ status: 200, body: {} }] }, { accessToken: 'a1', refreshToken: 'r1', signedIn: true });
      await ok.http.logout();
      expect(JSON.parse(ok.calls[0].body!)).toEqual({ refreshToken: 'r1' });
      expect(ok.saved()).toEqual({ accessToken: null, refreshToken: null, signedIn: false });

      const offline = harness({ '/auth/logout': ['network'] }, { accessToken: 'a1', refreshToken: 'r1', signedIn: true });
      await expect(offline.http.logout()).rejects.toBeInstanceOf(ApiError);
      expect(offline.saved().accessToken).toBeNull();
    });

    test('authHeader for downloads carries the token and the client header', async () => {
      const h = harness({}, { accessToken: 'a1', signedIn: true });
      expect(await h.http.authHeader()).toEqual({ 'X-Client': 'rv-chats', Authorization: 'Bearer a1' });
    });

    test('without a token (older cookie-only server) it falls back to cookies + CSRF', async () => {
      const h = harness({ '/csrf-token': [{ status: 200, body: { csrfToken: 'c' } }], '/hr/me/leave': [{ status: 201, body: {} }] }, { signedIn: true });
      await h.http.post('/hr/me/leave', {});
      const w = h.calls.find((c) => c.path === '/hr/me/leave')!;
      expect(w.credentials).toBe('include');
      expect(w.headers['X-XSRF-TOKEN']).toBe('c');
    });
  });
});

describe('the header for photos, voice notes and the live feed', () => {
  /** A signed-token look-alike that runs out at `expSec` (seconds since 1970). */
  const jwt = (expSec: number) => `h.${globalThis.btoa(JSON.stringify({ exp: expSec })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`;
  const T0 = 1_800_000_000_000;

  test('tokenExpiry reads the time, and gives null for anything it cannot read', () => {
    expect(tokenExpiry(jwt(1_800_000_600))).toBe(1_800_000_600_000);
    expect(tokenExpiry('not-a-token')).toBeNull();
    expect(tokenExpiry('a.%%%.c')).toBeNull();
    expect(tokenExpiry(null)).toBeNull();
  });

  test('a token about to run out is renewed first, so the photo request carries a good one', async () => {
    const fresh = jwt(T0 / 1000 + 1800);
    const h = harness(
      { '/auth/refresh': [{ status: 200, body: { accessToken: fresh, refreshToken: 'r2' } }] },
      { accessToken: jwt(T0 / 1000 + 20), refreshToken: 'r1', signedIn: true },
      () => T0,
    );
    expect((await h.http.authHeader()).Authorization).toBe(`Bearer ${fresh}`);
    expect(h.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
  });

  test('a token with plenty of time left is used as it is (no extra request)', async () => {
    const good = jwt(T0 / 1000 + 900);
    const h = harness({}, { accessToken: good, refreshToken: 'r1', signedIn: true }, () => T0);
    expect((await h.http.authHeader()).Authorization).toBe(`Bearer ${good}`);
    expect(h.calls).toHaveLength(0);
  });

  test('a renewal that cannot be made is not asked again for every photo on the screen', async () => {
    const old = jwt(T0 / 1000 - 5);
    let t = T0;
    const h = harness({ '/auth/refresh': ['network'] }, { accessToken: old, refreshToken: 'r1', signedIn: true }, () => t);
    for (let i = 0; i < 12; i += 1) expect((await h.http.authHeader()).Authorization).toBe(`Bearer ${old}`);
    expect(h.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
    expect(h.signedOut).not.toHaveBeenCalled();
    t += 31_000;
    await h.http.authHeader();
    expect(h.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(2);
  });
});

// Bug: switching account while a token refresh was on its way let the OLD
// account's new tokens land on top of the new account (screens said B, calls
// went as A), and a 401 from the old account signed the new one out.
describe('switching account mid-refresh', () => {
  test("the old account's refresh does not overwrite the new account, and its 401 does not sign the new one out", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let saved: TokenPair = { accessToken: 'a1', refreshToken: 'r1', signedIn: true };
    const tokens: TokenStore = { load: async () => saved, save: async (p) => void (saved = p) };
    const seen: string[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://api.test/api/v1', '');
      const auth = ((init.headers ?? {}) as Record<string, string>).Authorization ?? '';
      seen.push(`${path} ${auth}`);
      const reply = (status: number, body: unknown) =>
        ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body }) as Response;
      if (path === '/auth/refresh') {
        await gate; // A's refresh is slow
        return reply(200, { accessToken: 'a2', refreshToken: 'r2' });
      }
      if (auth === 'Bearer a1') return reply(401, {});
      return reply(200, { who: auth });
    }) as unknown as typeof fetch;
    const signedOut = jest.fn();
    const http = createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens, onSignedOut: signedOut });

    const asA = http.get<{ who: string }>('/hr/me'); // 401 → refresh starts (slow)
    await new Promise((r) => setTimeout(r, 0));
    await http.setTokens({ accessToken: 'b1', refreshToken: 'rb1', signedIn: true }); // switch to B
    release();

    await expect(asA).resolves.toEqual({ who: 'Bearer b1' }); // retried as B
    expect(saved).toMatchObject({ accessToken: 'b1', refreshToken: 'rb1' }); // A's tokens never landed
    expect(signedOut).not.toHaveBeenCalled();
  });
});

describe('a message goes out only as the person who wrote it (onlyAs)', () => {
  const as = (id: string) => `h.${btoa(JSON.stringify({ id, exp: 4_000_000_000 }))}.s`;

  test('someone else is signed in: nothing is sent, and it is worth trying later', async () => {
    const h = harness({ '/send': [{ status: 200, body: {} }] }, { accessToken: as('ravi'), signedIn: true });
    const err = await failure(h.http.post('/send', { text: 'hi' }, 'anu'));
    expect(err).toMatchObject({ code: 'OTHER_ACCOUNT', transient: true });
    expect(h.calls).toHaveLength(0);
    await h.http.post('/send', { text: 'hi' }, 'ravi');
    expect(h.calls).toHaveLength(1);
  });

  test('switched while the token was being renewed: the replay is not sent as the new person', async () => {
    const h = harness({ '/send': [{ status: 401, body: {} }, { status: 200, body: {} }], '/auth/refresh': [{ status: 200, body: { accessToken: as('anu') } }] }, { accessToken: as('anu'), refreshToken: 'r', signedIn: true });
    const p = failure(h.http.post('/send', { text: 'hi' }, 'anu'));
    while (!h.calls.length) await Promise.resolve(); // the first try is on its way
    await h.http.setTokens({ accessToken: as('ravi'), refreshToken: 'r2', signedIn: true });
    expect((await p).code).toBe('OTHER_ACCOUNT');
    expect(h.calls.filter((c) => c.path === '/send' && c.headers.Authorization?.includes(as('ravi')))).toHaveLength(0);
  });

  test('signed out: not sent, and it does not end a session', async () => {
    const h = harness({ '/send': [{ status: 401, body: {} }] });
    expect((await failure(h.http.post('/send', {}, 'anu'))).code).toBe('OTHER_ACCOUNT');
    expect(h.signedOut).not.toHaveBeenCalled();
  });

  test('a normal renewal still sends it', async () => {
    const h = harness({ '/send': [{ status: 401, body: {} }, { status: 200, body: { ok: 1 } }], '/auth/refresh': [{ status: 200, body: { accessToken: as('anu') } }] }, { accessToken: as('anu'), refreshToken: 'r', signedIn: true });
    expect(await h.http.post('/send', {}, 'anu')).toEqual({ ok: 1 });
  });

  test('tokenOwner reads the id, null when it cannot', () => {
    expect(tokenOwner(as('anu'))).toBe('anu');
    expect(tokenOwner('nonsense')).toBeNull();
    expect(tokenOwner(null)).toBeNull();
  });
});

test('no internet: never promises that the phone will send it later', () => {
  expect(OFFLINE_MESSAGE).toMatch(/No internet/);
  expect(OFFLINE_MESSAGE).not.toMatch(/phone will try/i);
});
