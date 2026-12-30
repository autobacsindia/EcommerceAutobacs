/**
 * Take the automatic clock-out off a day because HR entered the real one
 * (dayRules.fitHrPunch decided it gives way). The row is kept, marked
 * 'rejected' with who and why, and audit-logged: nothing is deleted. Its fixed
 * clientPunchId stays taken, so the auto-close job can't add it again.
 * Runs inside the caller's transaction, before the day is recomputed.
 */
import attendancePunchRepository from '../../../repositories/hr/attendancePunchRepository.js';
import { recordHrAudit } from '../audit.js';
import { fail } from './errors.js';

export async function replaceAutoClose(auto, { at, actor, req = null, session }) {
  const row = await attendancePunchRepository.decide(auto._id, 'accepted', {
    status: 'rejected', reviewedBy: actor._id, reviewedAt: new Date(), reviewNote: 'Automatic clock-out replaced by the real time',
  }, session);
  if (!row) throw fail('This day changed meanwhile. Reload and try again.', 409);
  await recordHrAudit({
    action: 'punch.auto_close_replaced', entity: 'AttendancePunch', entityId: row._id, subject: row.employee, actor, req, session,
    changes: [{ field: 'out', from: new Date(auto.at).toISOString(), to: new Date(at).toISOString() }],
  });
}
