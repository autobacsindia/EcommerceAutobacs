/**
 * The one way this app talks to the Roavion API.
 *
 * It calls the SAME `/api/v1` backend as the website, so prices, stock and
 * orders can never disagree between the two. Nothing about money is decided
 * here: the app sends what the customer chose, and the server returns what it
 * costs.
 *
 * Auth: every call says `X-Client: roavion`, so login, sign-up and refresh
 * answer with a token pair in the body (server: utils/teamAppClient.js). Both
 * tokens live in secure storage. The access token lasts about 30 minutes; when
 * the server answers 401 the app swaps the refresh token for a new pair once
 * and repeats the request (rules: src/auth/session.ts), so the customer stays
 * signed in. With a token the request needs no CSRF token (the server exempts
 * Bearer); a guest has no token and still uses the cookie + CSRF path.
 *
 * Guest cart: the backend identifies an anonymous cart by the `x-session-id`
 * header, so we generate one id per install and keep it in secure storage.
 */
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { reportNetworkFailure, reportNetworkSuccess, serverStillAnswers } from '../net/connectivity';
import { fetchWithTimeout, TimeoutError } from '../net/timeout';
import { APP_CLIENT } from '../auth/googleLink';
import { readTokenPair, refreshOutcome, shouldRefresh, singleFlight, type TokenPair } from '../auth/session';

/**
 * Live API by default. `EXPO_PUBLIC_API_URL` overrides it, which is how a
 * staging backend or a local preview is pointed at without editing app.json.
 */
const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ||
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ||
  'https://api.autobacsindia.com/api/v1';

/**
 * How long a request may take before the customer is told. Reads are cheap to
 * retry, so they give up sooner; writes (add to cart, place order) get longer
 * because giving up on one that the server is still processing is worse.
 */
const READ_TIMEOUT_MS = 20_000;
const WRITE_TIMEOUT_MS = 35_000;

const SESSION_KEY = 'roavion.sessionId';
const TOKEN_KEY = 'roavion.accessToken';
const REFRESH_KEY = 'roavion.refreshToken';
/** Tells the server this is the app: tokens in the body, not cookies. */
const CLIENT_HEADERS = { 'X-Client': APP_CLIENT } as const;

/** Thrown for any non-2xx response, carrying the server's own message. */
export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// ── per-install identity ─────────────────────────────────────────────────────

let sessionId: string | null = null;
let accessToken: string | null = null;
let refreshToken: string | null = null;
let loaded = false;
let onSessionEnded: (() => void) | null = null;

/** Called once when the server says the session is over (the refresh was refused). */
export function setSessionEndedListener(listener: (() => void) | null): void {
  onSessionEnded = listener;
}

