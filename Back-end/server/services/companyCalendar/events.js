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
  ALL_KINDS, CANCEL_NOTE_MAX, COMPANY_COLOURS, COMPANY_KIND_LABELS, EXCEPTIONS_MAX, INVITE_KINDS, LOCATION_MAX, NO_END, PERSONAL, REPEATS, SPAN_DAYS_MAX,
} from '../../config/companyCalendar.js';
import { STAFF_TEAM_LABELS } from '../../config/staff.js';
import { addDays, checkTimes, daysBetween, readDay, readEventDay, readTime, todayIST } from '../salesCalendar/when.js';
import { longText, oneLine, oneOf } from '../salesCalendar/text.js';
import { assertStaff, audienceLabel, canEdit, canSee, fail, idOf, isInvited, isMakersOwn, mayMake, mayReachEveryone, ownerTeamFor, same, seesPeople } from './access.js';
import { calendarToAddTo, kindsIn } from './calendars.js';
import { daySpan, hasAnyDate, isRuleDay, nextReminder, remindersOf } from './occurrences.js';
import { eventNotice } from './notices.js';
import { readAudience } from './people.js';
import { carryReplies, isAsked, replyFor, shapeReplies } from './replies.js';
import { ruleAfterMove, readReminders, readRule, untilOf } from './rules.js';

const OWN = ['title', 'description', 'location'];
const pick = (o, fields) => Object.fromEntries(fields.filter((f) => o[f] != null).map((f) => [f, o[f]]));
/** Nobody is told about a personal event but its owner, and they know. */
const noticeOf = (actor, before, e, now) => (e.kind === PERSONAL ? null : eventNotice(actor, before, e._id, now));

const gone = () => fail('This event is no longer on the calendar.', 404);
const HISTORY_PAGE = 50;

function readTitle(raw) {
  const title = oneLine(raw, TITLE_MAX, 'The title');
  if (!title) throw fail('Add a title.');
  return title;
}
const readLocation = (raw) => oneLine(raw, LOCATION_MAX, 'The place');
const readColour = (raw) => oneOf(raw || '', ['', ...COMPANY_COLOURS], 'Pick one of the colours.');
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
  if (!isRuleDay(e, e.day)) {
    throw fail(e.repeat === 'workdays' ? 'That day is a Sunday or a holiday. Pick a working day to start on.' : 'The first day must be one of the days it repeats on.');
  }
}

/** What everyone who may see the event gets, on the list and when opened. */
function baseShape(e, viewer) {
  const { mode, teams } = e.audience;
  return {
    kind: 'company',
    id: idOf(e._id),
    title: e.title,
    category: e.kind,
    repeat: e.repeat,
    rev: e.rev,
    location: e.location || '',
    colour: e.colour || '',
    free: !!e.free,
    calendar: e.calendar ? idOf(e.calendar) : null,
    mine: mode === 'people' && isInvited(viewer, e),
    audience: {
      mode, teams, label: e.kind === PERSONAL ? 'Only you' : audienceLabel(e.audience),
    },
    can: { edit: canEdit(viewer, e) },
    asked: isAsked(viewer, e),
  };
}
export const shapeOccurrence = (e, o, viewer) => ({
  ...baseShape(e, viewer),
  key: `company:${idOf(e._id)}:${o.onDay}`,
  onDay: o.onDay, day: o.day, endDay: o.endDay, time: o.startTime || null, endTime: o.endTime || null, moved: o.moved,
  reply: replyFor(e, o, viewer._id),
  ...(o.title && { title: o.title }), ...(o.location != null && { location: o.location }),
});
export function shapeFull(e, viewer) {
  const base = baseShape(e, viewer);
  return {
    ...base,
    kindLabel: COMPANY_KIND_LABELS[e.kind],
    description: e.description || '',
    day: e.day, endDay: e.endDay, time: e.startTime || null, endTime: e.endTime || null,
    rule: e.rule ? { freq: e.rule.freq, every: e.rule.every, weekdays: e.rule.weekdays || [], by: e.rule.by || 'date', count: e.rule.count ?? null } : null,
    repeatUntil: e.repeatUntil || null,
    exceptions: (e.exceptions || []).map((x) => ({ day: x.day, cancelled: x.cancelled, toDay: x.toDay || null, time: x.startTime || null, endTime: x.endTime || null, ...pick(x, OWN) })),
    audience: { ...base.audience, people: seesPeople(viewer, e) ? e.audience.people.map((p) => ({ id: idOf(p.user), name: p.name || 'Someone' })) : [] },
    // Why somebody cannot come is for whoever runs the event, and themselves.
    replies: shapeReplies(e, (r) => canEdit(viewer, e) || same(r.user, viewer._id)).filter((r) => seesPeople(viewer, e) || r.id === idOf(viewer._id)),
    reminderMin: e.reminderMin ?? null,
    reminders: remindersOf(e),
    cancelled: e.status === 'cancelled',
    cancelNote: e.cancelNote || '',
    createdByName: e.createdByName || '',
    updatedByName: e.updatedByName || '',
    updatedAt: e.updatedAt,
  };
}

