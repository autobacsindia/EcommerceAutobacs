/**
 * On which days someone was employed. Pure. The one rule for attendance, payroll and
 * leave: from `joinDate` to `exitDate`, without the gaps of someone who left and came back.
 */
import { addDays, monthDates } from './time.js';

export const inGap = ({ gaps } = {}, date) => (gaps || []).some((g) => g.from <= date && date <= g.to);

export const isEmployedOn = (employee, date) => (!employee?.joinDate || date >= employee.joinDate)
  && (!employee?.exitDate || date <= employee.exitDate) && !inGap(employee, date);

export const notEmployedDays = (month, employee) => monthDates(month).filter((d) => !isEmployedOn(employee, d)).length;

/** The day leave is counted from: when they last came (back). */
export const countedFrom = (employee) => {
  const last = (employee?.gaps || []).at(-1);
  return last ? addDays(last.to, 1) : employee?.joinDate || null;
};
