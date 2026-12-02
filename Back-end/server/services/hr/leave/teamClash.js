/**
 * Team leave clash (owner rule, 2026-12-02): two people of the SAME team may
 * not be off on the same day without management (admin) approval.
 *
 * A clash = another non-exited member of the employee's team (EmployeeProfile
 * `team`) holds a LIVE leave request (pending_head, pending_hr or approved)
 * whose charged `days` share at least one date with this request's charged
 * days. Half days count: any leave on the same date is "off that day". Weekly
 * offs and holidays never clash because they are not in the charged `days`
 * snapshot. No team, or a team of one → never a clash.
 *
 * The clash is decided HERE, on the server, from stored rows — never from the
 * client. It is evaluated at apply (to route the request), again inside every
 * approval transaction (race-safe: pending requests count, so two people who
 * applied at the same moment see each other at approval), and live on reads
 * (so management sees when a teammate's leave was later rejected/cancelled).
 */
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import leaveRequestRepository from '../../../repositories/hr/leaveRequestRepository.js';
import { EMPLOYEE_STATUSES } from '../../../config/hr.js';

/** Statuses of a teammate whose leave still counts. */
const ACTIVE_EMPLOYEE = EMPLOYEE_STATUSES.filter((s) => s !== 'exited');
/** Teammates / requests read per evaluation. Teams are tens of people; a cap keeps any read bounded. */
const MAX_TEAMMATES = 500;
const MAX_REQUESTS = 1000;
/** Rows kept on the request snapshot (the UI shows a handful of names). */
export const MAX_CLASH_ROWS = 10;

const datesOf = (days) => (days || []).map((d) => d.date);

/**
 * Batch evaluation. `items`: [{ key, requestId?, employeeId, team, dates: string[] }].
 * Returns Map<key, Clash[]> where Clash = { request, number, employee, name, status, dates }.
 * Three bounded reads for the whole batch, never one per item.
 */
export async function findTeamClashes(items, { session = null } = {}) {
  const out = new Map(items.map((i) => [i.key, []]));
  const usable = items.filter((i) => i.team && i.dates?.length);
  if (!usable.length) return out;

  const teams = [...new Set(usable.map((i) => i.team))];
  const mates = await employeeRepository.findTeamMembers(teams, ACTIVE_EMPLOYEE, MAX_TEAMMATES, session);
  if (mates.length < 2) return out;
  const mateById = new Map(mates.map((m) => [String(m._id), m]));

  let min = usable[0].dates[0];
  let max = min;
  for (const i of usable) {
    for (const d of i.dates) { if (d < min) min = d; if (d > max) max = d; }
  }
  const rows = await leaveRequestRepository.findLiveInRange(mates.map((m) => m._id), min, max, MAX_REQUESTS, session);

  for (const item of usable) {
    const want = new Set(item.dates);
    const list = out.get(item.key);
    for (const r of rows) {
      const mate = mateById.get(String(r.employee));
      if (!mate || mate.team !== item.team) continue;
      if (String(r.employee) === String(item.employeeId)) continue; // own requests: the overlap rule handles those
      if (item.requestId && String(r._id) === String(item.requestId)) continue;
      const shared = datesOf(r.days).filter((d) => want.has(d));
      if (!shared.length) continue;
      list.push({
        request: r._id, number: r.number, employee: r.employee, name: mate.name, status: r.status, dates: shared,
      });
    }
    list.sort((a, b) => (a.dates[0] < b.dates[0] ? -1 : a.dates[0] > b.dates[0] ? 1 : a.name.localeCompare(b.name)));
  }
  return out;
}

/** One request/employee. */
export async function teamClashesFor({ employee, dates, requestId = null }, { session = null } = {}) {
  const map = await findTeamClashes([{
    key: 'one', requestId, employeeId: employee._id, team: employee.team, dates,
  }], { session });
  return map.get('one');
}

/** Stored snapshot (bounded) of a clash list. */
export const clashSnapshot = (team, clashes, at = new Date()) => ({
  team,
  at,
  with: clashes.slice(0, MAX_CLASH_ROWS).map((c) => ({
    request: c.request, number: c.number, employee: c.employee, name: c.name, dates: c.dates.slice(0, 62),
  })),
});

/** API shape of a live clash list (no reasons, no documents: name + dates + state only). */
export const shapeClashes = (clashes) => clashes.slice(0, MAX_CLASH_ROWS).map((c) => ({
  requestId: String(c.request),
  number: c.number,
  name: c.name,
  status: c.status,
  dates: c.dates,
}));
