/**
 * The ring key: lets a phone that is ringing ask "is it still ringing?" and say
 * "decline" without opening the app or signing in (RV Chat's lock-screen call).
 *
 * It travels only in the ring's push to the person being called. One key is good
 * for one call, and only while that call rings: it cannot answer, read a chat, or
 * touch any other call. Signed with a key of its own derived from JWT_SECRET, so
 * it can never pass as a login token and needs no new setting. Checked before the
 * database is touched, so guessing costs the server nothing.
 */
import crypto from 'crypto';

let derived = { secret: null, key: null };
function signingKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  if (derived.secret !== secret) {
    derived = { secret, key: crypto.createHmac('sha256', secret).update('chat-call-ring:v1').digest() };
  }
  return derived.key;
}

export const ringKeyFor = (callId) =>
  crypto.createHmac('sha256', signingKey()).update(String(callId).toLowerCase()).digest('base64url');

export function isRingKey(callId, key) {
  if (typeof key !== 'string') return false;
  const want = Buffer.from(ringKeyFor(callId));
  const got = Buffer.from(key);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
