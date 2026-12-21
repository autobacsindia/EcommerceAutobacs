/**
 * The `state` of a website Google/Facebook sign-in: `<nonce>.<path to return to>`.
 *
 * The nonce is also kept in a short-lived cookie, so the callback only finishes a
 * sign-in that THIS browser started. Without it, a link carrying someone else's
 * sign-in code silently signed the victim into the attacker's account, where the
 * victim would then save an address or an order (login CSRF).
 *
 * The browser starts on www and comes back on api, so the cookie must be shared
 * between them: COOKIE_DOMAIN does that in production, and localhost ignores ports.
 * The test tier has two unrelated hosts and no COOKIE_DOMAIN — the cookie cannot
 * reach the callback there, so a missing one is only logged.
 */
import crypto from 'crypto';
import { buildCookieOptions } from './cookieOptions.js';

export const OAUTH_STATE_COOKIE = 'oauth_state';
const TTL_MS = 10 * 60 * 1000;

// lax: the return from Google is a top-level GET, which carries lax cookies.
const cookieOptions = () => buildCookieOptions({ httpOnly: true, sameSite: 'lax' });
const enforced = () => Boolean(process.env.COOKIE_DOMAIN) || process.env.NODE_ENV !== 'production';

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Sets the cookie and returns the `state` to send. `path` is already sanitised, or undefined. */
export function startOAuthState(res, path) {
  const nonce = crypto.randomBytes(24).toString('base64url');
  res.cookie(OAUTH_STATE_COOKIE, nonce, { ...cookieOptions(), maxAge: TTL_MS });
  return `${nonce}.${path || ''}`;
}

/**
 * Checks and spends the state at the callback.
 * @returns {{ ok: boolean, path: string }} `path` is raw — sanitise it before use.
 */
export function finishOAuthState(req, res) {
  const raw = typeof req.query.state === 'string' ? req.query.state : '';
  const dot = raw.indexOf('.');
  const nonce = dot > 0 ? raw.slice(0, dot) : '';
  const cookie = req.cookies?.[OAUTH_STATE_COOKIE];
  res.clearCookie(OAUTH_STATE_COOKIE, cookieOptions());
  const path = dot >= 0 ? raw.slice(dot + 1) : '';
  if (nonce && cookie && same(nonce, cookie)) return { ok: true, path };
  if (!enforced()) {
    console.warn('[Auth] OAuth state not checked: COOKIE_DOMAIN is unset, so its cookie cannot reach this host');
    return { ok: true, path };
  }
  return { ok: false, path: '' };
}

/**
 * The last hop has the same hole: the callback sends the browser to the website
 * with a one-time `?code=`, and that link too could be handed to someone else. Only
 * the browser that was given the code may swap it for a session.
 */
export const OAUTH_HANDOFF_COOKIE = 'oauth_handoff';
const HANDOFF_TTL_MS = 60 * 1000; // as long as the code itself lives

const digest = (code) => crypto.createHash('sha256').update(String(code)).digest('base64url');

export function rememberHandoff(res, code) {
  res.cookie(OAUTH_HANDOFF_COOKIE, digest(code), { ...cookieOptions(), maxAge: HANDOFF_TTL_MS });
}

/** Was this code given to this browser? */
export function isOwnHandoff(req, res, code) {
  const cookie = req.cookies?.[OAUTH_HANDOFF_COOKIE];
  res.clearCookie(OAUTH_HANDOFF_COOKIE, cookieOptions());
  return cookie ? same(cookie, digest(code)) : !enforced();
}
