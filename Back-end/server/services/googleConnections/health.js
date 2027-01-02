/**
 * Tries every connected account a few times a day, so a pass Google has cancelled is found by
 * us and not by a customer whose invitation never came. Using a pass also keeps it alive:
 * Google drops one that is not used for six months.
 */
import repo from '../../repositories/googleConnectionRepository.js';
import { STALE_MS, googleClient } from '../../config/googleConnections.js';
import { alertStale } from './alerts.js';
import { tokenFor } from './tokens.js';

export async function checkGoogleConnections(now = Date.now()) {
  const out = { ok: 0, failed: 0 };
  const list = await repo.list({ status: 'connected' });
  for (const c of list) {
    try {
      if (!googleClient()) throw new Error('Google is not set up on the server');
      await tokenFor(c._id, { fresh: true });
      out.ok += 1;
    } catch {
      out.failed += 1;
      // A refused pass has told the admins already and is no longer 'connected'.
      const still = await repo.findById(c._id);
      if (still?.status === 'connected' && now - new Date(still.lastOkAt || 0).getTime() > STALE_MS) await alertStale(still);
    }
  }
  return out;
}
