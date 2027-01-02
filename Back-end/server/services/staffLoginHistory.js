/**
 * A change to somebody's login, written together with its line in the HR history
 * (services/hr/history.js), so neither exists without the other. The line says who,
 * what and why; a password never reaches it, only that there is a new one.
 */
import employeeRepository from '../repositories/hr/employeeRepository.js';
import { recordHrAudit } from './hr/audit.js';
import { withTx } from './hr/attendance/tx.js';
import { tellHrPanels, forgetHrPeople } from '../middleware/hrLive.js';
import { revokeAllRefreshTokens } from '../utils/sessionManager.js';

/**
 * @param {object} o
 * @param {(session) => Promise<object|null>} o.write  the change; null = nothing matched, so nothing is logged
 * @param {boolean} [o.endSessions]  also drop the refresh tokens, once the change is saved
 * @returns {Promise<object|null>} what `write` returned
 */
export async function changeLoginWithHistory({
  actor, userId = null, action, reason = '', changes = [], req = null, endSessions = false, write,
}) {
  const employee = userId ? await employeeRepository.findByUser(userId) : null;
  const saved = await withTx(async (session) => {
    const user = await write(session);
    if (user) {
      await recordHrAudit({
        action, entity: 'User', entityId: user._id, subject: employee?._id ?? null, actor, reason, changes, req, session,
      });
    }
    return user;
  });
  // The write above already refuses every token that is out; this also stops new ones being made.
  if (saved && endSessions) await revokeAllRefreshTokens(saved);
  if (saved) {
    forgetHrPeople(); // who HR and the admins are may just have changed
    void tellHrPanels();
  }
  return saved;
}
