/**
 * The HTTP core: no Expo imports, every dependency injected, so tests drive it
 * with a fake fetch and an in-memory token store (tests/client.test.ts).
 * `client.ts` wires the real dependencies.
 *
 * Rules it enforces:
 * - Every failure is an ApiError with ONE person-readable sentence.
 *   status 0 = offline / timed out (code OFFLINE).
 * - 401 → one silent refresh (POST /auth/refresh), then one replay. If the
 *   server REFUSES the refresh (401) the session is over: `onSignedOut` fires
 *   (the app goes to Login) and the error carries code SIGNED_OUT. A refresh
 *   that merely could not be made (no network, server busy, 429, 5xx) keeps
 *   the session and fails this one call, so a deploy or a weak signal never
 *   signs anyone out. Auth failure is never treated as success.
 * - Auth is a Bearer pair: every call sends `X-Client: rv-chats`, so
 *   login/refresh answer with the tokens in the body (kept in SecureStore) and
 *   set no cookies. With a token the request goes out `credentials: 'omit'`
 *   (no cookie jar at all) and needs no CSRF token (the server exempts Bearer).
 * - Fallback for an older server that answers with cookies only: cookie jar +
 *   a CSRF token from /csrf-token on writes. A 403 with no code = stale CSRF
 *   token → refetch once and replay.
 * - A 404 "Route not found" (or 501) means the endpoint is not deployed yet:
 *   code NOT_AVAILABLE, so screens can show "coming soon" instead of an error.
 *   A 404 from a REAL route (e.g. "profile not set up") keeps its own message.
 */

export class ApiError extends Error {
  status: number;
  code?: string;
  /** Extra fields from the server's error body (distanceM, attemptsLeft, allowedTypes…). */
  extra: Record<string, unknown>;
  constructor(message: string, status: number, code?: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
  get offline(): boolean {
    return this.status === 0;
  }
  get notAvailable(): boolean {
    return this.code === 'NOT_AVAILABLE';
  }
  /** Worth retrying later without changing anything (network, server busy). */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** For everything except a chat message, which does wait and go by itself (lib/outbox.ts, shown as "Not sent"). */
export const OFFLINE_MESSAGE = 'No internet connection. Check your network and try again.';
export const NOT_AVAILABLE_MESSAGE = 'This part of the app is not switched on yet.';
export const SIGNED_OUT_MESSAGE = 'Please sign in again.';
export const OTHER_ACCOUNT_MESSAGE = 'Not sent: you switched to another account.';

/**
 * `signedIn` is true for a cookie session too (no Bearer pair in the body), so
 * the app knows someone is signed in even when it holds no token itself.
 */
export type TokenPair = { accessToken: string | null; refreshToken: string | null; signedIn: boolean };
const EMPTY: TokenPair = { accessToken: null, refreshToken: null, signedIn: false };

export type TokenStore = {
  load(): Promise<TokenPair>;
  save(pair: TokenPair): Promise<void>;
};

export type HttpDeps = {
  baseUrl: string;
  fetch: typeof fetch;
  tokens: TokenStore;
  /** Called once when the session is definitely over (refresh refused). */
  onSignedOut?: () => void;
  timeoutMs?: number;
  uploadTimeoutMs?: number;
  /** The clock (tests). */
  now?: () => number;
};

/** 'dead' = the server refused it (sign out); an ApiError = it could not be made (keep the session). */
type RefreshResult = 'ok' | 'dead' | ApiError;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type RequestOptions = {
  method?: Method;
  body?: unknown;
  form?: FormData;
  /** Skip the refresh-and-replay step (login and refresh themselves). */
  noAuthRetry?: boolean;
  /** Give up after this long instead of the default (big uploads need longer). */
  timeoutMs?: number;
  /**
   * Send this only as this person. A message waits (a big file, a token being
   * renewed) while someone switches account; without this the replay would go
   * out as whoever is signed in by then.
   */
  onlyAs?: string;
};

const AUTH_FREE = ['/auth/login', '/auth/refresh', '/csrf-token'];

/** Tells the server this is the app: tokens in the body, not cookies. */
export const CLIENT_HEADERS = { 'X-Client': 'rv-chats' } as const;

export function createHttp(deps: HttpDeps) {
  const timeoutMs = deps.timeoutMs ?? 20_000;
  const uploadTimeoutMs = deps.uploadTimeoutMs ?? 60_000;
  let pair: TokenPair = EMPTY;
  let loaded = false;
  let csrf: string | null = null;
  let refreshing: Promise<RefreshResult> | null = null;
  const now = deps.now ?? Date.now;
  let refreshFailedAt = -Infinity;
  /**
   * Goes up whenever the session is swapped from outside (account switch,
   * sign-in, sign-out). A refresh or a 401 that started under an older
   * session must not write its tokens over, or sign out, the new one.
   */
  let generation = 0;

  async function tokens(): Promise<TokenPair> {
    if (!loaded) {
      try {
        pair = await deps.tokens.load();
      } catch {
        pair = EMPTY;
      }
      loaded = true;
    }
    return pair;
  }

  /** A new session from outside: anything still in flight for the old one is dropped. */
  async function setTokens(next: TokenPair): Promise<void> {
    generation += 1;
    refreshing = null;
    await store(next);
  }

  async function store(next: TokenPair): Promise<void> {
    pair = next;
    loaded = true;
    csrf = null;
    try {
      await deps.tokens.save(next);
    } catch {
      // Not fatal: the in-memory copy still works for this launch.
    }
  }

  async function raw(path: string, init: RequestInit, ms: number, withCookies: boolean): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      return await deps.fetch(`${deps.baseUrl}${path}`, {
        ...init,
        headers: { ...CLIENT_HEADERS, ...(init.headers as Record<string, string>) },
        credentials: withCookies ? 'include' : 'omit',
        signal: ctrl.signal,
      });
    } catch {
      // Network down, DNS, TLS, or our own timeout: all mean "try again later".
      throw new ApiError(OFFLINE_MESSAGE, 0, 'OFFLINE');
    } finally {
      clearTimeout(timer);
    }
  }

