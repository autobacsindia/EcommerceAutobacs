/**
 * Team calendar: who in my scope is on APPROVED leave, and which days are
 * holidays, over a week or a month — so people avoid planning clashing leave.
 *
 * Privacy: each entry is name + team + date + half/full. The leave TYPE goes only to
 * the person, their head or manager, and HR; a teammate gets "Away". The
 * leave REASON, document and decision notes are never read (the repository
 * does not even project them).
 */
import AppError from '../../../utils/AppError.js';
import teamOverviewRepository from '../../../repositories/hr/teamOverviewRepository.js';
import { isValidDate, daysBetween, eachDate } from '../leave/calendar.js';
import { teamScope, isManaged } from './scope.js';
import { loadFacts } from './facts.js';
import { holidaysFor } from './rules.js';

export const MAX_SPAN_DAYS = 62;
export const MAX_SCOPE = 2000;

const fail = (message, status) => new AppError(message, status, { expose: true });

const seesLeaveType = (actor, role, self, e) => (!!self && String(self._id) === String(e._id)) || isManaged(actor, role, e);

export async function teamCalendar(actor, { from, to, team } = {}) {
  if (!isValidDate(from) || !isValidDate(to) || to < from) throw fail('from/to must be YYYY-MM-DD with from ≤ to', 400);
  if (daysBetween(from, to) + 1 > MAX_SPAN_DAYS) throw fail(`Pick at most ${MAX_SPAN_DAYS} days`, 400);

  const { query, role, self } = await teamScope(actor, 'calendar', { team });
  const rows = await teamOverviewRepository.employees(query, MAX_SCOPE);
  const truncated = rows.length > MAX_SCOPE;
  const employees = truncated ? rows.slice(0, MAX_SCOPE) : rows;
  const dates = eachDate(from, to);
  const facts = await loadFacts(employees, dates, { punches: false });

  const typeIds = [...new Set(facts.leaveRequests.map((r) => String(r.leaveType)))];
  const types = new Map((typeIds.length ? await teamOverviewRepository.leaveTypeNames(typeIds) : [])
    .map((t) => [String(t._id), t.name]));
  const byId = new Map(employees.map((e) => [String(e._id), e]));

  const leave = [];
  for (const r of facts.leaveRequests) {
    const e = byId.get(String(r.employee));
    if (!e) continue;
    for (const d of r.days || []) {
      if (d.date < from || d.date > to) continue;
      leave.push({
        employeeId: String(e._id),
        name: e.name,
        team: e.team || '',
        date: d.date,
        half: d.halves === 1,
        leaveType: seesLeaveType(actor, role, self, e) ? types.get(String(r.leaveType)) || 'Leave' : 'Away',
        me: !!self && String(self._id) === String(e._id),
      });
    }
  }
  leave.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));

  // HR sees every company holiday; others the ones that apply to their own sites.
  const holidays = role === 'hr'
    ? facts.holidays.map((h) => ({ date: h.date, name: h.name, allSites: !h.sites?.length }))
    : [...holidaysFor(facts.holidays, self?.workSites || [])].map(([date, name]) => ({ date, name, allSites: true }));

  return {
    from, to, scope: role, teamSize: employees.length, truncated, holidays, leave,
  };
}