export async function loadVisible(actor, id) {
  assertStaff(actor);
  const e = mongoose.isValidObjectId(id) ? await repo.findById(id) : null;
  if (!e || e.status === 'closed' || !canSee(actor, e)) throw gone();
  return e;
}
async function loadEditable(actor, id) {
  const e = await loadVisible(actor, id);
  if (!canEdit(actor, e)) throw fail('You can look at this event but not change it.', 403);
  return e;
}

export const getEvent = async (actor, id) => shapeFull(await loadVisible(actor, id), actor);

const audienceText = (a) => (a.mode === 'all' ? 'Everyone' : a.mode === 'teams' ? a.teams.map((t) => STAFF_TEAM_LABELS[t]).join(', ') : a.people.map((p) => p.name).join(', '));
const LOGGED = ['kind', 'title', 'description', 'location', 'colour', 'free', 'day', 'endDay', 'startTime', 'endTime', 'repeat', 'rule', 'repeatUntil', 'reminderMin', 'reminders'];
/** What is stored, said one way: an event from before a field existed has the same value as one that left it empty. */
const valueOf = (e, f) => {
  if (!e) return null;
  if (f === 'reminders') { const list = remindersOf(e); return list.length > 1 ? list.join(',') : null; }
  if (f === 'rule') return e.repeat === 'custom' && e.rule ? JSON.stringify([e.rule.freq, e.rule.every, [...(e.rule.weekdays || [])], e.rule.by || 'date', e.rule.count ?? null]) : null;
  if (f === 'location' || f === 'colour' || f === 'free') return e[f] || null;
  return e[f] ?? null;
};
/** Before and after, only for what really changed. */
function diff(before, after) {
  const out = LOGGED.filter((f) => valueOf(before, f) !== valueOf(after, f)).map((field) => ({ field, from: valueOf(before, field), to: valueOf(after, field) }));
  const [a, b] = [before ? audienceText(before.audience) : null, audienceText(after.audience)];
  const ids = (e) => (e ? `${e.audience.mode}:${e.audience.people.map((p) => idOf(p.user)).sort()}` : '');
  if (a !== b || ids(before) !== ids(after)) out.push({ field: 'audience', from: a, to: b });
  return out;
}
const log = (actor, action, changes, note = '') => ({ action, by: actor._id, byName: actor.name || '', changes, note });

