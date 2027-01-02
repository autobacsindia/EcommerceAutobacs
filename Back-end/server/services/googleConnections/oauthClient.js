/**
 * The calls to Google's sign-in servers. Errors carry Google's short error code and the
 * status, never the response body or anything that was sent: both hold secrets.
 */
import crypto from 'crypto';
import { IDENTITY_SCOPES } from '../../config/googleConnections.js';

const SIGN_IN_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TIMEOUT_MS = 15_000;

const challenge = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');

/** `include_granted_scopes` is left out on purpose: each pass must hold only its own service. */
export function signInUrl(client, { scope, state, verifier, account, domain }) {
  const q = new URLSearchParams({
    client_id: client.id, redirect_uri: client.redirectUri, response_type: 'code', scope: [...IDENTITY_SCOPES, scope].join(' '),
    access_type: 'offline', prompt: 'consent', login_hint: account, hd: domain, state, code_challenge: challenge(verifier), code_challenge_method: 'S256',
  });
  return `${SIGN_IN_URL}?${q}`;
}

async function tokenCall(client, fields) {
  let res;
  try {
    res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...fields }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw Object.assign(new Error('Google sign-in could not be reached'), { googleCode: 'unreachable' });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const googleCode = /^[a-z_]{1,60}$/.test(body?.error) ? body.error : 'unknown';
    throw Object.assign(new Error(`Google sign-in answered ${res.status} (${googleCode})`), { googleCode });
  }
  return body;
}

export const exchangeCode = (client, code, verifier) => tokenCall(client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: client.redirectUri });
export const refresh = (client, token) => tokenCall(client, { grant_type: 'refresh_token', refresh_token: token });

/** Best effort: the pass is deleted here whatever Google answers. */
export async function revoke(token) {
  try {
    return (await fetch(REVOKE_URL, { method: 'POST', body: new URLSearchParams({ token }), signal: AbortSignal.timeout(TIMEOUT_MS) })).ok;
  } catch {
    return false;
  }
}

/**
 * The account that was signed in to. The id token came straight from Google over TLS in answer
 * to our own secret, which is when Google says its signature need not be checked again.
 */
export function signedInAccount(idToken, client) {
  try {
    const c = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return c.aud === client.id && c.email_verified === true ? { email: String(c.email).toLowerCase(), domain: String(c.hd || '').toLowerCase() } : null;
  } catch {
    return null;
  }
}
