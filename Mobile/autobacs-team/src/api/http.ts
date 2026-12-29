/**
 * The HTTP core: no Expo imports, every dependency injected, so tests drive it
 * with a fake fetch and an in-memory token store (tests/client.test.ts).
 * `client.ts` wires the real dependencies.
 *
 * Rules it enforces:
 * - Every failure is an ApiError with ONE person-readable sentence.
 *   status 0 = could not reach the server (code OFFLINE) or it took too long
 *   (code TIMEOUT), or this one request failed while the server is up (NOT_SENT).
 *   All are transient; only OFFLINE turns on the offline banner.
 * - 401 → one silent refresh (POST /auth/refresh), then one replay. If that
 *   fails the session is over: `onSignedOut` fires (the app goes to Login) and
 *   the error carries code SIGNED_OUT. Auth failure is never treated as success.
 * - Auth is a Bearer pair: every call sends `X-Client: autobacs-team`, so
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

import { serverStillAnswers } from '../net/connectivity';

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

/** Said for anything the person sends themselves, which is NOT sent again by itself (a clock punch is: it waits in its own queue). */
export const OFFLINE_MESSAGE = 'No internet connection. Check your network and try again.';
export const TIMEOUT_MESSAGE = 'The server took too long to answer. Please try again.';
/** The server is up but this one request failed on the phone. */
export const NOT_SENT_MESSAGE = 'This did not go through. Please try again.';
export const NOT_AVAILABLE_MESSAGE = 'This part of the app is not switched on yet.';
export const SIGNED_OUT_MESSAGE = 'Please sign in again.';
export const BLOCKED_MESSAGE = 'This was stopped before it reached our server. Please show this screen to the office.';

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
  /**
   * Told after every attempt whether the server could be reached: false when
   * the request could not connect at all, true on any answer (even a 404).
   * A timeout reports nothing — a slow server is not "offline".
   */
  onReachability?: (reachable: boolean) => void;
  /** Wait before the second "is the server there?" check (tests set 0). */
  secondLookMs?: number;
};

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type RequestOptions = {
  method?: Method;
  body?: unknown;
  form?: FormData;
  /** Skip the refresh-and-replay step (login and refresh themselves). */
  noAuthRetry?: boolean;
};

const AUTH_FREE = ['/auth/login', '/auth/refresh', '/csrf-token'];

/** Tells the server this is the app: tokens in the body, not cookies. */
export const CLIENT_HEADERS = { 'X-Client': 'autobacs-team' } as const;

