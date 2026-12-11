/**
 * Admins may clock in, take breaks and clock out like anyone (nothing is
 * taken away), but attendance never chases them: no alarm on their phone, no
 * "you haven't clocked in" / "forgot to clock out?" push, no "you did not
 * clock out yesterday", and their team head is never told about an alarm.
 *
 * "Admin" = the employee's linked login has role 'admin'. A handful of rows,
 * read once per run (rides the role index).
 */
import userRepository from '../../../repositories/userRepository.js';

export async function adminUserIds() {
  const rows = await userRepository.findAdmins();
  return new Set(rows.map((u) => String(u._id)));
}

/** True when this employee profile is linked to an admin login. */
export function isAdminEmployee(employee, admins) {
  return !!employee?.user && admins.has(String(employee.user));
}
