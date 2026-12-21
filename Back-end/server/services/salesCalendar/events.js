/**
 * The calendar's own events: make, open, change, finish, delete. Who may: access.js.
 * Every write is a compare-and-set on `rev`; making one is idempotent on `clientId`.
 */
import mongoose from 'mongoose';
import repo from '../../repositories/calendarEventRepository.js';
import {
  ASSIGNEES_MAX, DEFAULT_REMINDER_MIN, DESCRIPTION_MAX, EVENT_CATEGORIES, EVENT_COLOURS, OUTCOME_NOTE_MAX, TITLE_MAX,
} from '../../config/salesCalendar.js';
import { FOLLOW_UP_STATUSES, FOLLOW_UP_STATUS_KEYS } from '../../config/leadConstants.js';
import { assertCalendar, canEdit, canSee, canWork, fail, idOf, mayAssign, same, seesDetails } from './access.js';
import { checkTimes, readEventDay, readReminder, readTime, remindAtFor, startsAt } from './when.js';
import { salesTeam, salesTeamEver } from './people.js';
import { tellAssigned, tellMoved } from './notify.js';
import { planLead } from './leads.js';

const oneLine = (raw, max, label) => {
  if (raw != null && typeof raw !== 'string') throw fail(`${label} must be text.`);
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (s.length > max) throw fail(`Keep ${label.toLowerCase()} under ${max} characters.`);
  return s;
};
const longText = (raw, max, label) => {
  if (raw != null && typeof raw !== 'string') throw fail(`${label} must be text.`);
  const s = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  if (s.length > max) throw fail(`Keep ${label.toLowerCase()} under ${max} characters.`);
  return s;
};
const oneOf = (raw, values, message) => { if (!values.includes(raw)) throw fail(message); return raw; };

function readTitle(raw) {
  const title = oneLine(raw, TITLE_MAX, 'The title');
  if (!title) throw fail('Add a title.');
  return title;
}
function readCustomer(raw) {
  if (raw == null) return { name: '', phone: '' };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('Type the customer’s name and phone.');
  const phone = oneLine(raw.phone, 20, 'The phone number');
  if (phone && !/^\+?[\d\s()-]{6,20}$/.test(phone)) throw fail('That phone number does not look right.');
  return { name: oneLine(raw.name, 120, 'The customer name'), phone };
}
const readClientId = (raw) => (typeof raw === 'string' && /^[\w-]{8,64}$/.test(raw) ? raw : undefined);

/**
 * Who it is for. People already on it stay without a check (someone who has left may
 * still be there); anyone new must be an active GTM member, or the person themselves.
 */
async function readPeople(actor, { assigneeIds, wholeTeam }, current = null) {
  if (wholeTeam != null && typeof wholeTeam !== 'boolean') throw fail('Pick who it is for.');
  const team = wholeTeam ?? current?.wholeTeam ?? false;
  if (team) {
    if (!current?.wholeTeam && !mayAssign(actor)) throw fail('Only the GTM head, Marketing and admin can add events for the whole team.', 403);
    return { wholeTeam: true, assignees: [] };
  }
  if (assigneeIds == null) {
    if (current && !current.wholeTeam) return { wholeTeam: false, assignees: current.assignees };
    return { wholeTeam: false, assignees: [{ user: actor._id, name: actor.name || '' }] };
  }
  if (!Array.isArray(assigneeIds) || !assigneeIds.length || !assigneeIds.every((x) => mongoose.isValidObjectId(x))) throw fail('Pick who it is for.');
  const ids = [...new Set(assigneeIds.map(String))];
  if (ids.length > ASSIGNEES_MAX) throw fail(`Pick at most ${ASSIGNEES_MAX} people.`);
  const kept = new Map((current?.assignees || []).map((p) => [idOf(p.user), p]));
  const added = ids.filter((id) => !kept.has(id) && !same(id, actor._id));
  if (added.length && !mayAssign(actor)) throw fail('You can add events to your own calendar only.', 403);
  const members = added.length ? new Map((await salesTeam()).map((p) => [p.id, p])) : new Map();
  if (added.some((id) => !members.has(id))) throw fail('Pick people who are in the GTM team now.');
  return {
    wholeTeam: false,
    assignees: ids.map((id) => kept.get(id) || (same(id, actor._id) ? { user: actor._id, name: actor.name || '' } : { user: id, name: members.get(id).name })),
  };
}

