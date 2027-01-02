/**
 * Someone who left comes back to the same record, so their history goes on.
 *
 * The days away are kept as a gap (attendance/employment.js): not absent, not paid. Their
 * joining date, old attendance, payslips and the finished exit are not touched, and the
 * month they left in is still paid as before. Their login stays off: access is given back
 * separately (Logins), with a new password.
 *
 * Coming back decides the pay of those months, so none of them may be locked yet.
 */
import exitRepository from '../../../repositories/hr/exitRepository.js';
import { recordHrAudit } from '../audit.js';
import { shapeEmployee } from '../employeeService.js';
import { isValidDate } from '../leave/calendar.js';
import { withTx } from '../attendance/tx.js';
import { addDays, istDate, monthOf } from '../attendance/time.js';
import { fail } from '../attendance/errors.js';
import { assertPayrollOpen } from './exitService.js';

/** POST /hr/employees/:id/rejoin { rejoinDate, reason } */
export async function rejoin(actor, employee, { rejoinDate, reason } = {}, { req = null, now = new Date() } = {}) {
  if (employee.status !== 'exited') throw fail('This person has not left.', 409);
  const today = istDate(now);
  const why = String(reason ?? '').trim().slice(0, 1000);
  if (why.length < 3) throw fail('Say why (at least a few words).', 400);
  if (!isValidDate(rejoinDate)) throw fail('Pick the day they came back', 400);
  if (rejoinDate > today) throw fail('Do this on the day they come back, or after it.', 400);
  const lastDay = employee.exitDate;
  if (!lastDay) throw fail('Their last working day is missing, so the time away cannot be worked out.', 409);
  if (rejoinDate <= lastDay) throw fail(`The day must be after their last working day (${lastDay})`, 400);

  const gap = { from: addDays(lastDay, 1), to: addDays(rejoinDate, -1) };
  const gaps = gap.from <= gap.to ? [...(employee.gaps || []), gap] : employee.gaps;
  const firsts = new Set();
  for (let d = rejoinDate; d <= today; d = addDays(d, 1)) firsts.add(`${monthOf(d)}-01`);

  const saved = await withTx(async (session) => {
    await assertPayrollOpen([...firsts], session);
    const emp = await exitRepository.setEmployeeExitState(
      employee._id, ['exited'], { status: 'active', exitDate: null, ...(gaps ? { gaps } : {}) }, actor._id, session,
    );
    if (!emp) throw fail('This profile changed meanwhile. Reload and try again.', 409);
    await recordHrAudit({
      action: 'employee.rejoined', entity: 'EmployeeProfile', entityId: employee._id, subject: employee._id, actor, req, session, reason: why,
      changes: [{ field: 'status', from: 'exited', to: 'active' }, { field: 'lastDay', from: lastDay, to: null }, { field: 'rejoinDate', from: null, to: rejoinDate }],
    });
    return emp;
  });
  return shapeEmployee(saved);
}