/** POST /events. The same form sent twice → 'duplicate' with the first one. */
export async function createEvent(actor, body = {}) {
  assertStaff(actor);
  const _id = idFrom(actor, body.clientId);
  const first = await repo.findById(_id);
  if (first) return { outcome: 'duplicate', event: shapeFull(first, actor) };

  const kind = oneOf(body.kind, ALL_KINDS, 'Pick what kind of event it is.');
  const cal = body.calendar ? await calendarToAddTo(actor, body.calendar, kind) : null;
  if (!cal && !mayMake(actor, kind)) throw fail('You cannot add this kind of event.', 403);
  const now = new Date();
  const day = readEventDay(body.day, now);
  if (day < todayIST(now)) throw fail('Pick today or a day ahead.');
  const doc = {
    _id, kind, day,
    title: readTitle(body.title),
    description: longText(body.description, DESCRIPTION_MAX, 'The details'),
    location: readLocation(body.location),
    colour: readColour(body.colour),
    free: body.free === true,
    endDay: body.endDay ? readEventDay(body.endDay, now) : day,
    startTime: readTime(body.startTime),
    endTime: readTime(body.endTime),
    repeat: oneOf(body.repeat || '', REPEATS, 'Pick how often it repeats.'),
    rule: body.repeat === 'custom' ? readRule(body.rule, day) : null,
    repeatUntil: body.repeat && body.repeatUntil ? readEventDay(body.repeatUntil, now) : '',
    exceptions: [],
    // In a shared calendar, who it is for is the calendar's.
    ...(cal ? { calendar: cal._id, audience: cal.audience, editors: cal.editors, ownerTeam: cal.ownerTeam } : { audience: await readAudience(actor, kind, body.audience), ownerTeam: ownerTeamFor(actor, kind) }),
    ...(readReminders(body) ?? { reminderMin: DEFAULT_REMINDER_MIN, reminders: [DEFAULT_REMINDER_MIN] }),
    createdBy: actor._id,
    createdByName: actor.name || '',
  };
  checkWhen(doc);
  doc.repeatUntil = untilOf(doc);
  Object.assign(doc, daySpan(doc), nextReminder(doc, now));
  try {
    return { outcome: 'saved', event: shapeFull(await repo.create(doc, log(actor, 'created', diff(null, doc)), noticeOf(actor, null, doc, now)), actor) };
  } catch (err) {
    // The second of two simultaneous taps: the first one's _id is already there.
    const winner = err?.code === 11000 ? await repo.findById(_id) : null;
    if (!winner) throw err;
    return { outcome: 'duplicate', event: shapeFull(winner, actor) };
  }
}

/** The fields that follow from the others. */
const derived = (actor, next) => ({ ...daySpan(next), ...nextReminder(next), updatedByName: actor.name || '' });
/** Save, or say who won. */
async function save(actor, e, set, entry) {
  const saved = await repo.update(e._id, e.rev, { ...set, ...derived(actor, { ...e, ...set }) }, entry, noticeOf(actor, e, e), e.status);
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
  return x ? { onDay: day, day: x.toDay, startTime: x.startTime, endTime: x.endTime, ...pick(x, OWN) } : { onDay: day, day, startTime: e.startTime, endTime: e.endTime };
}
const whenOf = (o) => [o.day, o.startTime || 'all day', o.endTime].filter(Boolean).join(' ');

/** Change one date of a repeating event: its day, time, title, details or place. The rest stay. */
function changeOne(actor, e, body) {
  if (['kind', 'endDay', 'repeat', 'rule', 'repeatUntil', 'audience', 'reminderMin', 'reminders', 'colour', 'free'].some((f) => body[f] !== undefined)) {
    throw fail('For one date you can change the day, time, title, details and place only.');
  }
  const was = readOnDay(e, body.onDay);
  const to = {
    day: body.day === undefined ? was.day : readEventDay(body.day),
    startTime: body.startTime === undefined ? was.startTime : readTime(body.startTime),
    endTime: body.endTime === undefined ? was.endTime : readTime(body.endTime),
  };
  checkTimes(to.startTime, to.endTime);
  if (Math.abs(daysBetween(was.onDay, to.day)) > SPAN_DAYS_MAX) throw fail(`Move one date by at most ${SPAN_DAYS_MAX} days.`);
  const own = pick(was, OWN);
  if (body.title !== undefined) own.title = readTitle(body.title);
  if (body.description !== undefined) own.description = longText(body.description, DESCRIPTION_MAX, 'The details');
  if (body.location !== undefined) own.location = readLocation(body.location);
  // The same words as the series are not its own: they go on following the series.
  for (const f of OWN) if (own[f] === (e[f] || '')) delete own[f];

  const changes = OWN.filter((f) => (own[f] ?? e[f] ?? '') !== (was[f] ?? e[f] ?? '')).map((field) => ({ field, from: was[field] ?? e[field] ?? '', to: own[field] ?? e[field] ?? '' }));
  if (whenOf(to) !== whenOf(was) || changes.length) changes.unshift({ field: 'date', from: whenOf(was), to: whenOf(to) });
  if (!changes.length) return { outcome: 'unchanged', event: shapeFull(e, actor) };
  const x = { day: was.onDay, cancelled: false, toDay: to.day, startTime: to.startTime, endTime: to.endTime, ...own };
  return save(actor, e, { exceptions: withException(e, x) }, log(actor, 'date_changed', changes));
}

