/**
 * POST /staff/company-calendar/availability { kind, audience, from, to, length?, ignore? }: when
 * the people somebody may invite are busy or away, and the first times that suit all of them.
 * It says "busy" and "away" and nothing else: not what, not with whom, not why. Only for people
 * the caller may put on such an event (readAudience).
 */
import repo from '../../repositories/companyEventRepository.js';
import salesRepo from '../../repositories/calendarEventRepository.js';
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import teamOverviewRepository from '../../repositories/hr/teamOverviewRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { AVAILABILITY_DAYS_MAX, BUSY_KINDS, EVENTS_CAP, PEOPLE_MAX, PERSONAL, SUGGEST_MAX, SUGGEST_PER_DAY } from '../../config/companyCalendar.js';
import { officeHoursOn } from '../../config/officeHours.js';
import { MAX_SCOPE } from '../hr/team/calendar.js';
import { CURRENT } from '../hr/team/scope.js';
import { addDays, daysBetween, readDay, timeIST, todayIST } from '../salesCalendar/when.js';
import { fail, idOf, isInvited, kindsFor, same, teamOf } from './access.js';
import { occurrences, weekday } from './occurrences.js';
import { readAudience } from './people.js';
import { replyFor } from './replies.js';

const DAY_END = 24 * 60;
/** An event with no end counts as half an hour, as it is drawn. */
const USUAL_MIN = 30;
const STEP_MIN = 30;
const min = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const clock = (m) => (m >= DAY_END ? '23:59' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

/** One timed thing as blocks, one per day it touches. */
function blocks({ day, endDay = day, startTime, endTime }) {
  return Array.from({ length: daysBetween(day, endDay) + 1 }, (_, n) => {
    const start = n === 0 ? min(startTime) : 0;
    const end = addDays(day, n) !== endDay ? DAY_END : endTime ? min(endTime) : start + USUAL_MIN;
    return { day: addDays(day, n), start, end: Math.min(Math.max(end, start + 1), DAY_END) };
  });
}
/** Touching blocks become one, so nobody can count somebody's meetings. */
function merge(list) {
  const out = [];
  for (const b of [...list].sort((a, z) => a.day.localeCompare(z.day) || a.start - z.start)) {
    const last = out[out.length - 1];
    if (last && last.day === b.day && b.start <= last.end) last.end = Math.max(last.end, b.end);
    else out.push({ ...b });
  }
  return out;
}

/** The first times in office hours, on working days, when nobody is busy or away. */
export function freeTimes({ people, days, closed, length, now }) {
  const [today, nowMin] = [todayIST(now), min(timeIST(now))];
  const out = [];
  for (const day of days) {
    if (day < today || weekday(day) === 0 || closed.has(day) || people.some((p) => p.away.some((a) => a.day === day))) continue;
    const busy = people.flatMap((p) => p.busy.filter((b) => b.day === day));
    const office = officeHoursOn(day);
    let found = 0;
    for (let at = office.startMinute; at + length <= office.endMinute && found < SUGGEST_PER_DAY; at += STEP_MIN) {
      if ((day === today && at <= nowMin) || busy.some((b) => b.start < at + length && b.end > at)) continue;
      out.push({ day, start: clock(at), end: clock(at + length) });
      if (out.length >= SUGGEST_MAX) return out;
      found += 1;
      at += Math.ceil(length / STEP_MIN) * STEP_MIN - STEP_MIN; // the next one starts where this one ends
    }
  }
  return out;
}

async function whoIs(to) {
  if (to.mode === 'people') return userRepository.findChatUsersByIds(to.people.map((p) => p.user));
  return (await Promise.all(to.teams.map((t) => userRepository.findActiveStaff(t)))).flat();
}
async function awayDays(ids, from, to) {
  const staff = await teamOverviewRepository.employees({ status: { $in: [...CURRENT] }, user: { $in: ids } }, MAX_SCOPE);
  const userOf = new Map(staff.map((s) => [idOf(s._id), idOf(s.user)]));
  const employees = staff.map((s) => s._id);
  const [leave, duty] = employees.length ? await Promise.all([teamOverviewRepository.approvedLeave(employees, from, to), teamOverviewRepository.approvedAway(employees, from, to)]) : [[], []];
  const out = new Map();
  const put = (r, day, half) => {
    if (day < from || day > to) return;
    const user = userOf.get(idOf(r.employee));
    if (!out.has(user)) out.set(user, new Map());
    const mine = out.get(user);
    mine.set(day, half && !mine.has(day));
  };
  for (const r of leave) for (const d of r.days || []) put(r, d.date, d.halves === 1);
  for (const r of duty) if (r.kind !== 'work_from_home') for (const d of r.days || []) put(r, d.date, d.session !== 'full');
  return out;
}

export async function availabilityFor(actor, { kind, audience, from, to, length = 60, ignore = '' } = {}, now = new Date()) {
  if (!kindsFor(actor).includes(kind)) throw fail('You cannot add this kind of event.', 403);
  const [first, last] = [readDay(from, 'Pick the days to look at.'), readDay(to, 'Pick the days to look at.')];
  const count = daysBetween(first, last) + 1;
  if (count < 1 || count > AVAILABILITY_DAYS_MAX) throw fail(`Look at 1 to ${AVAILABILITY_DAYS_MAX} days.`);
  if (!Number.isInteger(length) || length < 15 || length > 480) throw fail('Pick a length from 15 minutes to 8 hours.');
  const chosen = await readAudience(actor, kind, audience);
  if (chosen.mode === 'all') throw fail('Pick people or teams.');
  const users = await whoIs(chosen);
  if (users.length > PEOPLE_MAX) throw fail(`That is more than ${PEOPLE_MAX} people. Pick fewer.`);
  const ids = users.map((u) => u._id);

  const [events, sales, holidays, away] = await Promise.all([
    repo.inRange(first, last, {
      kind: { $in: BUSY_KINDS }, free: { $ne: true },
      $or: [{ kind: PERSONAL, createdBy: { $in: ids } }, { 'audience.mode': 'all' }, { 'audience.mode': 'teams', 'audience.teams': { $in: users.map(teamOf).filter(Boolean) } }, { 'audience.mode': 'people', 'audience.people.user': { $in: ids } }],
    }, EVENTS_CAP),
    salesRepo.inRange(first, last, { status: 'open', startTime: { $ne: '' }, 'assignees.user': { $in: ids } }, EVENTS_CAP),
    holidayRepository.inRange(first, last),
    awayDays(ids, first, last),
  ]);
  const dates = events.filter((e) => idOf(e._id) !== ignore).map((e) => [e, occurrences(e, first, last).filter((o) => o.startTime)]);
  const inside = (b) => b.day >= first && b.day <= last;
  const people = users.map((u) => ({
    id: idOf(u._id), name: u.name || 'Someone',
    busy: merge([
      ...dates.flatMap(([e, list]) => (isInvited(u, e) ? list.filter((o) => replyFor(e, o, u._id) !== 'no').flatMap(blocks) : [])),
      ...sales.filter((s) => s.assignees.some((a) => same(a.user, u._id))).flatMap(blocks),
    ].filter(inside)),
    away: [...(away.get(idOf(u._id)) ?? new Map())].map(([day, half]) => ({ day, half })),
  }));
  const closed = holidays.filter((h) => !h.sites?.length).map((h) => ({ day: h.date, name: h.name }));
  const days = Array.from({ length: count }, (_, n) => addDays(first, n));
  return {
    people: people.map((p) => ({ ...p, busy: p.busy.map((b) => ({ day: b.day, start: clock(b.start), end: clock(b.end) })) })),
    closed,
    suggest: people.length ? freeTimes({ people, days, closed: new Set(closed.map((h) => h.day)), length, now }) : [],
  };
}
