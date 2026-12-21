/**
 * "Sign in with Apple" for the customer phone app (Mobile/roavion, client `roavion`).
 *
 * Apple's App Review rule 4.8: an app that offers Google sign-in must also offer
 * an equal option, in practice Sign in with Apple. Owner approval 2026-12-19.
 *
 * How it works (native iOS flow, no browser round trip):
 *
 *   1. The app makes a random `nonce`, asks iOS to sign in with Apple and passes
 *      SHA-256(nonce). iOS returns an `identityToken`: a JWT that Apple signed.
 *   2. The app posts { identityToken, nonce, fullName? } here.
 *   3. We check the JWT against Apple's public keys: Apple signed it, it was made
 *      for OUR app (audience = our bundle id), it has not expired, and its nonce
 *      is SHA-256 of the nonce the app sent, so a token captured from another
 *      sign-in cannot be replayed.
 *
 * Who gets in: the same rule as the customer app's Google button. The Apple
 * account id (`sub`) is the stable key. On first sign-in we match an existing
 * account by Apple's verified email (it can be an @privaterelay.appleid.com
 * address), or make a new customer account. Company username logins never
 * sign in this way.
 *
 * Nothing here needs an Apple secret: verifying a token only needs Apple's
 * PUBLIC keys. The optional keys (APPLE_TEAM_ID, APPLE_KEY_ID,
 * APPLE_PRIVATE_KEY) are used only to revoke Apple's grant when a customer
 * deletes their account (Apple asks for that), see revokeAppleGrant below.
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import fetch from 'node-fetch';
import userRepository from '../../repositories/userRepository.js';

export const APPLE_ISSUER = 'https://appleid.apple.com';
const KEYS_URL = 'https://appleid.apple.com/auth/keys';
const TOKEN_URL = 'https://appleid.apple.com/auth/token';
const REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const KEYS_TTL_MS = 60 * 60 * 1000;
const DEFAULT_AUDIENCES = ['com.roavion.shop'];
/** A nonce the app makes: long enough to be unguessable, short enough to bound the work. */
const NONCE_RE = /^[A-Za-z0-9\-._~]{16,128}$/;
const MAX_TOKEN_LENGTH = 4096;
const MAX_NAME_LENGTH = 80;

export class AppleSignInError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AppleSignInError';
    this.status = status;
    this.code = code;
  }
}

/** Bundle ids a token may be made for. APPLE_BUNDLE_IDS = comma-separated, overrides the default. */
export function appleAudiences() {
  const raw = process.env.APPLE_BUNDLE_IDS;
  const list = typeof raw === 'string' ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  return list.length ? list : DEFAULT_AUDIENCES;
}

// ── Apple's public keys ─────────────────────────────────────────────────────

let keyCache = { at: 0, keys: [] };

async function fetchAppleKeys() {
  const res = await fetch(KEYS_URL);
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body?.keys)) throw new Error(`Apple keys request failed (${res.status})`);
  return body.keys;
}

const deps = { fetchKeys: fetchAppleKeys, fetch, now: () => Date.now() };

/** Tests only: swap Apple's network calls. Returns a function that puts them back. */
export function overrideAppleSignIn(overrides) {
  const before = { ...deps };
  Object.assign(deps, overrides);
  keyCache = { at: 0, keys: [] };
  return () => {
    Object.assign(deps, before);
    keyCache = { at: 0, keys: [] };
  };
}