/** Does the form's choice (ids) say what is stored? */
const sameAudience = (raw, now) => raw?.mode === now.mode && String([...(raw.teams || [])].sort()) === String([...now.teams].sort()) && String([...(raw.people || [])].map(String).sort()) === String(now.people.map((p) => idOf(p.user)).sort());

/** The fields a form sent, read and checked, as they change `e`. */
async function readChanges(actor, e, body) {
  const has = (f) => body[f] !== undefined;
  const set = {};
  if (has('kind')) {
    set.kind = oneOf(body.kind, ALL_KINDS, 'Pick what kind of event it is.');
    if (set.kind !== e.kind && !(e.calendar ? kindsIn(e).includes(set.kind) : mayMake(actor, set.kind))) throw fail('You cannot add this kind of event.', 403);
    // Its history and its people do not carry over between private and shared.
    if (set.kind !== e.kind && (set.kind === PERSONAL || e.kind === PERSONAL)) throw fail('A personal event cannot become a shared one, or the other way round. Make a new one.');
  }
  const kind = set.kind ?? e.kind;
  // A new kind can reach fewer people (an HR event for everyone turned into a team meeting).
  if (e.calendar) {
    if (has('audience') && !sameAudience(body.audience, e.audience)) throw fail('Who sees this event is set by its calendar.');
  } else if (has('audience')) {
    // A deadline is for a head's own team: who was already on the meeting is checked again.
    const narrower = kind !== e.kind && !INVITE_KINDS.includes(kind) && !mayReachEveryone(actor, kind);
    set.audience = await readAudience(actor, kind, body.audience, narrower ? null : e);
  }
  else if (kind !== e.kind) await readAudience(actor, kind, { ...e.audience, people: e.audience.people.map((p) => idOf(p.user)) });
  // Somebody who became a head makes their own meeting a team one: from then on it is the team's.
  if (isMakersOwn(e) && same(e.createdBy, actor._id) && !isMakersOwn({ ...e, ...set })) set.ownerTeam = ownerTeamFor(actor, kind);
  if (has('title')) set.title = readTitle(body.title);
  if (has('description')) set.description = longText(body.description, DESCRIPTION_MAX, 'The details');
  if (has('location')) set.location = readLocation(body.location);
  if (has('colour')) set.colour = readColour(body.colour);
  if (has('free')) set.free = body.free === true;
  const newDay = (raw, old) => (raw === old ? old : readEventDay(raw));
  if (has('day')) set.day = newDay(body.day, e.day);
  if (has('endDay')) set.endDay = body.endDay ? newDay(body.endDay, e.endDay) : set.day ?? e.day;
  else if (has('day')) set.endDay = addDays(set.day, daysBetween(e.day, e.endDay));
  if (has('startTime')) set.startTime = readTime(body.startTime);
  if (has('endTime')) set.endTime = readTime(body.endTime);
  if (has('repeat')) set.repeat = oneOf(body.repeat || '', REPEATS, 'Pick how often it repeats.');
  const repeat = set.repeat ?? e.repeat;
  // A phone that does not know rules sends 'custom' back without one: the rule stays, moved along with the day.
  if (repeat !== 'custom') { if (e.rule) set.rule = null; }
  else if (has('rule') || !e.rule) set.rule = readRule(body.rule, set.day ?? e.day);
  else if (set.day && set.day !== e.day) set.rule = ruleAfterMove(e.rule, e.day, set.day);
  if (has('repeatUntil')) set.repeatUntil = body.repeatUntil ? newDay(body.repeatUntil, e.repeatUntil) : '';
  const reminders = readReminders(body, e);
  if (reminders) Object.assign(set, reminders);
  const next = { ...e, ...set };
  if (!repeat) set.repeatUntil = '';
  else if (next.rule?.count) set.repeatUntil = untilOf(next);
  checkWhen({ ...next, ...set });
  return set;
}

