/**
 * One batched load of everything the team views and reminders need for a set
 * of employees and dates: shifts, holidays, approved leave, punches. A fixed
 * number of queries whatever the team size (no per-person reads).
 */
import teamOverviewRepository from '../../../repositories/hr/teamOverviewRepository.js';
import { leaveIndex } from './rules.js';

export async function loadShifts() {
  const rows = await teamOverviewRepository.activeShifts();
  const shifts = new Map(rows.map((s) => [String(s._id), s]));
  return { shifts, defaultShift: rows.find((s) => s.isDefault) || null };
}

/**
 * @param {object[]} employees  lean EmployeeProfile rows
 * @param {string[]} dates      IST dates, ascending
 * @param {{ punches?: boolean }} opts
 */
export async function loadFacts(employees, dates, { punches = true } = {}) {
  const ids = employees.map((e) => e._id);
  const from = dates[0];
  const to = dates[dates.length - 1];
  const [{ shifts, defaultShift }, holidays, leave, punchRows] = await Promise.all([
    loadShifts(),
    teamOverviewRepository.holidays(from, to),
    ids.length ? teamOverviewRepository.approvedLeave(ids, from, to) : [],
    punches && ids.length ? teamOverviewRepository.punchState(ids, dates) : [],
  ]);
  const punchBy = new Map(punchRows.map((p) => [`${p._id.employee}|${p._id.date}`, {
    firstIn: p.firstIn, last: p.last, count: p.count,
  }]));
  return {
    shifts, defaultShift, holidays, leaveRequests: leave, leaveBy: leaveIndex(leave, from, to), punchBy,
  };
}
