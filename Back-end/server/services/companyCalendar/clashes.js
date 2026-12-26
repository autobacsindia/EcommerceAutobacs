/**
 * "This clashes with…": the holiday and the people already away on a chosen date, shown while
 * somebody fills in the form. Only a note, saving is never blocked. It says "away" and never
 * why, and only about people the caller may invite (readAudience). "Everyone" is not listed:
 * somebody is nearly always away.
 */
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import teamOverviewRepository from '../../repositories/hr/teamOverviewRepository.js';
import { SPAN_DAYS_MAX } from '../../config/companyCalendar.js';
import { CURRENT } from '../hr/team/scope.js';
import { MAX_SCOPE } from '../hr/team/calendar.js';
import { addDays, isValidDate as isDay } from '../hr/leave/calendar.js';
import { fail, idOf, kindsFor } from './access.js';
import { readAudience } from './people.js';

export async function clashesFor(actor, { kind, day, endDay, audience } = {}) {
  if (!kindsFor(actor).includes(kind)) throw fail('You cannot add this kind of event.', 403);
  const last = endDay || day;
  if (!isDay(day) || !isDay(last) || last < day || last > addDays(day, SPAN_DAYS_MAX)) throw fail('Pick a real date.');
  const to = await readAudience(actor, kind, audience);
  const holidays = (await holidayRepository.inRange(day, last)).filter((h) => !h.sites?.length).map((h) => ({ day: h.date, name: h.name }));
  if (to.mode === 'all') return { holidays, away: [] };
  const who = to.mode === 'teams' ? { team: { $in: to.teams } } : { user: { $in: to.people.map((p) => p.user) } };
  const people = (await teamOverviewRepository.employees({ status: { $in: [...CURRENT] }, ...who }, MAX_SCOPE)).slice(0, MAX_SCOPE);
  if (!people.length) return { holidays, away: [] };
  const ids = people.map((e) => e._id);
  const [leave, duty] = await Promise.all([teamOverviewRepository.approvedLeave(ids, day, last), teamOverviewRepository.approvedAway(ids, day, last)]);
  const away = new Set();
  for (const r of [...leave, ...duty.filter((x) => x.kind !== 'work_from_home')]) if ((r.days || []).some((d) => d.date >= day && d.date <= last)) away.add(idOf(r.employee));
  return { holidays, away: people.filter((e) => away.has(idOf(e._id))).map((e) => e.name) };
}
