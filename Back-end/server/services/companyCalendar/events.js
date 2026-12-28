/**
 * The company calendar's own events: make, open, change, cancel, history. Who may: access.js.
 * Every write is a compare-and-set on `rev` and commits with its history row. Making one is
 * idempotent: its _id comes from the maker and the form's clientId.
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import repo from '../../repositories/companyEventRepository.js';
import { DEFAULT_REMINDER_MIN, DESCRIPTION_MAX, TITLE_MAX } from '../../config/salesCalendar.js';
import {
  CANCEL_NOTE_MAX, COMPANY_KINDS, COMPANY_KIND_LABELS, EXCEPTIONS_MAX, REPEATS, SPAN_DAYS_MAX,
} from '../../config/companyCalendar.js';
import { STAFF_TEAM_LABELS } from '../../config/staff.js';
import { addDays, checkTimes, daysBetween, readDay, readEventDay, readReminder, readTime, todayIST } from '../salesCalendar/when.js';
import { longText, oneLine, oneOf } from '../salesCalendar/text.js';
import { assertStaff, canEdit, canSee, fail, idOf, isInvited, kindsFor, ownerTeamFor, seesPeople } from './access.js';
import { daySpan, hasAnyDate, isRuleDay, nextReminder, occurrences } from './occurrences.js';
import { eventNotice } from './notices.js';
import { readAudience } from './people.js';

const gone = () => fail('This event is no longer on the calendar.', 404);
const HISTORY_PAGE = 50;

function readTitle(raw) {
  const title = oneLine(raw, TITLE_MAX, 'The title');
  if (!title) throw fail('Add a title.');
  return title;
}
function readRev(raw) {
  if (!Number.isInteger(raw) || raw < 0) throw fail('Please reload and try again.');
  return raw;
}
function idFrom(actor, clientId) {
  if (typeof clientId !== 'string' || !/^[\w-]{8,64}$/.test(clientId)) throw fail('Please reload and try again.');
  return new mongoose.Types.ObjectId(crypto.createHash('sha256').update(`${idOf(actor._id)}:${clientId}`).digest('hex').slice(0, 24));
}

/** The rules that need several fields at once. */
function checkWhen(e) {
  const span = daysBetween(e.day, e.endDay);
  if (span < 0) throw fail('The last day is before the first day.');
  if (span >= SPAN_DAYS_MAX) throw fail(`One event can run for at most ${SPAN_DAYS_MAX} days.`);
  if (span === 0) checkTimes(e.startTime, e.endTime);
  else if (!e.startTime !== !e.endTime) throw fail('Over several days, set both a start and an end time, or make it all day.');
  if (!e.repeat) return;
  if (span > 0) throw fail('An event over several days cannot repeat.');
  if (e.repeatUntil && e.repeatUntil < e.day) throw fail('The repeat ends before the event starts.');
  if (!isRuleDay(e, e.day)) throw fail('That day is a Sunday or a holiday. Pick a working day to start on.');
}

/** What everyone who may see the event gets, on the list and when opened. */
function baseShape(e, viewer) {
  const { mode, teams, people } = e.audience;
  return {
    kind: 'company',
    id: idOf(e._id),
    title: e.title,
    category: e.kind,
    repeat: e.repeat,
    rev: e.rev,
    mine: mode === 'people' && isInvited(viewer, e),
    audience: {
      mode, teams, label: mode === 'all' ? 'Everyone' : mode === 'teams' ? teams.map((t) => STAFF_TEAM_LABELS[t]).join(', ') : `${people.length} ${people.length === 1 ? 'person' : 'people'}`,
    },
    can: { edit: canEdit(viewer, e) },
  };
}
export const shapeOccurrence = (e, o, viewer) => ({
  ...baseShape(e, viewer),
  key: `company:${idOf(e._id)}:${o.onDay}`,
  onDay: o.onDay, day: o.day, endDay: o.endDay, time: o.startTime || null, endTime: o.endTime || null, moved: o.moved,
});
export function shapeFull(e, viewer) {
  const base = baseShape(e, viewer);
  return {
    ...base,
    kindLabel: COMPANY_KIND_LABELS[e.kind],
    description: e.description || '',
    day: e.day, endDay: e.endDay, time: e.startTime || null, endTime: e.endTime || null,
    repeatUntil: e.repeatUntil || null,
    exceptions: (e.exceptions || []).map((x) => ({ day: x.day, cancelled: x.cancelled, toDay: x.toDay || null, time: x.startTime || null, endTime: x.endTime || null })),
    audience: { ...base.audience, people: seesPeople(viewer, e) ? e.audience.people.map((p) => ({ id: idOf(p.user), name: p.name || 'Someone' })) : [] },
    reminderMin: e.reminderMin ?? null,
    cancelled: e.status === 'cancelled',
    cancelNote: e.cancelNote || '',
    createdByName: e.createdByName || '',
    updatedByName: e.updatedByName || '',
    updatedAt: e.updatedAt,
  };
}