/** The key Apple signed with. Refetches once when the kid is unknown (Apple rotates keys). */
async function keyFor(kid) {
  const fresh = deps.now() - keyCache.at < KEYS_TTL_MS;
  let jwk = fresh ? keyCache.keys.find((k) => k.kid === kid) : null;
  if (!jwk) {
    keyCache = { at: deps.now(), keys: await deps.fetchKeys() };
    jwk = keyCache.keys.find((k) => k.kid === kid);
  }
  if (!jwk) return null;
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

const sha256Hex = (text) => crypto.createHash('sha256').update(text).digest('hex');

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * The checked claims of an Apple identity token: { sub, email, emailVerified }.
 * Throws AppleSignInError(401) for any token we must not accept.
 */
export async function verifyAppleIdentityToken(identityToken, rawNonce) {
  const refused = () => new AppleSignInError(401, 'BAD_TOKEN', 'Apple sign-in could not be checked. Please try again.');
  if (typeof identityToken !== 'string' || !identityToken || identityToken.length > MAX_TOKEN_LENGTH) throw refused();
  if (typeof rawNonce !== 'string' || !NONCE_RE.test(rawNonce)) throw refused();

  const decoded = jwt.decode(identityToken, { complete: true });
  const kid = decoded?.header?.kid;
  if (!kid || decoded.header.alg !== 'RS256') throw refused();

  let key;
  try {
    key = await keyFor(kid);
  } catch (err) {
    console.error('[Auth] Apple sign-in: could not load Apple keys:', err?.message);
    throw new AppleSignInError(503, 'UNAVAILABLE', 'Apple sign-in is not available right now. Please try again.');
  }
  if (!key) throw refused();

  let claims;
  try {
    claims = jwt.verify(identityToken, key, {
      algorithms: ['RS256'],
      issuer: APPLE_ISSUER,
      audience: appleAudiences(),
      clockTimestamp: Math.floor(deps.now() / 1000),
    });
  } catch {
    throw refused();
  }

  // iOS puts the nonce it was given (our SHA-256) in the token as-is.
  if (typeof claims.nonce !== 'string' || !sameText(claims.nonce, sha256Hex(rawNonce))) throw refused();
  if (typeof claims.sub !== 'string' || !claims.sub) throw refused();

  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
  return { sub: claims.sub, email, emailVerified };
}

/** "First Last" from the name iOS gives on the FIRST sign-in only. */
export function cleanName(fullName) {
  if (!fullName || typeof fullName !== 'object') return '';
  const parts = [fullName.givenName, fullName.familyName]
    .filter((p) => typeof p === 'string')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.join(' ').slice(0, MAX_NAME_LENGTH);
}

/** A shopper may use the customer app unless it is a company username login. */
const mayUseCustomerApp = (user) => !!user && !user.companyAccount && !user.deletedAt;

/**
 * The customer to sign in for this Apple account. `findOrCreateCustomer` is the
 * same function the Google button uses (it owns account creation and the
 * welcome email), so there is one place that makes accounts.
 */
export async function signInWithApple({ identityToken, nonce, fullName, findOrCreateCustomer }) {
  const { sub, email, emailVerified } = await verifyAppleIdentityToken(identityToken, nonce);

  let user = await userRepository.findByAppleSub(sub);
  if (!user) {
    // First time this Apple account signs in: link by Apple's verified email.
    if (!email || !emailVerified) {
      throw new AppleSignInError(400, 'NO_EMAIL', 'Apple did not share an email address. Please sign in another way.');
    }
    if (typeof findOrCreateCustomer !== 'function') throw new Error('findOrCreateCustomer is required');
    try {
      // Apple verified the email (checked above); mayUseCustomerApp decides the rest.
      user = await findOrCreateCustomer({ name: cleanName(fullName), email, isVerified: true, trustedForStaff: true });
    } catch (err) {
      if (err?.name === 'SocialLoginRefused') {
        throw new AppleSignInError(403, 'NOT_ALLOWED', 'This account cannot sign in here. Please contact us.');
      }
      throw err;
    }
    if (!mayUseCustomerApp(user)) {
      throw new AppleSignInError(403, 'NOT_ALLOWED', 'This account cannot sign in here. Please contact us.');
    }
    // Conditional: never re-point an account already linked to ANOTHER Apple id.
    const linked = await userRepository.linkAppleSub(user._id, sub);
    if (!linked) {
      throw new AppleSignInError(409, 'ALREADY_LINKED', 'This email is linked to a different Apple ID. Please sign in another way.');
    }
    user = linked;
  }

  if (!mayUseCustomerApp(user)) {
    throw new AppleSignInError(403, 'NOT_ALLOWED', 'This account cannot sign in here. Please contact us.');
  }
  return user;
}

// ── Revoking Apple's grant when an account is deleted ─────────────────────────

/** Apple's client secret: a short-lived ES256 JWT signed with our Sign in with Apple key. */
function appleClientSecret(clientId) {
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  // Railway stores the .p8 key with literal "\n" in one line.
  const privateKey = process.env.APPLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!teamId || !keyId || !privateKey) return null;
  const now = Math.floor(deps.now() / 1000);
  return jwt.sign(
    { iss: teamId, iat: now, exp: now + 300, aud: APPLE_ISSUER, sub: clientId },
    privateKey,
    { algorithm: 'ES256', keyid: keyId },
  );
}

/**
 * Best effort: turn the one-time authorization code the app just got from iOS
 * into a token and revoke it, so the app disappears from the customer's
 * "Apps using Apple ID" list. Never throws: deleting the account must not
 * depend on Apple answering. Returns 'revoked' | 'skipped' | 'failed'.
 */
export async function revokeAppleGrant(authorizationCode) {
  if (typeof authorizationCode !== 'string' || !authorizationCode || authorizationCode.length > 1024) return 'skipped';
  const clientId = appleAudiences()[0];
  let secret;
  try {
    secret = appleClientSecret(clientId);
  } catch (err) {
    console.error('[Auth] Apple revoke: bad APPLE_PRIVATE_KEY:', err?.message);
    return 'failed';
  }
  if (!secret) return 'skipped';

  try {
    const tokenRes = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: secret,
        code: authorizationCode,
        grant_type: 'authorization_code',
      }),
    });
    const tokens = await tokenRes.json().catch(() => null);
    const token = tokens?.refresh_token || tokens?.access_token;
    if (!tokenRes.ok || !token) return 'failed';

    const revokeRes = await deps.fetch(REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: secret,
        token,
        token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token',
      }),
    });
    return revokeRes.ok ? 'revoked' : 'failed';
  } catch (err) {
    console.error('[Auth] Apple revoke failed:', err?.message);
    return 'failed';
  }
}
