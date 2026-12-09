/**
 * The rules for keeping a customer signed in. Pure (no device calls), so
 * `npm test` checks it; `api/client.ts` does the actual requests.
 *
 * The app holds a pair: a short-lived access token (about 30 minutes) and a
 * long-lived refresh token. When the server answers 401, the app swaps the
 * refresh token for a new pair ONCE and repeats the request. Before this the
 * app held nothing and the customer was signed out when the 30 minutes ran out.
 */

export type TokenPair = { accessToken: string; refreshToken: string | null };

/** The pair from a login / sign-up / refresh answer, or null when there is none. */
export function readTokenPair(body: unknown): TokenPair | null {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const access = typeof b.accessToken === 'string' && b.accessToken ? b.accessToken : typeof b.token === 'string' && b.token ? b.token : '';
  if (!access) return null;
  return { accessToken: access, refreshToken: typeof b.refreshToken === 'string' && b.refreshToken ? b.refreshToken : null };
}

/** These answer 401 for their own reasons (wrong password…): never refresh-and-replay them. */
const NO_REFRESH = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/google/app/exchange', '/csrf-token'];

/**
 * Should this 401 be answered with a silent refresh and one replay?
 * Only when we have a refresh token, have not already replayed, and the call
 * is not one of the sign-in calls themselves.
 */
export function shouldRefresh(input: { status: number; path: string; hasRefreshToken: boolean; replayed: boolean }): boolean {
  if (input.status !== 401 || input.replayed || !input.hasRefreshToken) return false;
  const path = input.path.split('?')[0];
  return !NO_REFRESH.includes(path);
}

/**
 * What a failed refresh means. The server said no (401/403) → the session is
 * over, forget it. Anything else (offline, timeout, 5xx, 429) → keep the
 * tokens: a bad connection must never sign the customer out.
 */
export function refreshOutcome(status: number, pair: TokenPair | null): 'renewed' | 'ended' | 'later' {
  if (status >= 200 && status < 300 && pair) return 'renewed';
  if (status === 401 || status === 403) return 'ended';
  return 'later';
}

/**
 * Many screens can hit a 401 at the same moment. They must share ONE refresh:
 * the server rotates the refresh token on use, so a second parallel refresh
 * would present a token that is already spent.
 */
export function singleFlight<T>(run: () => Promise<T>): () => Promise<T> {
  let current: Promise<T> | null = null;
  return () => {
    if (!current) {
      current = run().finally(() => {
        current = null;
      });
    }
    return current;
  };
}
