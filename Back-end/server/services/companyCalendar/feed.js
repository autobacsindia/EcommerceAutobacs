/**
 * GET /staff/company-calendar: everything with a date that this person may see, at most six
 * weeks, from every record that has one. Read only.
 *
 *   company   models/CompanyEvent.js                        scope: access.js
 *   holidays, salary, away    HR's records                  what each may know: hrFacts.js
 *   sales     the sales calendar, exactly as it answers     GTM, Marketing, admin
 *   tasks     the viewer's own open tasks (inside `sales` for those who have it)
 *
 * A source that fails is named in `missing` and the rest still shows.
 */
import repo from '../../repositories/companyEventRepository.js';
import { EVENTS_CAP, INVITE_KINDS } from '../../config/companyCalendar.js';
import { isAdminUser, isHrOrAdmin, isHrUser } from '../../middleware/hrAuth.js';
import { calendarRole } from '../salesCalendar/access.js';
import { byWhen, calendarFeed, taskItems } from '../salesCalendar/feed.js';
import { readRange, todayIST } from '../salesCalendar/when.js';
import { assertStaff, fail, idOf, isHeadUser, kindsFor, scopeQuery, teamOf } from './access.js';
import { shapeOccurrence } from './events.js';
import { calendarsOf, mayMakeCalendar } from './calendars.js';
import { awayItems, holidayItems, salaryItems } from './hrFacts.js';
import { occurrences } from './occurrences.js';

async function companyItems(actor, range) {
  const rows = await repo.inRange(range.from, range.to, scopeQuery(actor), EVENTS_CAP + 1);
  return {
    items: rows.slice(0, EVENTS_CAP).flatMap((e) => occurrences(e, range.from, range.to).map((o) => shapeOccurrence(e, o, actor))),
    capped: rows.length > EVENTS_CAP ? ['company'] : [],
  };
}
async function salesItems(actor, range) {
  const { items, missing, capped } = await calendarFeed(actor, range);
  return { items: items.map((i) => ({ ...i, endDay: i.day })), missing, capped };
}
async function ownTasks(actor, range, now) {
  return { items: (await taskItems(actor, range, now)).map((i) => ({ ...i, endDay: i.day })) };
}

export async function companyFeed(actor, params = {}) {
  assertStaff(actor);
  const range = readRange(params.from, params.to);
  const now = new Date();
  let calendars = [];
  const sources = {
    company: companyItems(actor, range),
    calendars: calendarsOf(actor).then((list) => { calendars = list; return { items: [] }; }),
    holidays: holidayItems(actor, range).then((items) => ({ items })),
    salary: salaryItems(actor, range).then((items) => ({ items })),
    away: awayItems(actor, range),
    ...(calendarRole(actor) ? { sales: salesItems(actor, range) } : { tasks: ownTasks(actor, range, now) }),
  };
  const names = Object.keys(sources);
  const results = await Promise.allSettled(Object.values(sources));
  const [items, missing, capped] = [[], [], []];
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.error(`[CompanyCalendar] reading ${names[i]} failed:`, r.reason?.message);
      missing.push(names[i]);
      return;
    }
    items.push(...r.value.items);
    missing.push(...(r.value.missing || []));
    capped.push(...(r.value.capped || []));
  });
  if (results.every((r) => r.status === 'rejected')) throw fail('Could not load the calendar. Try again.', 503);
  // An admin only oversees: nothing on this calendar is late on them.
  if (isAdminUser(actor)) for (const it of items) if (it.late) it.late = false;
  return {
    ...range, today: todayIST(now), items: items.sort(byWhen), calendars, missing, capped,
    you: {
      id: idOf(actor._id), name: actor.name || '', team: teamOf(actor),
      role: isAdminUser(actor) ? 'admin' : isHrUser(actor) ? 'hr' : isHeadUser(actor) ? 'head' : 'employee',
      // `invite`: for colleagues picked by name. Apart from canAdd, which older apps read as "for my whole team".
      canAdd: kindsFor(actor), invite: [...INVITE_KINDS], canShare: mayMakeCalendar(actor), hr: isHrOrAdmin(actor), sales: !!calendarRole(actor),
    },
  };
}