/** One event as `viewer` may see it. `active`: ids of people still in GTM (to mark leavers). */
export function shapeEvent(e, viewer, { gtm, active, now = new Date(), full = false }) {
  const details = seesDetails(viewer, e);
  const edit = canEdit(viewer, e, gtm);
  return {
    key: `event:${idOf(e._id)}`,
    kind: 'event',
    id: idOf(e._id),
    title: e.title,
    category: e.category,
    colour: e.colour || null,
    day: e.day,
    time: e.startTime || null,
    endTime: e.endTime || null,
    done: e.status === 'done',
    late: e.status === 'open' && e.category !== 'other' && e.category !== 'meeting' && startsAt(e) < now,
    wholeTeam: !!e.wholeTeam,
    people: (e.assignees || []).map((p) => ({ id: idOf(p.user), name: p.name || 'Someone', left: gtm.has(idOf(p.user)) && !active.has(idOf(p.user)) })),
    rev: e.rev,
    can: { edit, work: canWork(viewer, e, gtm) },
    ...(details && e.customer?.name ? { customerName: e.customer.name } : {}),
    ...(full ? {
      description: details ? e.description || '' : '',
      detailsHidden: !details,
      customer: details && (e.customer?.name || e.customer?.phone) ? { name: e.customer.name || '', phone: e.customer.phone || '' } : null,
      outcome: details && e.outcome ? { status: e.outcome, label: FOLLOW_UP_STATUSES[e.outcome], note: e.outcomeNote || '' } : null,
      reminderMin: e.reminderMin ?? null,
      doneAt: e.doneAt || null,
      doneByName: e.doneByName || '',
      createdByName: e.createdByName || '',
      history: details ? [...(e.history || [])].reverse().map((h) => ({ at: h.at, who: h.byName, action: h.action, note: h.note || '' })) : [],
    } : {}),
  };
}

async function context() {
  const [members, gtm] = await Promise.all([salesTeam(), salesTeamEver()]);
  return { gtm, active: new Set(members.map((p) => p.id)) };
}
const present = (e, actor, ctx) => shapeEvent(e, actor, { ...ctx, full: true });

async function loadVisible(actor, id) {
  assertCalendar(actor);
  if (!mongoose.isValidObjectId(id)) throw fail('This event is no longer on the calendar.', 404);
  const [e, ctx] = await Promise.all([repo.findLive(id), context()]);
  if (!e || !canSee(actor, e, ctx.gtm)) throw fail('This event is no longer on the calendar.', 404);
  return { e, ctx };
}
const entry = (actor, action, note = '') => ({ at: new Date(), by: actor._id, byName: actor.name || '', action, note: note.slice(0, 300) });

export async function getEvent(actor, id) {
  const { e, ctx } = await loadVisible(actor, id);
  return present(e, actor, ctx);
}

/** POST /events. The same form sent twice (`clientId`) → 'duplicate' with the first one. */
export async function createEvent(actor, body = {}) {
  assertCalendar(actor);
  const now = new Date();
  const clientId = readClientId(body.clientId);
  if (clientId) {
    const first = await repo.findByClientId(actor._id, clientId);
    if (first) return { outcome: 'duplicate', event: present(first, actor, await context()) };
  }
  const day = readEventDay(body.day, now);
  const startTime = readTime(body.startTime);
  const endTime = readTime(body.endTime);
  checkTimes(startTime, endTime);
  // A follow-up on a lead that is already in a sheet belongs to that lead: no second copy.
  if (body.lead != null) return planLead(actor, { lead: body.lead, day, startTime, title: readTitle(body.title), assigneeIds: body.assigneeIds });
  const reminderMin = body.reminderMin === undefined ? DEFAULT_REMINDER_MIN : readReminder(body.reminderMin);
  const doc = {
    title: readTitle(body.title),
    description: longText(body.description, DESCRIPTION_MAX, 'The details'),
    category: oneOf(body.category, EVENT_CATEGORIES, 'Pick what kind of event it is.'),
    colour: oneOf(body.colour || '', ['', ...EVENT_COLOURS], 'Pick one of the colours.'),
    day, startTime, endTime, reminderMin,
    remindAt: remindAtFor({ day, startTime, reminderMin }, now),
    ...(await readPeople(actor, body)),
    customer: readCustomer(body.customer),
    createdBy: actor._id,
    createdByName: actor.name || '',
    clientId,
    history: [entry(actor, 'created')],
  };
  let saved;
  try {
    saved = await repo.create(doc);
  } catch (err) {
    // The second of two simultaneous taps lands here: the unique index let one through.
    if (err?.code !== 11000 || !clientId) throw err;
    const first = await repo.findByClientId(actor._id, clientId);
    if (!first) throw err;
    return { outcome: 'duplicate', event: present(first, actor, await context()) };
  }
  void tellAssigned(saved, actor, null);
  return { outcome: 'saved', event: present(saved, actor, await context()) };
}

const WORK_FIELDS = ['day', 'startTime', 'endTime', 'reminderMin'];
const EDIT_FIELDS = ['title', 'description', 'category', 'colour', 'assigneeIds', 'wholeTeam', 'customer'];

function readRev(raw) {
  if (!Number.isInteger(raw) || raw < 0) throw fail('Please reload and try again.');
  return raw;
}

/** Save, or say who won: 'changed' with the event as it now is; 404 when it was deleted meanwhile. */
async function save(actor, id, rev, set, log, outcome, ctx) {
  const done = await repo.update(id, rev, set, log);
  if (done) return { outcome, event: present(done, actor, ctx), doc: done };
  const { e } = await loadVisible(actor, id);
  return { outcome: 'changed', event: present(e, actor, ctx) };
}

