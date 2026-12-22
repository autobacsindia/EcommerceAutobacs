/**
 * Anonymous visitor ids, issued and signed by the server.
 *
 * `<random id>.<expiry, base36>.<signature>` — random, so it says nothing about the
 * person; signed, so a script cannot invent ids and must ask for each one (which is
 * rate limited). Nothing is stored server-side when one is issued.
 */
import crypto from 'crypto';
import { TOKEN_LIFETIME_MS } from '../../config/livePresence.js';

const TOKEN = /^([A-Za-z0-9_-]{16})\.([0-9a-z]{1,11})\.([A-Za-z0-9_-]{22})$/;

// A key of its own derived from JWT_SECRET: a visitor id can never pass as a login
// token, and no new secret has to be set in Railway.
let derived = { secret: null, key: null };
function signingKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  if (derived.secret !== secret) {
    derived = { secret, key: crypto.createHmac('sha256', secret).update('live-presence:v1').digest() };
  }
  return derived.key;
}

const sign = (payload) =>
  crypto.createHmac('sha256', signingKey()).update(payload).digest('base64url').slice(0, 22);

/** @returns {{ id: string, token: string }} */
export function issueVisitorToken(now = Date.now()) {
  const id = crypto.randomBytes(12).toString('base64url');
  const payload = `${id}.${(now + TOKEN_LIFETIME_MS).toString(36)}`;
  return { id, token: `${payload}.${sign(payload)}` };
}

/**
 * @returns {{ id: string, expired: boolean } | null} null when not one of ours.
 */
export function readVisitorToken(token, now = Date.now()) {
  const match = typeof token === 'string' ? TOKEN.exec(token) : null;
  if (!match) return null;
  const [, id, expiry, signature] = match;
  const expected = Buffer.from(sign(`${id}.${expiry}`));
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature))) return null;
  return { id, expired: parseInt(expiry, 36) <= now };
}
