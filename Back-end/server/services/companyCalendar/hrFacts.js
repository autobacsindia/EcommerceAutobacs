/**
 * HR's own records, as calendar items: holidays, who is away, home days, the salary date. Read
 * live every time, so there is no copy to fall out of step. Changed only through HR's services.
 *
 * What one person learns about another is decided here (owner, 2026-12-26):
 *   the person themself      the leave type
 *   HR and admin             the leave type
 *   their head / manager     "On leave" / "On duty" (the type is on the approvals page)
 *   a teammate               "Away" or "Working from home", nothing else
 * No reason, place, document, note or salary amount is even read. A teammate's item has a
 * neutral key, so the kind of absence cannot be told from the address either.
 */
import teamOverviewRepository from '../../repositories/hr/teamOverviewRepository.js';
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import { isHrOrAdmin } from '../../middleware/hrAuth.js';
import { isManaged, teamScope } from '../hr/team/scope.js';
import { MAX_SCOPE } from '../hr/team/calendar.js';
import { salaryDatesIn } from '../hr/salaryDate.js';
import { addDays } from '../salesCalendar/when.js';
import { assertStaff, fail, idOf } from './access.js';

const base = (category, over) => ({ kind: 'hr', category, time: null, endTime: null, half: false, mine: false, can: { edit: false }, ...over });

export async function holidayItems(actor, { from, to }) {
  const all = isHrOrAdmin(actor);
  const [rows, self] = await Promise.all([holidayRepository.allInRange(from, to), all ? null : employeeRepository.findByUser(actor._id)]);
  const mySites = new Set((self?.workSites || []).map(String));
  return rows.filter((h) => all || !h.sites?.length || h.sites.some((s) => mySites.has(String(s)))).map((h) => base(h.kind === 'work_from_home' ? 'home' : 'holiday', {
    key: `holiday:${idOf(h._id)}`, id: idOf(h._id), title: h.name, day: h.date, endDay: h.date, optional: !!h.optional, can: { edit: all }, ...(h.kind === 'work_from_home' ? { everyone: true } : {}),
    ...(all ? { sites: (h.sites || []).map(String), updatedAt: h.updatedAt } : {}),
  }));
}

/** GET /holidays?year=: the same holidays, for a whole year at once. */
export async function holidaysOf(actor, year) {
  assertStaff(actor);
  if (!/^20\d\d$/.test(year ?? '')) throw fail('Pick a year.');
  return (await holidayItems(actor, { from: `${year}-01-01`, to: `${year}-12-31` })).filter((h) => h.category === 'holiday').map(({ day, title, optional }) => ({ day, name: title, optional }));
}

export async function salaryItems(actor, { from, to }) {
  return (await salaryDatesIn(from, to)).map((s) => base('salary', {
    key: `salary:${s.month}`, id: s.month, title: 'Salary date', day: s.date, endDay: s.date, can: { edit: isHrOrAdmin(actor) }, ...(isHrOrAdmin(actor) ? { chosen: s.chosen, usual: s.usual } : {}),
  }));
}

/** Days next to each other become one item: [{ day, endDay, half }]. */
export function runs(days) {
  const out = [];
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    const last = out[out.length - 1];
    if (last && !last.half && !d.half && addDays(last.endDay, 1) === d.date) last.endDay = d.date;
    else out.push({ day: d.date, endDay: d.date, half: d.half });
  }
  return out;
}

export async function awayItems(actor, { from, to }) {
  let scope;
  try {
    scope = await teamScope(actor, 'calendar');
  } catch (err) {
    if (err?.statusCode === 404) return { items: [] }; // no HR profile yet: holidays and events still show
    throw err;
  }
  const { query, role, self } = scope;
  const people = await teamOverviewRepository.employees(query, MAX_SCOPE);
  const capped = people.length > MAX_SCOPE ? ['away'] : [];
  const byId = new Map(people.slice(0, MAX_SCOPE).map((e) => [idOf(e._id), e]));
  const ids = [...byId.values()].map((e) => e._id);
  if (!ids.length) return { items: [], capped };
  const [leave, away] = await Promise.all([teamOverviewRepository.approvedLeave(ids, from, to), teamOverviewRepository.approvedAway(ids, from, to)]);
  const seesType = (e) => role === 'hr' || idOf(e._id) === idOf(self?._id);
  const typeIds = [...new Set(leave.filter((r) => seesType(byId.get(idOf(r.employee)))).map((r) => String(r.leaveType)))];
  const types = new Map((typeIds.length ? await teamOverviewRepository.leaveTypeNames(typeIds) : []).map((t) => [idOf(t._id), t.name]));

  // One bucket per person and wording: a teammate's half day of leave and half day on duty are one "Away".
  const buckets = new Map();
  const put = (e, r, category, words, days) => {
    const mine = idOf(e._id) === idOf(self?._id);
    const known = mine || isManaged(actor, role, e);
    const key = known ? `${category}:${idOf(r._id)}` : `${category}:${idOf(e._id)}`;
    if (!buckets.has(key)) buckets.set(key, { key, e, mine, known, id: known ? idOf(r._id) : '', category, words: known ? words : category === 'home' ? 'Working from home' : 'Away', days: new Map() });
    const b = buckets.get(key);
    for (const d of days) if (d.date >= from && d.date <= to) b.days.set(d.date, { date: d.date, half: d.half && !b.days.has(d.date) });
  };
  for (const r of leave) {
    const e = byId.get(idOf(r.employee));
    put(e, r, 'leave', seesType(e) ? types.get(String(r.leaveType)) || 'On leave' : 'On leave', (r.days || []).map((d) => ({ date: d.date, half: d.halves === 1 })));
  }
  for (const r of away) {
    const home = r.kind === 'work_from_home';
    put(byId.get(idOf(r.employee)), r, home ? 'home' : 'leave', home ? 'Working from home' : 'On duty', (r.days || []).map((d) => ({ date: d.date, half: d.session !== 'full' })));
  }
  const items = [...buckets.values()].flatMap((b) => runs(b.days.values()).map((run) => base(b.category, {
    key: `${b.key}:${run.day}`, id: b.id, day: run.day, endDay: run.endDay, half: run.half, mine: b.mine,
    title: `${b.mine ? 'Me' : b.e.name}: ${b.words}${run.half ? ' (half day)' : ''}`, person: b.mine ? 'Me' : b.e.name,
    ...(b.known && role === 'hr' ? { employeeId: idOf(b.e._id) } : {}),
  })));
  return { items, capped };
}