/**
 * The single-date changes that still fit after the series changed. When the whole series moved by
 * a day, a cancelled Tuesday is now a cancelled Wednesday, not a date that comes back.
 */
function carryExceptions(e, next, from = e.day) {
  if (!next.repeat) return [];
  const moved = daysBetween(from, next.day);
  const out = new Map();
  for (const x of e.exceptions || []) {
    const day = [x.day, addDays(x.day, moved)].find((d) => isRuleDay(next, d));
    if (day && !out.has(day)) out.set(day, { ...x, day });
  }
  return [...out.values()];
}

/**
 * This date and every later one: the series ends the day before, and a new one starts here with
 * the changes. What was on the calendar before that date stays exactly as it was.
 */
async function changeFollowing(actor, e, body) {
  const was = readOnDay(e, body.onDay);
  const before = { ...e, repeatUntil: addDays(was.onDay, -1), rule: e.rule ? { ...e.rule, count: null } : e.rule };
  before.exceptions = (e.exceptions || []).filter((x) => x.day < was.onDay);
  // The first date is the whole series.
  if (!hasAnyDate(before)) return changeAll(actor, e, { ...body, ...(body.day !== undefined && { day: addDays(e.day, daysBetween(was.day, readDay(body.day))) }) });

  const later = (e.exceptions || []).filter((x) => x.day >= was.onDay && x.day !== was.onDay);
  // The series as it stands from this date on, which the changes are read against.
  const rest = {
    ...e, day: was.onDay, endDay: was.onDay, exceptions: later,
    rule: e.rule ? { ...e.rule, weekdays: [...(e.rule.weekdays || [])], count: null } : e.rule,
  };
  const set = await readChanges(actor, rest, body);
  const next = { ...rest, ...set };
  next.exceptions = carryExceptions(rest, next);
  next.replies = carryReplies(e, rest, next);
  if (!hasAnyDate(next)) throw fail('No dates would be left. Cancel the event instead.');
  const changes = diff(rest, next);
  if (!changes.length) return { outcome: 'unchanged', event: shapeFull(e, actor) };

  const _id = new mongoose.Types.ObjectId(crypto.createHash('sha256').update(`${idOf(e._id)}:${e.rev}:${was.onDay}`).digest('hex').slice(0, 24));
  const { createdAt: _c, updatedAt: _u, __v, ...kept } = next;
  // An admin who changes it does not become the one who runs it.
  const maker = isMakersOwn(e) ? pick(e, ['createdBy', 'createdByName']) : { createdBy: actor._id, createdByName: actor.name || '' };
  const doc = { ...kept, _id, rev: 0, ...maker, ...derived(actor, next) };
  const end = { repeatUntil: before.repeatUntil, rule: before.rule, exceptions: before.exceptions };
  const saved = await repo.split(
    { id: e._id, rev: e.rev, set: { ...end, ...derived(actor, before) }, log: log(actor, 'ended', [{ field: 'repeatUntil', from: e.repeatUntil || null, to: before.repeatUntil }]) },
    // People hear about the change once: as a change to what they already had.
    { doc, log: log(actor, 'edited', changes), notice: noticeOf(actor, rest, doc) },
  );
  if (saved) return { outcome: 'saved', event: shapeFull(saved, actor) };
  return { outcome: 'changed', event: shapeFull(await loadVisible(actor, idOf(e._id)), actor) };
}