export function createHttp(deps: HttpDeps) {
  const timeoutMs = deps.timeoutMs ?? 20_000;
  const uploadTimeoutMs = deps.uploadTimeoutMs ?? 60_000;
  let pair: TokenPair = EMPTY;
  let loaded = false;
  let csrf: string | null = null;
  let refreshing: Promise<'ok' | 'rejected'> | null = null;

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

  async function setTokens(next: TokenPair): Promise<void> {
    pair = next;
    loaded = true;
    csrf = null;
    try {
      await deps.tokens.save(next);
    } catch {
      // Not fatal: the in-memory copy still works for this launch.
    }
  }

  /** One attempt. Any answer = reachable; a request that failed is not judged here. */
  async function attempt(path: string, init: RequestInit, ms: number, withCookies: boolean): Promise<Response> {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, ms);
    try {
      const res = await deps.fetch(`${deps.baseUrl}${path}`, {
        ...init,
        headers: { ...CLIENT_HEADERS, ...(init.headers as Record<string, string>) },
        credentials: withCookies ? 'include' : 'omit',
        signal: ctrl.signal,
      });
      deps.onReachability?.(true);
      return res;
    } catch (err) {
      if (timedOut) throw new ApiError(TIMEOUT_MESSAGE, 0, 'TIMEOUT');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  const answers = () =>
    attempt('/csrf-token', { headers: { Accept: 'application/json' } }, Math.min(timeoutMs, 5_000), false).then(() => true, () => false);

  /**
   * What to say about a request that failed on the phone. `fetch` throws the same
   * way for "no signal" and for a request it could not BUILD (a photo that is
   * gone), so the server is asked before the app says "You're offline".
   */
  async function whyFailed(err: unknown): Promise<ApiError> {
    if (await serverStillAnswers(answers, deps.secondLookMs)) return new ApiError(NOT_SENT_MESSAGE, 0, 'NOT_SENT', { why: failureWords(err) });
    deps.onReachability?.(false);
    return new ApiError(OFFLINE_MESSAGE, 0, 'OFFLINE', { why: failureWords(err) });
  }

  async function raw(path: string, init: RequestInit, ms: number, withCookies: boolean): Promise<Response> {
    try {
      return await attempt(path, init, ms, withCookies);
    } catch (err) {
      if (err instanceof ApiError) throw err; // too slow: not "offline"
      throw await whyFailed(err);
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
   * One refresh at a time; concurrent 401s share it.
   *
   * 'ok' = new tokens; 'rejected' = the server said the session is over (400/401/403).
   * Anything else (no signal, timeout, 429 from a shared shop Wi-Fi IP, 5xx) is
   * thrown as an ApiError: the refresh token is still good, so the caller must
   * NOT sign the person out — that used to bounce staff to Login on a blip.
   */
  function refresh(): Promise<'ok' | 'rejected'> {
    if (!refreshing) {
      refreshing = (async () => {
        const { refreshToken } = await tokens();
        // raw() throws OFFLINE / TIMEOUT ApiErrors itself: let them through.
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
        if (res.status === 400 || res.status === 401 || res.status === 403) return 'rejected' as const;
        const data = await parse(res);
        if (!res.ok) throw toError(res, data);
        const t = data as { accessToken?: string; refreshToken?: string } | null;
        if (t?.accessToken) {
          await setTokens({ accessToken: t.accessToken, refreshToken: t.refreshToken ?? refreshToken, signedIn: true });
        }
        return 'ok' as const;
      })().finally(() => {
        refreshing = null;
      });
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
    // No JSON body on a 403 means the answer did not come from our server:
    // the network in front of it refused the request (our server always
    // answers in JSON).
    if (res.status === 403 && data === null) {
      return new ApiError(BLOCKED_MESSAGE, 403, 'BLOCKED');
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
    const { accessToken } = await tokens();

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
      form ? uploadTimeoutMs : timeoutMs,
      !accessToken,
    );
    const data = await parse(res);
    const code = (data as { code?: unknown } | null)?.code;

    if (res.status === 403 && writes && !attempt.csrf && !code) {
      return request<T>(path, options, { ...attempt, csrf: true });
    }

    if (res.status === 401 && !options.noAuthRetry && !AUTH_FREE.includes(path)) {
      // A transient refresh failure throws here and keeps the session.
      if (!attempt.auth && (await refresh()) === 'ok') {
        return request<T>(path, options, { ...attempt, auth: true });
      }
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
    /** Ends the session on the server (revokes the refresh token), then forgets it here. */
    async logout(): Promise<void> {
      const { refreshToken } = await tokens();
      try {
        await request('/auth/logout', { method: 'POST', body: refreshToken ? { refreshToken } : {}, noAuthRetry: true });
      } finally {
        await setTokens(EMPTY);
      }
    },
    /** A cheap "is the server reachable?" check for the offline banner. */
    async ping(): Promise<boolean> {
      const ok = await answers();
      if (!ok) deps.onReachability?.(false);
      return ok;
    },
    isSignedIn: async () => {
      const t = await tokens();
      return t.signedIn || !!t.accessToken;
    },
    /** For file downloads that need the same auth header. */
    authHeader: async (): Promise<Record<string, string>> => {
      const { accessToken } = await tokens();
      return accessToken ? { ...CLIENT_HEADERS, Authorization: `Bearer ${accessToken}` } : { ...CLIENT_HEADERS };
    },
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
    put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
    patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
    del: <T>(path: string, body?: unknown) => request<T>(path, { method: 'DELETE', body }),
    upload: <T>(path: string, form: FormData) => request<T>(path, { method: 'POST', form }),
  };
}

export type Http = ReturnType<typeof createHttp>;

/** One plain sentence for any thrown thing. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Something went wrong. Please try again.';
}

/**
 * A short reference for an error screen ("upload · 403 BLOCKED"), so a photo
 * of the screen tells us WHERE it failed. Never contains personal data.
 */
export function errorRef(stage: string, err: unknown): string {
  if (err instanceof ApiError) {
    const why = err.status === 0 && typeof err.extra.why === 'string' ? err.extra.why : '';
    return [stage, [err.status || 'no-answer', err.code].filter(Boolean).join(' '), why].filter(Boolean).join(' · ');
  }
  return `${stage} · phone`;
}

/** The first few plain words of a thrown error (letters only, so no address, token or name). */
export function failureWords(err: unknown): string {
  const text = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return text.replace(/^fetch failed:\s*/i, '').replace(/[^A-Za-z ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
}
