/**
 * Short-lived access tokens for a connected account, and what happens when Google says no.
 * The record is read every time, so a disconnect stops the very next call on every server.
 */
import repo from '../../repositories/googleConnectionRepository.js';
import { googleClient } from '../../config/googleConnections.js';
import { decryptField } from '../../utils/fieldEncryption.js';
import { fail } from '../salesCalendar/access.js';
import { usableBy } from './access.js';
import { alertBroken } from './alerts.js';
import { refresh } from './oauthClient.js';

const EARLY_MS = 60_000;
const cache = new Map(); // `${id}#${gen}` → { token, until }
export const forgetTokens = () => cache.clear();

const BROKEN = 'This Google account is not connected any more. An admin has to connect it again.';

async function broken(c) {
  const { modifiedCount } = await repo.markBroken(c._id, c.gen, new Date());
  if (modifiedCount) await alertBroken(c);
  return fail(BROKEN, 409);
}

/** For the server's own work: no person is asked about. `fresh` skips the kept token. */
export async function tokenFor(id, { fresh = false } = {}) {
  const c = await repo.findWithToken(id);
  if (!c || c.status !== 'connected' || !c.token) throw fail(BROKEN, 409);
  const client = googleClient();
  if (!client) throw fail('Google is not set up on the server yet.', 503);

  const key = `${c._id}#${c.gen}`;
  const kept = cache.get(key);
  if (!fresh && kept && Date.now() < kept.until) return kept.token;

  let secret;
  try {
    secret = decryptField(c.token);
  } catch (err) {
    console.error(`[google] the saved pass for ${c.service} could not be opened:`, err.message);
    throw await broken(c);
  }
  let out;
  try {
    out = await refresh(client, secret);
  } catch (err) {
    console.error(`[google] ${c.service} pass not renewed: ${err.googleCode || 'unknown'}`);
    // The pass itself is refused. Anything else (Google down, our own settings wrong) may pass.
    if (err.googleCode === 'invalid_grant' || err.googleCode === 'admin_policy_enforced') throw await broken(c);
    throw fail('Google did not answer. Please try again in a few minutes.', 503);
  }
  for (const k of cache.keys()) if (k.startsWith(`${c._id}#`)) cache.delete(k);
  cache.set(key, { token: out.access_token, until: Date.now() + Number(out.expires_in || 0) * 1000 - EARLY_MS });
  await repo.markOk(c._id, c.gen, new Date());
  return out.access_token;
}

/** For something a person asked for. Someone who may not use it gets the same answer as for one that does not exist. */
export async function tokenForUser(user, id) {
  const c = await repo.findById(String(id));
  if (!c || !(await usableBy([c], user)).length) throw fail('You cannot use this Google account.', 404);
  return tokenFor(c._id);
}
