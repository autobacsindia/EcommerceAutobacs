/**
 * The plain parts of "Continue with Google": building the start address and
 * reading the link the server sends the browser back with. No device calls
 * here, so `npm test` checks it.
 *
 * The flow (server: services/auth/appGoogleSignIn.js):
 *   the app makes a secret → opens the server's start address with only the
 *   secret's SHA-256 → Google → the server sends the browser back to
 *   `roavion://auth/google?code=…` → the app posts code + secret and gets its
 *   session. No token ever travels in a link.
 */

/** Where the server sends the browser back to. Must match the server's list. */
export const GOOGLE_RETURN_URL = 'roavion://auth/google';
export const GOOGLE_RETURN_PATH = 'auth/google';
/** The name this app gives the server (`X-Client`). Must match utils/teamAppClient.js. */
export const APP_CLIENT = 'roavion';

export function googleStartUrl(apiBase: string, challenge: string): string {
  return `${apiBase.replace(/\/+$/, '')}/auth/google/app/start?client=${APP_CLIENT}&challenge=${encodeURIComponent(challenge)}`;
}

export type GoogleReturn = { ok: true; code: string } | { ok: false; error: string };

/** Reads `roavion://auth/google?code=…` or `?error=…`. Anything else is a failure. */
export function parseGoogleReturn(url: unknown): GoogleReturn {
  if (typeof url !== 'string' || !url.startsWith(GOOGLE_RETURN_URL)) return { ok: false, error: 'bad_link' };
  const query = url.slice(GOOGLE_RETURN_URL.length);
  if (query && !query.startsWith('?')) return { ok: false, error: 'bad_link' };
  const params = new URLSearchParams(query.slice(1).split('#')[0]);
  const code = params.get('code');
  if (code && /^[a-f0-9]{64}$/.test(code)) return { ok: true, code };
  const error = params.get('error');
  return { ok: false, error: error && /^[a-z_]{1,40}$/.test(error) ? error : 'bad_link' };
}

/** One plain sentence per reason the server (or the phone) gives. */
export function googleErrorMessage(error: string): string {
  switch (error) {
    case 'not_verified':
      return 'Google has not confirmed this email address yet. Confirm it with Google, then try again.';
    case 'not_allowed':
      return 'This account cannot sign in here. Please sign in with your email and password.';
    case 'cancelled':
      return 'Google sign-in was cancelled.';
    case 'google_failed':
      return 'Google did not answer. Please try again.';
    default:
      return 'Google sign-in did not finish. Please try again.';
  }
}

/** True when an incoming link is the Google return, so the router must not treat it as a screen. */
export function isGoogleReturnPath(path: unknown): boolean {
  if (typeof path !== 'string') return false;
  const clean = path.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\/+/, '');
  return clean === GOOGLE_RETURN_PATH || clean.startsWith(`${GOOGLE_RETURN_PATH}?`) || clean.startsWith(`${GOOGLE_RETURN_PATH}/`);
}