const randomId = () =>
  `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;

/** Read the stored ids once per app launch. Safe to call repeatedly. */
async function ready(): Promise<void> {
  if (loaded) return;
  try {
    sessionId = await SecureStore.getItemAsync(SESSION_KEY);
    accessToken = await SecureStore.getItemAsync(TOKEN_KEY);
    refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
  } catch {
    // Secure storage unavailable (rare). Fall back to an in-memory id: the cart
    // then lasts for this launch instead of failing outright.
  }
  if (!sessionId) {
    sessionId = randomId();
    SecureStore.setItemAsync(SESSION_KEY, sessionId).catch(() => {});
  }
  loaded = true;
}

export async function getSessionId(): Promise<string> {
  await ready();
  return sessionId!;
}

/** Keep (or, with null, forget) the signed-in session. */
export async function setSession(pair: TokenPair | null): Promise<void> {
  accessToken = pair?.accessToken ?? null;
  refreshToken = pair?.refreshToken ?? null;
  // A new identity: the guest's CSRF token does not belong to it.
  csrfToken = null;
  try {
    if (accessToken) await SecureStore.setItemAsync(TOKEN_KEY, accessToken);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
    if (refreshToken) await SecureStore.setItemAsync(REFRESH_KEY, refreshToken);
    else await SecureStore.deleteItemAsync(REFRESH_KEY);
  } catch {
    // Not fatal: the in-memory copy still works for this launch.
  }
}

/** The refresh token to hand back on sign-out, so the server can end the session. */
export async function getRefreshToken(): Promise<string | null> {
  await ready();
  return refreshToken;
}

/**
 * Swap the refresh token for a new pair. One at a time: the server rotates the
 * token on use, so parallel 401s must share this single call.
 * true = renewed, replay the request. false = could not (session over, or no
 * connection right now).
 */
const renewSession = singleFlight(async (): Promise<boolean> => {
  const presented = refreshToken;
  if (!presented) return false;
  let status = 0;
  let pair: TokenPair | null = null;
  try {
    const res = await fetchWithTimeout(
      `${API_URL}/auth/refresh`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...CLIENT_HEADERS },
        credentials: 'omit',
        body: JSON.stringify({ refreshToken: presented }),
      },
      READ_TIMEOUT_MS,
    );
    status = res.status;
    pair = readTokenPair(await res.json().catch(() => null));
  } catch {
    status = 0;
  }
  const outcome = refreshOutcome(status, pair);
  if (outcome === 'renewed' && pair) {
    await setSession({ accessToken: pair.accessToken, refreshToken: pair.refreshToken ?? presented });
    return true;
  }
  if (outcome === 'ended') {
    await setSession(null);
    onSessionEnded?.();
  }
  return false;
});

/**
 * A brand-new guest identity. Used after sign-out so the next guest on this
 * phone does not inherit the previous person's cart.
 */
export async function resetGuestSession(): Promise<void> {
  sessionId = randomId();
  try {
    await SecureStore.setItemAsync(SESSION_KEY, sessionId);
  } catch {
    /* in-memory is enough for this launch */
  }
}

// ── requests ─────────────────────────────────────────────────────────────────

// ── CSRF ─────────────────────────────────────────────────────────────────────

/**
 * The API protects every write with a CSRF token. A browser echoes the
 * XSRF-TOKEN cookie from JavaScript; React Native stores cookies in the native
 * layer where JS cannot read them, so we ask the API for the value instead —
 * `/csrf-token` returns the SAME token it sets, exactly for this case.
 *
 * Cached for the app's lifetime and re-fetched once if a write is ever refused,
 * which covers a token that rotated while the app was in the background.
 */
let csrfToken: string | null = null;

async function getCsrf(force = false): Promise<string | null> {
  if (csrfToken && !force) return csrfToken;
  try {
    const res = await fetch(`${API_URL}/csrf-token`, {
      headers: { Accept: 'application/json' },
      credentials: 'include',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { csrfToken?: string };
    csrfToken = data.csrfToken ?? null;
  } catch {
    csrfToken = null; // writes will still be attempted; the server decides
  }
  return csrfToken;
}

type Options = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Abort signal so a screen that unmounts stops its in-flight request. */
  signal?: AbortSignal;
  /** Return the body as text instead of JSON (Rexa's answer is Server-Sent Events). */
  raw?: boolean;
  /** Overrides the read/write timeout (ms). */
  timeoutMs?: number;
  /** Extra request headers (e.g. Idempotency-Key). */
  headers?: Record<string, string>;
  /** A multipart body (a photo upload). Sent as-is; the runtime sets the boundary. */
  form?: FormData;
  /** Return a successful body as bytes (a PDF). Errors are still read as JSON. */
  binary?: boolean;
};

async function request<T>(path: string, options: Options = {}, retried = false, replayed = false): Promise<T> {
  await ready();
  const { method = 'GET', body, form, signal, raw = false, binary = false, timeoutMs } = options;
  const writes = method !== 'GET';

  const headers: Record<string, string> = {
    Accept: raw ? 'text/event-stream' : binary ? 'application/pdf, application/json' : 'application/json',
    'x-session-id': sessionId!,
    ...CLIENT_HEADERS,
    ...options.headers,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const sentToken = accessToken;
  if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
  // With a Bearer token the server needs no CSRF token; a guest write does.
  if (writes && !sentToken) {
    const token = await getCsrf(retried);
    if (token) headers['X-XSRF-TOKEN'] = token;
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${API_URL}${path}`,
      {
        method,
        headers,
        // Cookies stay on even when signed in: the server sets no sign-in cookie
        // for this app, but the reel referral cookie (api/reels.ts) must still
        // travel with cart and checkout calls.
        credentials: 'include',
        ...(form ? { body: form } : body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal,
      },
      timeoutMs ?? (writes ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS),
    );
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    // A slow server is not "offline": only a request that could not connect
    // at all raises the offline banner.
    if (err instanceof TimeoutError) {
      throw new ApiError('This is taking longer than usual. Please check your connection and try again.', 0, 'TIMEOUT');
    }
    // An upload can also fail on the phone itself (the file is gone, a part that
    // cannot be sent). Blaming the signal then sends the customer in circles, so
    // ask the server first: if it answers, the connection was fine.
    // Any other request can fail alone too (a connection cut while the app slept).
    if (await serverStillAnswers(answers)) {
      throw form
        ? new ApiError('The photo could not be sent. Please try again or choose another one.', 0, 'UPLOAD_FAILED')
        : new ApiError('This did not go through. Please try again.', 0, 'NOT_SENT');
    }
    reportNetworkFailure();
    // No connection, flight mode, captive wifi… one clear sentence, not a stack.
    throw new ApiError('No internet connection. Please check your network and try again.', 0, 'OFFLINE');
  }
  reportNetworkSuccess();

  if (binary && res.ok) return new Uint8Array(await res.arrayBuffer()) as T;

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  // A stale CSRF token is the one failure worth retrying automatically: fetch a
  // fresh one and replay the write exactly once.
  if (res.status === 403 && writes && !retried && !sentToken) {
    return request<T>(path, options, true, replayed);
  }

  // The 30-minute access token ran out: renew it once and repeat the request.
  if (shouldRefresh({ status: res.status, path, hasRefreshToken: !!refreshToken, replayed })) {
    // Another request may have renewed it while this one was in the air.
    if (accessToken !== sentToken || (await renewSession())) {
      return request<T>(path, options, retried, true);
    }
  }

  if (!res.ok) {
    const payload = (data ?? {}) as { message?: string; code?: string };
    throw new ApiError(
      payload.message || `Something went wrong (${res.status}). Please try again.`,
      res.status,
      payload.code,
    );
  }
  if (raw) return text as T;
  return (data ?? {}) as T;
}

