/**
 * Today dashboard for managers/HR: present / late / on leave / not yet in /
 * clocked out (/ off), counted over EVERYONE in the caller's scope on the
 * server — not over whatever page the client happens to have loaded.
 *
 *   todaySummary  → counts per group
 *   todayPeople   → one group's people, keyset cursor on (name, _id), ≤ 100 a page
 *
 * Scope is capped at MAX_SCOPE people (the company is far smaller); a capped
 * answer says `truncated: true` instead of silently undercounting.
 */
import AppError from '../../../utils/AppError.js';
import teamOverviewRepository from '../../../repositories/hr/teamOverviewRepository.js';
import { istDate, shiftOn } from '../attendance/time.js';
import { noClockOn } from '../attendance/workPlan.js';
import { teamScope } from './scope.js';
import { loadFacts } from './facts.js';
import {
  TODAY_GROUPS, shiftOf, holidaysFor, todayGroup,
} from './rules.js';

export const MAX_SCOPE = 2000;
export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 100;

const fail = (message, status) => new AppError(message, status, { expose: true });

const encodeCursor = (e) => Buffer.from(JSON.stringify({ n: e.name, i: String(e._id) })).toString('base64url');
function decodeCursor(c) {
  try {
    const o = JSON.parse(Buffer.from(String(c), 'base64url').toString('utf8'));
    if (typeof o?.n !== 'string' || !/^[a-f0-9]{24}$/i.test(String(o.i))) throw new Error('bad');
    return o;
  } catch {
    throw fail('Invalid cursor', 400);
  }
}

async function classify(actor, { team } = {}, now = new Date()) {
  const { query } = await teamScope(actor, 'manage', { team });
  const date = istDate(now);
  const rows = await teamOverviewRepository.employees(query, MAX_SCOPE);
  const truncated = rows.length > MAX_SCOPE;
  const employees = truncated ? rows.slice(0, MAX_SCOPE) : rows;
  const ids = employees.map((e) => e._id);
  const [facts, days] = await Promise.all([
    loadFacts(employees, [date]),
    ids.length ? teamOverviewRepository.daysOn(ids, date) : [],
  ]);
  const dayBy = new Map(days.map((d) => [String(d.employee), d]));
  const people = employees.map((e) => {
    const id = String(e._id);
    const shift = shiftOn(date, shiftOf(e, facts.shifts, facts.defaultShift, date));
    const punch = facts.punchBy.get(`${id}|${date}`) || null;
    const g = todayGroup({
      date,
      shift,
      holidayDates: holidaysFor(facts.holidays, e.workSites),
      leaveHalves: facts.leaveBy.get(`${id}|${date}`)?.halves || 0,
      punch,
      day: dayBy.get(id) || null,
      noClock: noClockOn(e, date),
    });
    return {
      e, ...g, firstIn: punch?.firstIn || null, shift, workFromHome: !!dayBy.get(id)?.workFromHome,
    };
  });
  return { date, truncated, people };
}

export async function todaySummary(actor, { team } = {}, now = new Date()) {
  const { date, truncated, people } = await classify(actor, { team }, now);
  const counts = Object.fromEntries(TODAY_GROUPS.map((g) => [g, 0]));
  for (const p of people) {
    counts[p.group] += 1;
    if (p.late) counts.late += 1;
  }
  return {
    date, total: people.length, counts, truncated,
  };
}

export async function todayPeople(actor, {
  group, team, cursor, limit,
} = {}, now = new Date()) {
  if (!TODAY_GROUPS.includes(group)) throw fail(`group must be one of: ${TODAY_GROUPS.join(', ')}`, 400);
  const size = Math.min(PAGE_MAX, Math.max(1, Number.parseInt(limit, 10) || PAGE_DEFAULT));
  const after = cursor ? decodeCursor(cursor) : null;
  const { date, truncated, people } = await classify(actor, { team }, now);
  const inGroup = people.filter((p) => (group === 'late' ? p.late : p.group === group));
  // `people` is already in (name, _id) order — the same order as the cursor.
  const start = after
    ? inGroup.findIndex((p) => p.e.name > after.n || (p.e.name === after.n && String(p.e._id) > after.i))
    : 0;
  const rest = start < 0 ? [] : inGroup.slice(start);
  const page = rest.slice(0, size);
  return {
    date,
    group,
    truncated,
    items: page.map((p) => ({
      id: String(p.e._id),
      name: p.e.name,
      employeeCode: p.e.employeeCode,
      team: p.e.team || '',
      designation: p.e.designation || '',
      status: p.group,
      off: p.off || null,
      late: p.late,
      lateMinutes: p.lateMinutes,
      workFromHome: p.workFromHome,
      firstIn: p.firstIn,
      shift: { start: p.shift.start, end: p.shift.end },
    })),
    nextCursor: rest.length > size ? encodeCursor(page[page.length - 1].e) : null,
  };
}