async function loadVisible(actor, id) {
  assertStaff(actor);
  const e = mongoose.isValidObjectId(id) ? await repo.findById(id) : null;
  if (!e || !canSee(actor, e)) throw gone();
  return e;
}
async function loadEditable(actor, id) {
  const e = await loadVisible(actor, id);
  if (!canEdit(actor, e)) throw fail('You can look at this event but not change it.', 403);
  return e;
}

export const getEvent = async (actor, id) => shapeFull(await loadVisible(actor, id), actor);

const audienceText = (a) => (a.mode === 'all' ? 'Everyone' : a.mode === 'teams' ? a.teams.map((t) => STAFF_TEAM_LABELS[t]).join(', ') : a.people.map((p) => p.name).join(', '));
const LOGGED = ['kind', 'title', 'description', 'day', 'endDay', 'startTime', 'endTime', 'repeat', 'repeatUntil', 'reminderMin'];
/** Before and after, only for what really changed. */
function diff(before, after) {
  const out = LOGGED.filter((f) => (before?.[f] ?? null) !== (after[f] ?? null)).map((field) => ({ field, from: before?.[field] ?? null, to: after[field] ?? null }));
  const [a, b] = [before ? audienceText(before.audience) : null, audienceText(after.audience)];
  const ids = (e) => (e ? `${e.audience.mode}:${e.audience.people.map((p) => idOf(p.user)).sort()}` : '');
  if (a !== b || ids(before) !== ids(after)) out.push({ field: 'audience', from: a, to: b });
  return out;
}
const log = (actor, action, changes, note = '') => ({ action, by: actor._id, byName: actor.name || '', changes, note });

/** POST /events. The same form sent twice → 'duplicate' with the first one. */
export async function createEvent(actor, body = {}) {
  assertStaff(actor);
  const kinds = kindsFor(actor);
  if (!kinds.length) throw fail('Only HR, team heads and admin can add to the company calendar.', 403);
  const _id = idFrom(actor, body.clientId);
  const first = await repo.findById(_id);
  if (first) return { outcome: 'duplicate', event: shapeFull(first, actor) };

  const kind = oneOf(body.kind, COMPANY_KINDS, 'Pick what kind of event it is.');
  if (!kinds.includes(kind)) throw fail('You cannot add this kind of event.', 403);
  const now = new Date();
  const day = readEventDay(body.day, now);
  if (day < todayIST(now)) throw fail('Pick today or a day ahead.');
  const doc = {
    _id, kind, day,
    title: readTitle(body.title),
    description: longText(body.description, DESCRIPTION_MAX, 'The details'),
    endDay: body.endDay ? readEventDay(body.endDay, now) : day,
    startTime: readTime(body.startTime),
    endTime: readTime(body.endTime),
    repeat: oneOf(body.repeat || '', REPEATS, 'Pick how often it repeats.'),
    repeatUntil: body.repeat && body.repeatUntil ? readEventDay(body.repeatUntil, now) : '',
    exceptions: [],
    audience: await readAudience(actor, kind, body.audience),
    ownerTeam: ownerTeamFor(actor, kind),
    reminderMin: body.reminderMin === undefined ? DEFAULT_REMINDER_MIN : readReminder(body.reminderMin),
    createdBy: actor._id,
    createdByName: actor.name || '',
  };
  checkWhen(doc);
  Object.assign(doc, daySpan(doc), nextReminder(doc, now));
  try {
    return { outcome: 'saved', event: shapeFull(await repo.create(doc, log(actor, 'created', diff(null, doc)), eventNotice(actor, null, _id, now)), actor) };
  } catch (err) {
    // The second of two simultaneous taps: the first one's _id is already there.
    const winner = err?.code === 11000 ? await repo.findById(_id) : null;
    if (!winner) throw err;
    return { outcome: 'duplicate', event: shapeFull(winner, actor) };
  }
}

