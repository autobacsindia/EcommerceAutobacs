/**
 * Which shift someone works on a day, and whether they need to clock in. Pure.
 *
 * Both are kept by date (EmployeeProfile.shiftChanges and noClock, HrShift.earlier), so a
 * change made today never alters a day already worked, even when that day is recalculated
 * later for a correction.
 */
const idOf = (x) => (x == null ? '' : String(x));

/** The shift id on `date`, '' = the company hours. */
export function shiftIdOn(employee, date) {
  let id = employee?.shift;
  for (const c of employee?.shiftChanges || []) if (c.from <= date) id = c.shift;
  return idOf(id);
}

/** Every shift id this person has or will have ('' = the company hours). */
export const shiftIdsOf = (employee) => [...new Set([employee?.shift, ...(employee?.shiftChanges || []).map((c) => c.shift)].map(idOf))];

/** The shift with the times it had on `date`. */
export function shiftAsOf(shift, date) {
  const old = (shift.earlier || []).find((e) => date < e.until);
  return old ? { ...shift, ...old } : shift;
}

export const noClockOn = (employee, date) => (employee?.noClock || []).some((p) => p.from <= date && (!p.to || date <= p.to));

/** Clocking in is not needed from `today` on. Days before it are left alone. */
export const stopClocking = (periods, today) => (isClockFree(periods) ? periods : [...(periods || []), { from: today, to: null }]);
/** Needed again from tomorrow: today may already be half over. */
export const startClocking = (periods, today) => (periods || []).map((p) => (p.to ? p : { from: p.from, to: today }));
export const isClockFree = (periods) => (periods || []).some((p) => !p.to);

/** The dated changes with this shift from `from` on, or null when that is already the plan. */
export function changeShiftFrom(employee, shift, from) {
  const later = (employee.shiftChanges || []).some((c) => c.from > from);
  if (!later && shiftIdOn(employee, from) === idOf(shift)) return null;
  return [...(employee.shiftChanges || []).filter((c) => c.from < from), { from, shift: shift || null }];
}
