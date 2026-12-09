/**
 * Google sign-in, the pure parts (no phone APIs, so they are unit-tested).
 *
 * The flow (backend services/auth/appGoogleSignIn.js, shared with the RV Team app):
 *   1. the app opens  {api}/auth/google/app/start?challenge=…&client=rv-workspace  in the
 *      phone's browser sheet;
 *   2. Google → our server → back to the app at rvworkspace://auth/google
 *      with a one-time `code` (or an `error`);
 *   3. the app posts `code` + `verifier` and gets its session.
 *
 * `verifier` is a random secret that never leaves the app until step 3;
 * `challenge` is its SHA-256. Another app that grabs the link in step 2 has a
 * code it cannot use.
 */

/** Must match APP_RETURN on the server and `scheme` in app.json. */
export const GOOGLE_RETURN_URL = 'rvworkspace://auth/google';
/** expo-router path of that link (app/+native-intent.ts sends it home). */
export const GOOGLE_RETURN_PATH = 'auth/google';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Bytes → base64url without padding (RFC 4648 §5). */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < bytes.length) out += B64[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < bytes.length) out += B64[c & 63];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

/** Standard base64 (as expo-crypto returns a digest) → base64url without padding. */
export const base64ToBase64Url = (b64: string): string =>
  b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Where the browser sheet starts. `apiUrl` already ends in /api/v1. */
export function googleStartUrl(apiUrl: string, challenge: string): string {
  return `${apiUrl}/auth/google/app/start?challenge=${encodeURIComponent(challenge)}&client=rv-workspace`;
}

/** `not_staff` and `not_verified` come from the server; anything unknown is `failed`. */
export type GoogleFailure = 'cancelled' | 'not_staff' | 'not_verified' | 'failed';

export type GoogleReturn = { kind: 'code'; code: string } | { kind: 'error'; reason: GoogleFailure };

/**
 * Read the link the server sent the app back with. Anything that is not our
 * return address with a well-formed code is an error — never a sign-in.
 */
export function parseGoogleReturn(url: string | null | undefined): GoogleReturn {
  if (!url || !url.startsWith(`${GOOGLE_RETURN_URL}?`)) return { kind: 'error', reason: 'failed' };
  const query = url.slice(GOOGLE_RETURN_URL.length + 1).split('#')[0];
  const params = new Map<string, string>();
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    if (eq > 0) params.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1)));
  }
  const error = params.get('error');
  if (error === 'cancelled' || error === 'not_staff' || error === 'not_verified') return { kind: 'error', reason: error };
  const code = params.get('code');
  if (!error && code && /^[a-f0-9]{64}$/.test(code)) return { kind: 'code', code };
  return { kind: 'error', reason: 'failed' };
}

/** What the sign-in screen says. `null` = say nothing (the person closed the sheet themselves). */
export function googleErrorMessage(reason: GoogleFailure): string | null {
  if (reason === 'cancelled') return null;
  if (reason === 'not_staff') {
    return 'No staff login uses that Google email. Pick your work Google account, or sign in with your email and password.';
  }
  if (reason === 'not_verified') {
    return 'Google has not confirmed that email address yet. Confirm it with Google, or sign in with your email and password.';
  }
  return 'Google sign-in did not finish. Please try again, or use your email and password.';
}