/** PATCH /events/:id { rev, …fields }. */
export async function updateEvent(actor, id, body = {}) {
  const rev = readRev(body.rev);
  const { e, ctx } = await loadVisible(actor, id);
  if (!canWork(actor, e, ctx.gtm)) throw fail('Only the people on it, whoever made it, the GTM head or admin can change this.', 403);
  const has = (f) => body[f] !== undefined;
  if (EDIT_FIELDS.some(has) && !canEdit(actor, e, ctx.gtm)) throw fail('You can move this or mark it done. Ask whoever made it to change the rest.', 403);
  if (![...EDIT_FIELDS, ...WORK_FIELDS].some(has)) return { outcome: 'unchanged', event: present(e, actor, ctx) };
  if (rev !== e.rev) return { outcome: 'changed', event: present(e, actor, ctx) };

  const now = new Date();
  const set = {};
  if (has('title')) set.title = readTitle(body.title);
  if (has('description')) set.description = longText(body.description, DESCRIPTION_MAX, 'The details');
  if (has('category')) set.category = oneOf(body.category, EVENT_CATEGORIES, 'Pick what kind of event it is.');
  if (has('colour')) set.colour = oneOf(body.colour || '', ['', ...EVENT_COLOURS], 'Pick one of the colours.');
  if (has('customer')) set.customer = readCustomer(body.customer);
  if (has('assigneeIds') || has('wholeTeam')) Object.assign(set, await readPeople(actor, body, e));
  if (has('day')) set.day = body.day === e.day ? e.day : readEventDay(body.day, now);
  if (has('startTime')) set.startTime = readTime(body.startTime);
  if (has('endTime')) set.endTime = readTime(body.endTime);
  if (has('reminderMin')) set.reminderMin = readReminder(body.reminderMin);
  const next = { ...e, ...set };
  checkTimes(next.startTime, next.endTime);
  const moved = next.day !== e.day || next.startTime !== e.startTime;
  // Only a new time or a new choice sets the reminder again: saving a typo fix after it
  // went out must not send it twice.
  if (moved || (next.reminderMin ?? null) !== (e.reminderMin ?? null)) set.remindAt = remindAtFor(next, now);

  const res = await save(actor, id, rev, set, entry(actor, moved ? 'moved' : 'edited', moved ? `From ${e.day} ${e.startTime || 'all day'}` : ''), 'saved', ctx);
  if (res.doc) {
    void tellAssigned(res.doc, actor, e);
    if (moved) void tellMoved(res.doc, actor, e);
  }
  return { outcome: res.outcome, event: res.event };
}

/** POST /events/:id/done { rev, done, outcome?, note? } */
export async function setDone(actor, id, body = {}) {
  const rev = readRev(body.rev);
  if (typeof body.done !== 'boolean') throw fail('Please reload and try again.');
  const { e, ctx } = await loadVisible(actor, id);
  if (!canWork(actor, e, ctx.gtm)) throw fail('Only the people on it, whoever made it, the GTM head or admin can mark this done.', 403);
  const outcome = body.outcome ? oneOf(body.outcome, FOLLOW_UP_STATUS_KEYS, 'Pick how the follow-up went.') : '';
  const note = longText(body.note, OUTCOME_NOTE_MAX, 'The note');
  if (outcome === 'other' && !note) throw fail('Type what happened when you pick "Others".');
  // A second tap, or a retry of a save that did go through.
  const already = body.done
    ? e.status === 'done' && (e.outcome || '') === outcome && (e.outcomeNote || '') === note
    : e.status === 'open';
  if (already) return { outcome: 'unchanged', event: present(e, actor, ctx) };
  if (rev !== e.rev) return { outcome: 'changed', event: present(e, actor, ctx) };
  const now = new Date();
  const set = body.done
    ? { status: 'done', outcome, outcomeNote: note, doneAt: now, doneByName: actor.name || '', remindAt: null }
    : { status: 'open', outcome: '', outcomeNote: '', doneAt: null, doneByName: '', remindAt: remindAtFor({ ...e, status: 'open' }, now) };
  const res = await save(actor, id, rev, set, entry(actor, body.done ? 'done' : 'reopened', FOLLOW_UP_STATUSES[outcome] || ''), 'saved', ctx);
  return { outcome: res.outcome, event: res.event };
}

/** DELETE /events/:id?rev= — off the calendar, kept in the database. */
export async function deleteEvent(actor, id, rawRev) {
  const rev = readRev(rawRev);
  const { e, ctx } = await loadVisible(actor, id);
  if (!canEdit(actor, e, ctx.gtm)) throw fail('Only whoever made this, the GTM head or admin can delete it.', 403);
  if (rev !== e.rev) return { outcome: 'changed', event: present(e, actor, ctx) };
  const res = await save(actor, id, rev, { deletedAt: new Date(), remindAt: null }, entry(actor, 'deleted'), 'deleted', ctx);
  return res.outcome === 'deleted' ? { outcome: 'deleted' } : { outcome: res.outcome, event: res.event };
}
