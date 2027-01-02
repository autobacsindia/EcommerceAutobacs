/**
 * Hiring changes in the HR history (services/hr/audit.js): who, when, what.
 * Applicants are outside people, so their name, email and notes never go in the
 * log: an application is named by its id and the job it is for.
 *
 * Best effort, like the announcement log: the change is already saved, and a
 * missing history row must not turn it into an error the person would retry.
 */
import { recordHrAudit } from './audit.js';

export async function recordCareers(req, action, entity, entityId, changes = []) {
  try {
    await recordHrAudit({ action: `careers.${action}`, entity, entityId, actor: req.user, req, changes });
  } catch (err) {
    console.error(`[careers] history row not saved (${action}): ${err?.message}`);
  }
}