/** Save, or say who won. */
async function save(actor, e, set, entry) {
  const next = { ...e, ...set };
  const saved = await repo.update(e._id, e.rev, {
    ...set, ...daySpan(next), ...nextReminder(next), updatedByName: actor.name || '',
  }, entry, eventNotice(actor, e, e._id));
  if (saved) return { outcome: 'saved', event: shapeFull(saved, actor) };
  return { outcome: 'changed', event: shapeFull(await loadVisible(actor, idOf(e._id)), actor) };
}
const stale = (actor, e, rev) => (rev === e.rev && e.status === 'live' ? null : { outcome: 'changed', event: shapeFull(e, actor) });

const withException = (e, x) => {
  const exceptions = [...(e.exceptions || []).filter((y) => y.day !== x.day), x];
  if (exceptions.length > EXCEPTIONS_MAX) throw fail('Too many dates of this event were changed. Make a new one instead.');
  return exceptions;
};
/** One date of a repeating event, as it stands. */
function readOnDay(e, raw) {
  const day = readDay(raw, 'Pick which date to change.');
  const x = (e.exceptions || []).find((y) => y.day === day);
  if (!e.repeat || !isRuleDay(e, day) || x?.cancelled) throw fail('This date is no longer on the calendar.', 404);
  return x ? { onDay: day, day: x.toDay, startTime: x.startTime, endTime: x.endTime } : { onDay: day, day, startTime: e.startTime, endTime: e.endTime };
}
const whenOf = (o) => [o.day, o.startTime || 'all day', o.endTime].filter(Boolean).join(' ');

/** Move one date of a repeating event; the rest stay. */
function moveOne(actor, e, body) {
  if (['kind', 'title', 'description', 'endDay', 'repeat', 'repeatUntil', 'audience', 'reminderMin'].some((f) => body[f] !== undefined)) {
    throw fail('For one date you can change the day and time only.');
  }
  const was = readOnDay(e, body.onDay);
  const to = {
    day: body.day === undefined ? was.day : readEventDay(body.day),
    startTime: body.startTime === undefined ? was.startTime : readTime(body.startTime),
    endTime: body.endTime === undefined ? was.endTime : readTime(body.endTime),
  };
  checkTimes(to.startTime, to.endTime);
  if (Math.abs(daysBetween(was.onDay, to.day)) > SPAN_DAYS_MAX) throw fail(`Move one date by at most ${SPAN_DAYS_MAX} days.`);
  if (whenOf(to) === whenOf(was)) return { outcome: 'unchanged', event: shapeFull(e, actor) };
  const x = { day: was.onDay, cancelled: false, toDay: to.day, startTime: to.startTime, endTime: to.endTime };
  return save(actor, e, { exceptions: withException(e, x) }, log(actor, 'date_changed', [{ field: 'date', from: whenOf(was), to: whenOf(to) }]));
}

