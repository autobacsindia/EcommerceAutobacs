/**
 * Admins and HR may clock in, take breaks and clock out like anyone, but attendance
 * never chases them (owner: admins 2026-12, HR 2027-01-02): no alarm on their phone, no
 * "you haven't clocked in" / "forgot to clock out?" push, no "you did not clock out
 * yesterday", and no head is told about an alarm of theirs. Someone who wants their own
 * reminders can switch them on (notify/alertChoices.js, `alerts.clock`).
 *
 * It follows the linked LOGIN: role 'admin', or active staff of the HR team. A handful
 * of rows, read once per run.
 */
import userRepository from '../../../repositories/userRepository.js';
import { STAFF_TEAMS } from '../../../config/staff.js';

/** Login ids of every admin and HR person. */
export async function officeUserIds() {
  const rows = await Promise.all([userRepository.findAdmins(), userRepository.findActiveStaff(STAFF_TEAMS.HR)]);
  return new Set(rows.flat().map((u) => String(u._id)));
}

/** Is this profile linked to an admin or HR login? */
export const isOffice = (employee, office) => !!employee?.user && office.has(String(employee.user));

/** May attendance remind this person about their own clock-in? */
export const getsReminders = (employee, office) => !isOffice(employee, office) || employee.alerts?.clock === true;