async function changeAll(actor, e, body) {
  const set = await readChanges(actor, e, body);
  const next = { ...e, ...set };
  if (e.exceptions?.length) { set.exceptions = carryExceptions(e, next); next.exceptions = set.exceptions; }
  if (!hasAnyDate(next)) throw fail('No dates would be left. Cancel the event instead.');
  const changes = diff(e, next);
  if (!changes.length) return { outcome: 'unchanged', event: shapeFull(e, actor) };
  return save(actor, e, set, log(actor, 'edited', changes));
}

/** PATCH /events/:id { rev, …fields } — with `onDay`, one date of a repeating event; with `following` too, that date and all later ones. */
export async function updateEvent(actor, id, body = {}) {
  const rev = readRev(body.rev);
  const e = await loadEditable(actor, id);
  const lost = stale(actor, e, rev);
  if (lost) return lost;
  if (body.onDay === undefined) return changeAll(actor, e, body);
  return body.following === true ? changeFollowing(actor, e, body) : changeOne(actor, e, body);
}

/**
 * POST /events/:id/cancel { rev, onDay?, following?, note? }. With `onDay`: that date only, or
 * with `following` that date and all later ones. A repeating event that has already run ends after its last past date, so what happened stays visible.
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

  if (body.onDay !== undefined && body.following === true) return endSeries(actor, e, addDays(readOnDay(e, body.onDay).onDay, -1), note, whole);
  if (body.onDay !== undefined) {
    const was = readOnDay(e, body.onDay);
    const exceptions = withException(e, { day: was.onDay, cancelled: true, toDay: '', startTime: '', endTime: '' });
    if (!hasAnyDate({ ...e, exceptions })) return whole();
    return save(actor, e, { exceptions }, log(actor, 'date_cancelled', [{ field: 'date', from: whenOf(was), to: null }], note));
  }
  const yesterday = addDays(todayIST(), -1);
  if (e.repeat && e.day <= yesterday) return endSeries(actor, e, e.repeatUntil && e.repeatUntil < yesterday ? e.repeatUntil : yesterday, note, whole, yesterday);
  return whole();
}

/** The series runs until `until` and no further; `whole` when that leaves nothing. `lastSeen`: a date moved past it does not happen either. */
async function endSeries(actor, e, until, note, whole, lastSeen = NO_END) {
  const exceptions = (e.exceptions || []).flatMap((x) => {
    if (x.cancelled) return [x];
    if (x.day > until) return [];
    return [x.toDay > lastSeen ? { day: x.day, cancelled: true, toDay: '', startTime: '', endTime: '' } : x];
  });
  const ended = { repeatUntil: until, exceptions, rule: e.rule ? { ...e.rule, count: null } : null };
  if (!hasAnyDate({ ...e, ...ended })) return whole();
  return save(actor, e, ended, log(actor, 'ended', [{ field: 'repeatUntil', from: e.repeatUntil || null, to: until }], note));
}

/**
 * POST /events/:id/restore { rev, onDay? }: put back a cancelled event, or one cancelled date.
 * Undone within a few minutes, nobody hears of either (notices.js).
 */
export async function restoreEvent(actor, id, body = {}) {
  const rev = readRev(body.rev);
  const e = await loadEditable(actor, id);
  if (rev !== e.rev) return { outcome: 'changed', event: shapeFull(e, actor) };
  if (body.onDay !== undefined) {
    const day = readDay(body.onDay, 'Pick which date to put back.');
    const x = (e.exceptions || []).find((y) => y.day === day);
    if (e.status !== 'live' || !x?.cancelled || !isRuleDay(e, day)) return { outcome: 'unchanged', event: shapeFull(e, actor) };
    return save(actor, e, { exceptions: e.exceptions.filter((y) => y !== x) }, log(actor, 'date_restored', [{ field: 'date', from: null, to: whenOf({ day, startTime: e.startTime, endTime: e.endTime }) }]));
  }
  if (e.status === 'live') return { outcome: 'unchanged', event: shapeFull(e, actor) };
  return save(actor, e, { status: 'live', cancelNote: '', cancelledAt: null }, log(actor, 'restored', []));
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