/** PATCH /events/:id { rev, …fields } — with `onDay`, one date of a repeating event. */
export async function updateEvent(actor, id, body = {}) {
  const rev = readRev(body.rev);
  const e = await loadEditable(actor, id);
  const lost = stale(actor, e, rev);
  if (lost) return lost;
  if (body.onDay !== undefined) return moveOne(actor, e, body);

  const has = (f) => body[f] !== undefined;
  const set = {};
  if (has('kind')) {
    set.kind = oneOf(body.kind, COMPANY_KINDS, 'Pick what kind of event it is.');
    if (set.kind !== e.kind && !kindsFor(actor).includes(set.kind)) throw fail('You cannot add this kind of event.', 403);
  }
  const kind = set.kind ?? e.kind;
  // A new kind can reach fewer people (an HR event for everyone turned into a team meeting).
  if (has('audience')) set.audience = await readAudience(actor, kind, body.audience, e);
  else if (kind !== e.kind) await readAudience(actor, kind, { ...e.audience, people: e.audience.people.map((p) => idOf(p.user)) });
  if (has('title')) set.title = readTitle(body.title);
  if (has('description')) set.description = longText(body.description, DESCRIPTION_MAX, 'The details');
  const newDay = (raw, old) => (raw === old ? old : readEventDay(raw));
  if (has('day')) set.day = newDay(body.day, e.day);
  if (has('endDay')) set.endDay = body.endDay ? newDay(body.endDay, e.endDay) : set.day ?? e.day;
  else if (has('day')) set.endDay = addDays(set.day, daysBetween(e.day, e.endDay));
  if (has('startTime')) set.startTime = readTime(body.startTime);
  if (has('endTime')) set.endTime = readTime(body.endTime);
  if (has('repeat')) set.repeat = oneOf(body.repeat || '', REPEATS, 'Pick how often it repeats.');
  if (has('repeatUntil')) set.repeatUntil = body.repeatUntil ? newDay(body.repeatUntil, e.repeatUntil) : '';
  if (has('reminderMin')) set.reminderMin = readReminder(body.reminderMin);
  const next = { ...e, ...set };
  if (!next.repeat) { next.repeatUntil = ''; set.repeatUntil = ''; }
  checkWhen(next);
  // Single-date changes stay only where the new rule still has that date.
  if (e.exceptions?.length) set.exceptions = next.repeat ? e.exceptions.filter((x) => isRuleDay(next, x.day)) : [];
  if (!hasAnyDate({ ...next, ...set })) throw fail('No dates would be left. Cancel the event instead.');

  const changes = diff(e, next);
  if (!changes.length) return { outcome: 'unchanged', event: shapeFull(e, actor) };
  return save(actor, e, set, log(actor, 'edited', changes));
}

/**
 * POST /events/:id/cancel { rev, onDay?, note? }. With `onDay`: that date only. A repeating
 * event that has already run ends after its last past date, so what happened stays visible.
 */
export async function cancelEvent(actor, id, body = {}) {
  const rev = readRev(body.rev);
  const note = oneLine(body.note, CANCEL_NOTE_MAX, 'The reason');
  const e = await loadEditable(actor, id);
  // A second tap, or a retry of a cancel that did go through.
  if (e.status === 'cancelled') return { outcome: 'unchanged', event: shapeFull(e, actor) };
  const lost = stale(actor, e, rev);
  if (lost) return lost;
  const whole = () => save(actor, e, { status: 'cancelled', cancelNote: note, cancelledAt: new Date() }, log(actor, 'cancelled', [], note));

  if (body.onDay !== undefined) {
    const was = readOnDay(e, body.onDay);
    const exceptions = withException(e, { day: was.onDay, cancelled: true, toDay: '', startTime: '', endTime: '' });
    if (!hasAnyDate({ ...e, exceptions })) return whole();
    return save(actor, e, { exceptions }, log(actor, 'date_cancelled', [{ field: 'date', from: whenOf(was), to: null }], note));
  }
  const yesterday = addDays(todayIST(), -1);
  if (e.repeat && e.day <= yesterday) {
    const until = e.repeatUntil && e.repeatUntil < yesterday ? e.repeatUntil : yesterday;
    const exceptions = (e.exceptions || []).filter((x) => x.day <= until && (x.cancelled || x.toDay <= yesterday));
    // A past date that had been moved into the future will not happen either.
    for (const x of e.exceptions || []) if (x.day <= until && !x.cancelled && x.toDay > yesterday) exceptions.push({ day: x.day, cancelled: true, toDay: '', startTime: '', endTime: '' });
    const ended = { repeatUntil: until, exceptions };
    if (occurrences({ ...e, ...ended }, daySpan({ ...e, ...ended }).firstDay, yesterday).length) {
      return save(actor, e, ended, log(actor, 'ended', [{ field: 'repeatUntil', from: e.repeatUntil || null, to: until }], note));
    }
  }
  return whole();
}

/** GET /events/:id/history: every change, newest first. For the people who can change it. */
export async function eventHistory(actor, id, { before } = {}) {
  const e = await loadEditable(actor, id);
  const rows = await repo.changesOf(e._id, /^\d+$/.test(before ?? '') ? Number(before) : null, HISTORY_PAGE + 1);
  const page = rows.slice(0, HISTORY_PAGE);
  return {
    changes: page.map((c) => ({ rev: c.rev, at: c.at, who: c.byName, action: c.action, changes: c.changes, note: c.note })),
    next: rows.length > HISTORY_PAGE ? page[page.length - 1].rev : null,
  };
}