/** One plain "are you there?" to the server. Any HTTP answer counts. */
async function answers(): Promise<boolean> {
  try {
    await fetchWithTimeout(`${API_URL}/csrf-token`, { headers: { Accept: 'application/json' }, credentials: 'include' }, 8_000);
    reportNetworkSuccess();
    return true;
  } catch {
    return false;
  }
}

/** The offline banner's re-check. */
export async function pingApi(): Promise<boolean> {
  const ok = await answers();
  if (!ok) reportNetworkFailure();
  return ok;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>(path, { method: 'POST', body, signal }),
  /**
   * POST with an Idempotency-Key: the server answers a repeat of the same key
   * with the first result instead of doing the work twice (POST /orders).
   */
  postOnce: <T>(path: string, body: unknown, key: string) =>
    request<T>(path, { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
  put: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>(path, { method: 'PUT', body, signal }),
  del: <T>(path: string, signal?: AbortSignal) => request<T>(path, { method: 'DELETE', signal }),
  /** Multipart POST (a profile photo). Same auth and session renewal as `post`. */
  upload: <T>(path: string, form: FormData, timeoutMs?: number) => request<T>(path, { method: 'POST', form, timeoutMs }),
  /** GET a file (a PDF receipt) as bytes, with the same auth and token refresh as `get`. */
  getBytes: (path: string, signal?: AbortSignal) => request<Uint8Array>(path, { signal, binary: true }),
  /** POST that resolves to the raw response text (same auth, CSRF and refresh as `post`). */
  postRaw: (path: string, body?: unknown, signal?: AbortSignal, timeoutMs?: number) =>
    request<string>(path, { method: 'POST', body, signal, raw: true, timeoutMs }),
};

export { API_URL };