  async function getCsrf(force: boolean): Promise<string | null> {
    if (csrf && !force) return csrf;
    try {
      const res = await raw('/csrf-token', { headers: { Accept: 'application/json' } }, timeoutMs, true);
      if (!res.ok) return null;
      const data = (await res.json()) as { csrfToken?: string };
      csrf = data.csrfToken ?? null;
    } catch {
      csrf = null; // the write is still attempted; the server decides
    }
    return csrf;
  }

  /**
   * One refresh at a time; concurrent 401s share it. 'dead' only when the
   * server says so (401); anything else is an error worth retrying later.
   */
  function refresh(): Promise<RefreshResult> {
    if (!refreshing) {
      const gen = generation;
      const mine: Promise<RefreshResult> = (async () => {
        const { refreshToken } = await tokens();
        try {
          const res = await raw(
            '/auth/refresh',
            {
              method: 'POST',
              headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
              body: JSON.stringify(refreshToken ? { refreshToken } : {}),
            },
            timeoutMs,
            !refreshToken,
          );
          // Switched account meanwhile: this answer belongs to the old one. The
          // caller simply tries again with the session now in place.
          if (gen !== generation) return 'ok';
          if (res.status === 401) return 'dead';
          if (!res.ok) return toError(res, await parse(res));
          const data = (await parse(res)) as { accessToken?: string; refreshToken?: string } | null;
          if (gen !== generation) return 'ok';
          if (data?.accessToken) {
            await store({ accessToken: data.accessToken, refreshToken: data.refreshToken ?? refreshToken, signedIn: true });
          }
          return 'ok';
        } catch (err) {
          return err instanceof ApiError ? err : new ApiError(OFFLINE_MESSAGE, 0, 'OFFLINE');
        }
      })().finally(() => {
        if (refreshing === mine) refreshing = null;
      });
      refreshing = mine;
    }
    return refreshing;
  }

