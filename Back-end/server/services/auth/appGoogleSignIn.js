/**
 * "Sign in with Google" for the staff phone app (owner decision 2026-12-07).
 *
 * The app cannot use the website's Google flow: that one ends in cookies and a
 * website page. This one ends in the app, and it is stricter:
 *
 *   - It NEVER creates an account. The Google email must already belong to a
 *     staff account (admin, active staff, or a login linked to an HR employee
 *     who has not left). Anyone else is sent back with `error=not_staff`.
 *   - Company username logins have no Google account, so they are refused too.
 *
 * How the round trip stays safe (the standard "authorization code + PKCE"):
 *
 *   1. start    — the app makes a random secret (the verifier), keeps it, and
 *                 sends only its SHA-256 (the challenge). We remember the
 *                 challenge under a random one-time `state` and send the phone's
 *                 browser to Google. Same Google client and callback address as
 *                 the website, so there is nothing new to set up at Google.
 *   2. callback — Google returns to our normal callback with that `state`. We
 *                 check the person, then send the browser back to the APP with
 *                 a one-time code (60 s). No token ever travels in a link.
 *   3. exchange — the app posts the code AND the verifier. Only the app that
 *                 started the sign-in knows the verifier, so another app that
 *                 grabbed the link cannot use the code.
 *
 * The customer app (Mobile/roavion, client `roavion`) uses the same three steps
 * with ONE difference, the same rule as the website's Google button: a Google
 * email that has no account yet gets a customer account. The staff rule above
 * is untouched; which rule applies comes from the app's name in APPS.
 *
 * State and codes are single-use and live in Redis. Without Redis this is
 * switched off in production (503); dev and tests use a small in-memory store.
 */
import crypto from 'crypto';
import fetch from 'node-fetch';
import userRepository from '../../repositories/userRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import { getRedisClient } from '../redisClient.js';
import { TEAM_APP_CLIENT, RV_CHATS_CLIENT, WORKSPACE_APP_CLIENT, ROAVION_APP_CLIENT } from '../../utils/teamAppClient.js';

/** `state` values that belong to an app sign-in. A website `state` is a path and starts with '/'. */
export const APP_STATE_PREFIX = 'app.';
const STATE_TTL_S = 10 * 60;
const CODE_TTL_S = 60;
const HEX_64 = /^[a-f0-9]{64}$/;
/** base64url of a SHA-256 digest is always 43 characters. */
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636: 43–128 characters from this set. */
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;

/**
 * Only apps listed here can use this sign-in. `back` is where the app is sent
 * back to; `who` is the rule for who gets in: 'staff' = existing staff accounts
 * only, 'customer' = any shopper (an account is made on first sign-in).
 */
const APPS = Object.freeze({
  [TEAM_APP_CLIENT]: Object.freeze({ back: 'autobacsteam://auth/google', who: 'staff' }),
  // RV Chats: must match `scheme` in Mobile/rv-chats/app.json.
  [RV_CHATS_CLIENT]: Object.freeze({ back: 'rvchats://auth/google', who: 'staff' }),
  // RV Workspace: must match `scheme` in Mobile/rv-workspace/app.json.
  [WORKSPACE_APP_CLIENT]: Object.freeze({ back: 'rvworkspace://auth/google', who: 'staff' }),
  [ROAVION_APP_CLIENT]: Object.freeze({ back: 'roavion://auth/google', who: 'customer' }),
});

export class AppSignInError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AppSignInError';
    this.status = status;
    this.code = code;
  }
}

// ── one-time store ──────────────────────────────────────────────────────────

