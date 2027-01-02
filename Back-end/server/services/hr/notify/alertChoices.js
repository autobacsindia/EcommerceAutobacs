/**
 * Which optional notifications an admin or HR person gets on their phone.
 *
 *   clock  their own clock-in / clock-out reminders and alarms       off at first
 *   team   anyone in the company who did not answer an alarm         off at first
 *   tasks  a task given to them, or a mention                        on at first
 *   news   announcements                                             on at first
 *
 * Not a choice, always sent: a request waiting for their answer, the answer to their own
 * request, a corrected day, a payslip, calendar. What is switched off stays in the app's
 * list; only the phone stays quiet.
 *
 * An admin sets anybody's (admins and HR); HR their own.
 */
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import { isAdminUser } from '../../../middleware/hrAuth.js';
import { recordHrAudit, diffFields } from '../audit.js';
import { fail } from '../attendance/errors.js';
import { isOffice, officeUserIds } from '../attendance/adminExempt.js';

const DEFAULTS = Object.freeze({
  clock: false, team: false, tasks: true, news: true,
});
const CHOICE_OF = Object.freeze({ task_assigned: 'tasks', task_mentioned: 'tasks', announcement: 'news' });

export const choicesOf = (employee) => Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, employee?.alerts?.[k] ?? v]));

/** Has this person switched off the phone alert for this kind? */
export async function isMuted(employee, type) {
  const key = CHOICE_OF[type];
  // Asked only when something is off, and only while they are an admin or HR.
  return !!key && !choicesOf(employee)[key] && isOffice(employee, await officeUserIds());
}

async function mayChoose(actor, employee) {
  const own = String(employee.user || '') === String(actor._id);
  if (!isAdminUser(actor) && !own) throw fail("Only an administrator can change someone else's notifications.", 403);
  if (!isOffice(employee, await officeUserIds())) throw fail('These choices are for Admins and HR. Everyone else follows the company settings.', 409);
}

export async function getChoices(actor, employee) {
  await mayChoose(actor, employee);
  return choicesOf(employee);
}

export async function setChoices(actor, employee, input = {}, req = null) {
  await mayChoose(actor, employee);
  const before = choicesOf(employee);
  const next = { ...before };
  for (const k of Object.keys(DEFAULTS)) {
    if (input[k] === undefined) continue;
    if (typeof input[k] !== 'boolean') throw fail(`${k} must be true or false`, 400);
    next[k] = input[k];
  }
  const changes = diffFields(before, next);
  if (!changes.length) return before;
  await employeeRepository.setAlerts(employee._id, next);
  await recordHrAudit({
    action: 'employee.alerts', entity: 'EmployeeProfile', entityId: employee._id, subject: employee._id, actor, req,
    changes: changes.map((c) => ({ ...c, field: `alerts.${c.field}` })),
  });
  return next;
}