  async function parse(res: Response): Promise<unknown> {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  function toError(res: Response, data: unknown): ApiError {
    const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const { message, code, success: _s, ...extra } = payload;
    const msg = typeof message === 'string' ? message : '';
    if (res.status === 501 || (res.status === 404 && (data === null || /^route not found/i.test(msg)))) {
      return new ApiError(NOT_AVAILABLE_MESSAGE, res.status, 'NOT_AVAILABLE');
    }
    const fallback =
      res.status >= 500
        ? 'Our server had a problem. Please try again in a minute.'
        : res.status === 429
          ? 'Too many tries. Please wait a minute and try again.'
          : `Something went wrong (${res.status}).`;
    return new ApiError(msg || fallback, res.status, typeof code === 'string' ? code : undefined, extra);
  }

  async function request<T>(path: string, options: RequestOptions = {}, attempt = { csrf: false, auth: false }): Promise<T> {
    const { method = 'GET', body, form } = options;
    const writes = method !== 'GET';
    const { accessToken, signedIn } = await tokens();
    const gen = generation;
    if (options.onlyAs) {
      // Checked on every pass, replays included. Status 0 = keep it and try later (when that person is back).
      const owner = tokenOwner(accessToken);
      if (accessToken ? owner !== null && owner !== options.onlyAs : !signedIn) {
        throw new ApiError(OTHER_ACCOUNT_MESSAGE, 0, 'OTHER_ACCOUNT');
      }
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (writes && !accessToken) {
      const t = await getCsrf(attempt.csrf);
      if (t) headers['X-XSRF-TOKEN'] = t;
    }

    const res = await raw(
      path,
      { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) },
      options.timeoutMs ?? (form ? uploadTimeoutMs : timeoutMs),
      !accessToken,
    );
    const data = await parse(res);
    const code = (data as { code?: unknown } | null)?.code;

    if (res.status === 403 && writes && !attempt.csrf && !code) {
      return request<T>(path, options, { ...attempt, csrf: true });
    }

    if (res.status === 401 && !options.noAuthRetry && !AUTH_FREE.includes(path)) {
      // Sent as the person before an account switch: ask again as the person now signed in.
      if (gen !== generation) return request<T>(path, options, attempt);
      if (!attempt.auth) {
        const refreshed = await refresh();
        // Switched meanwhile: start over as the new person (their own refresh may be needed).
        if (gen !== generation) return request<T>(path, options, attempt);
        if (refreshed === 'ok') return request<T>(path, options, { ...attempt, auth: true });
        // Could not ask (offline, busy): the session may still be good. Keep it.
        if (refreshed !== 'dead') throw refreshed;
      }
      if (gen !== generation) return request<T>(path, options, attempt);
      await setTokens(EMPTY);
      deps.onSignedOut?.();
      throw new ApiError(SIGNED_OUT_MESSAGE, 401, 'SIGNED_OUT');
    }

    if (!res.ok) throw toError(res, data);
    return (data ?? {}) as T;
  }

  return {
    request,
    setTokens,
    clearTokens: () => setTokens(EMPTY),
    /** The session as it stands now (after any refresh) — saved aside when switching accounts. */
    currentTokens: () => tokens(),
    /** Ends the session on the server (revokes the refresh token), then forgets it here. */
    async logout(): Promise<void> {
      const { refreshToken } = await tokens();
      try {
        await request('/auth/logout', { method: 'POST', body: refreshToken ? { refreshToken } : {}, noAuthRetry: true });
      } finally {
        await setTokens(EMPTY);
      }
    },
    isSignedIn: async () => {
      const t = await tokens();
      return t.signedIn || !!t.accessToken;
    },
    /** For file downloads that need the same auth header. */
    authHeader: async (): Promise<Record<string, string>> => {
      // These requests (photos, voice notes, the live feed) do not go through
      // `request`, so nothing would renew a token that ran out while the app sat open.
      const exp = tokenExpiry((await tokens()).accessToken);
      // After a refresh that could not be made, wait before asking again: a screen full of photos
      // would otherwise each ask, and the server limits refreshes per office address.
      if (exp !== null && exp - now() < 60_000 && now() - refreshFailedAt > 30_000) {
        if ((await refresh()) !== 'ok') refreshFailedAt = now();
      }
      const { accessToken } = await tokens();
      return accessToken ? { ...CLIENT_HEADERS, Authorization: `Bearer ${accessToken}` } : { ...CLIENT_HEADERS };
    },
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, body?: unknown, onlyAs?: string) => request<T>(path, { method: 'POST', body, onlyAs }),
    put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
    patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
    del: <T>(path: string, body?: unknown) => request<T>(path, { method: 'DELETE', body }),
    upload: <T>(path: string, form: FormData, timeoutMs?: number, onlyAs?: string) => request<T>(path, { method: 'POST', form, timeoutMs, onlyAs }),
  };
}

export type Http = ReturnType<typeof createHttp>;

/**
 * When a signed token runs out (ms since 1970), read from its middle part.
 * null when it is not that kind of token or cannot be read — then nothing is assumed.
 */
export function tokenExpiry(token: string | null | undefined): number | null {
  const { exp } = claimsOf(token);
  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
}

/** Whose token it is (the server puts the person's id in it); null when it cannot be read. */
export function tokenOwner(token: string | null | undefined): string | null {
  const { id } = claimsOf(token);
  return typeof id === 'string' && id ? id : null;
}

function claimsOf(token: string | null | undefined): { exp?: unknown; id?: unknown } {
  const part = token?.split('.')[1];
  if (!part || typeof globalThis.atob !== 'function') return {};
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const claims: unknown = JSON.parse(globalThis.atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')));
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}

/** One plain sentence for any thrown thing. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Something went wrong. Please try again.';
}