function redisStore(redis) {
  return {
    set: (key, value, ttlS) => redis.set(key, JSON.stringify(value), 'EX', ttlS),
    /** Read and delete in one step, so a value can be used once only. */
    async take(key) {
      const out = await redis.multi().get(key).del(key).exec();
      const raw = out?.[0]?.[1];
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
  };
}

function memoryStore() {
  const items = new Map();
  return {
    async set(key, value, ttlS) {
      items.set(key, { value, until: Date.now() + ttlS * 1000 });
    },
    async take(key) {
      const hit = items.get(key);
      items.delete(key);
      return hit && hit.until > Date.now() ? hit.value : null;
    },
  };
}

async function googleProfile(code) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_CALLBACK_URL;
  if (!clientId || !clientSecret || !redirectUri) return null;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokenData?.id_token) return null;

  const infoRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokenData.id_token)}`);
  const info = await infoRes.json().catch(() => null);
  // `aud` must be OUR Google client: a token made for another app is not ours to accept.
  if (!infoRes.ok || !info?.email || info.aud !== clientId) return null;
  return {
    email: String(info.email),
    emailVerified: info.email_verified === true || info.email_verified === 'true',
    name: typeof info.name === 'string' ? info.name : '',
  };
}

let memory = null;
const deps = { store: null, fetchProfile: googleProfile };

/** Tests only: swap the Google call or the store. Returns a function that puts them back. */
export function overrideAppGoogleSignIn(overrides) {
  const before = { ...deps };
  Object.assign(deps, overrides);
  return () => Object.assign(deps, before);
}

function store() {
  if (deps.store) return deps.store;
  const redis = getRedisClient();
  if (redis) return redisStore(redis);
  if (process.env.NODE_ENV === 'production') {
    throw new AppSignInError(503, 'UNAVAILABLE', 'Google sign-in is not available right now. Please use your password.');
  }
  memory ??= memoryStore();
  return memory;
}

// ── who may use it ──────────────────────────────────────────────────────────

/**
 * The staff account for this Google email, or null. Never creates anything.
 * Checked at the callback AND again at the exchange, so access removed in
 * between is honoured.
 */
export async function findStaffUser(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const user = await userRepository.findByEmail(email.trim());
  if (!user || user.companyAccount) return null;
  if (user.role === 'admin') return user;
  if (user.role === 'staff' && user.staff?.active === true) return user;
  const employee = await employeeRepository.findByUser(user._id);
  return employee && employee.status !== 'exited' ? user : null;
}

/** A shopper may use the customer app unless it is a company username login (those have no Google account). */
const mayUseCustomerApp = (user) => !!user && !user.companyAccount;

// ── the three steps ─────────────────────────────────────────────────────────

export const isAppState = (state) => typeof state === 'string' && state.startsWith(APP_STATE_PREFIX);

const sha256Base64Url = (text) => crypto.createHash('sha256').update(text).digest('base64url');

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Step 1 → the Google address to send the phone's browser to. */
export async function startAppSignIn({ client, challenge }) {
  const name = typeof client === 'string' ? client.trim().toLowerCase() : '';
  if (!APPS[name]) throw new AppSignInError(400, 'BAD_CLIENT', 'This app cannot use Google sign-in.');
  if (typeof challenge !== 'string' || !CHALLENGE_RE.test(challenge)) {
    throw new AppSignInError(400, 'BAD_CHALLENGE', 'The sign-in request was not valid. Please try again.');
  }
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_CALLBACK_URL;
  if (!clientId || !redirectUri) {
    throw new AppSignInError(503, 'UNAVAILABLE', 'Google sign-in is not set up. Please use your password.');
  }

  const id = crypto.randomBytes(32).toString('hex');
  await store().set(`oauth:appstate:${id}`, { client: name, challenge }, STATE_TTL_S);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    // Always show the account chooser: a shared phone must not silently reuse the last person.
    prompt: 'select_account',
    state: `${APP_STATE_PREFIX}${id}`,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Step 2 → the link that takes the browser back into the app, carrying either
 * a one-time code or an `error`. Null when the `state` is unknown, used or
 * expired: then there is no app we can safely send anyone to.
 */
export async function finishAppCallback({ state, code, findOrCreateCustomer }) {
  const id = isAppState(state) ? state.slice(APP_STATE_PREFIX.length) : '';
  if (!HEX_64.test(id)) return null;
  const saved = await store().take(`oauth:appstate:${id}`);
  const appRule = saved && APPS[saved.client];
  if (!appRule) return null;
  const { back, who } = appRule;

  const fail = (error) => `${back}?error=${error}`;
  if (typeof code !== 'string' || !code) return fail('cancelled');

  let profile = null;
  try {
    profile = await deps.fetchProfile(code);
  } catch (err) {
    console.error('[Auth] app Google sign-in: Google call failed:', err?.message);
  }
  if (!profile) return fail('google_failed');
  if (!profile.emailVerified) return fail('not_verified');

  let user = null;
  if (who === 'staff') {
    user = await findStaffUser(profile.email);
    if (!user) {
      console.warn('[Auth] app Google sign-in refused: not a staff account');
      return fail('not_staff');
    }
  } else {
    // Same rule as the website's Google button. The caller owns account
    // creation (and the welcome email), so there is one place that does it.
    if (typeof findOrCreateCustomer !== 'function') return fail('google_failed');
    try {
      // Google verified the email above, so it may open any matching account;
      // mayUseCustomerApp below decides who may use this app.
      user = await findOrCreateCustomer({ name: profile.name, email: profile.email, isVerified: true, trustedForStaff: true });
    } catch (err) {
      if (err?.name === 'SocialLoginRefused') return fail('not_allowed');
      console.error('[Auth] app Google sign-in: could not open the customer account:', err?.message);
      return fail('google_failed');
    }
    if (!mayUseCustomerApp(user)) return fail('not_allowed');
  }

  const oneTime = crypto.randomBytes(32).toString('hex');
  await store().set(
    `oauth:appcode:${oneTime}`,
    { userId: String(user._id), client: saved.client, challenge: saved.challenge },
    CODE_TTL_S,
  );
  return `${back}?code=${oneTime}`;
}

/** Step 3 → the user to sign in. Throws AppSignInError for anything else. */
export async function exchangeAppCode({ code, verifier, client }) {
  const refused = () => new AppSignInError(400, 'BAD_CODE', 'This sign-in has expired. Please try again.');
  if (typeof code !== 'string' || !HEX_64.test(code)) throw refused();
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) throw refused();

  // Taken (deleted) before any check, so a wrong guess burns the code.
  const saved = await store().take(`oauth:appcode:${code}`);
  if (!saved) throw refused();
  const name = typeof client === 'string' ? client.trim().toLowerCase() : '';
  if (saved.client !== name) throw refused();
  if (!sameText(sha256Base64Url(verifier), saved.challenge)) throw refused();

  const found = await userRepository.findById(saved.userId);
  if (APPS[name]?.who === 'customer') {
    if (!mayUseCustomerApp(found)) {
      throw new AppSignInError(403, 'NOT_ALLOWED', 'This account cannot sign in here. Please contact us.');
    }
    return found;
  }
  const user = found ? await findStaffUser(found.email) : null;
  if (!user || String(user._id) !== saved.userId) {
    throw new AppSignInError(403, 'NOT_STAFF', 'This Google account is not a staff account. Ask HR.');
  }
  return user;
}
