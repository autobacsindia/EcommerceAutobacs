/*
  "My month": one person's tasks for one calendar month (IST), for looking back
  over the month. Asked for by the owner, 2026-11-30.

  A task belongs to month M when it was DUE in M, or COMPLETED in M. Its group:

    completed   finished in M (by when it was ticked done)
    overdue     due in M and not done by its deadline — still open and late, or
                finished late (even in a later month). A task finished late in M
                is in both "completed" and "overdue": the owner wants it marked late.
    pending     due in M, still open, and not late yet

  The deadline is the one the rest of the module uses (isLate in staffTaskService):
  a timed task is late from its due minute, an untimed one from the next day.

  Whose tasks: the same rule as "My tasks" (assignees.user), or "Assigned by me"
  (createdBy, given to someone else). Both are tasks the person can already open
  (canSee), so this page shows nothing new — the admin included.

  Reads stay on the existing list indexes, so no new index (and no prod script):
    open:  {assignees.user | createdBy, bucket:'open', rank in [M-01, next-01)}
           — an open task's rank IS its due key.
    done:  {assignees.user | createdBy, bucket:'done', rank <= rank(start of M)}
           — a done task's rank falls as completedAt rises, so this is "finished
           since M began"; a done task due in M finished before M began was on
           time and in an earlier month, so it is in no group.
  The month's set is one person's work, so the grouping, filters and sort run in
  one aggregation over it; the page is a keyset over (sort key, _id).
*/
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import staffTaskRepository, { LIST_PROJECTION } from '../repositories/staffTaskRepository.js';
import staffTaskListRepository from '../repositories/staffTaskListRepository.js';
import staffProjectRepository from '../repositories/staffProjectRepository.js';
import { shape, placeOf, todayIST, timeIST, PRIORITY_LABELS } from './staffTaskService.js';

const TASK_PRIORITIES = Object.keys(PRIORITY_LABELS);

export const MONTH_PAGE_SIZE = 50;
/** The month's lists and projects offered in the filter (the person's own, so few). */
const PLACES_MAX = 100;
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The earliest month offered: tasks began in 2025. */
const FIRST_MONTH = '2025-01';

export const MONTH_GROUPS = Object.freeze(['all', 'completed', 'overdue', 'pending']);
export const MONTH_SORTS = Object.freeze({
  due: 1, // earliest due first, no due date last
  completed: -1, // most recently finished first, not finished last
  priority: 1, // urgent first
  title: 1,
  number: -1, // newest task first
});
export const MONTH_WHO = Object.freeze(['me', 'byMe']);
export const MONTH_TIMING = Object.freeze(['late', 'onTime']);
export const MONTH_STATUSES = Object.freeze(['todo', 'in_progress', 'done']);

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);
const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM' → its IST bounds: due-day strings and completion instants. */
export function monthBounds(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw fail('Pick a month.', 400);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const next = mo === 12 ? { y: y + 1, mo: 1 } : { y, mo: mo + 1 };
  const firstDay = `${y}-${pad(mo)}-01`;
  const nextFirstDay = `${next.y}-${pad(next.mo)}-01`;
  return {
    month: `${y}-${pad(mo)}`,
    firstDay,
    nextFirstDay,
    // IST midnight on the 1st, as an instant.
    start: new Date(Date.UTC(y, mo - 1, 1) - IST_OFFSET_MS),
    end: new Date(Date.UTC(next.y, next.mo - 1, 1) - IST_OFFSET_MS),
  };
}

/** The current IST month, 'YYYY-MM'. */
export const thisMonthIST = (now = new Date()) => todayIST(now).slice(0, 7);

function cleanMonth(raw, now) {
  const b = monthBounds(raw || thisMonthIST(now));
  // Nothing is due or done far ahead; a year out covers any plan.
  const latest = monthBounds(thisMonthIST(new Date(now.getTime() + 366 * DAY_MS))).month;
  if (b.month < FIRST_MONTH || b.month > latest) throw fail('Pick a month between Jan 2025 and next year.', 400);
  return b;
}

const oneOf = (raw, values, what) => {
  if (raw == null || raw === '') return null;
  if (!values.includes(raw)) throw fail(`Invalid ${what}.`, 400);
  return raw;
};
const objectId = (raw, what) => {
  if (!mongoose.isValidObjectId(raw)) throw fail(`Invalid ${what}.`, 400);
  return new mongoose.Types.ObjectId(String(raw));
};

/*
  The keyset cursor carries the sort it was made for: a cursor from "by due
  date" used under "by title" would skip rows, so it is refused instead.
*/
const encodeCursor = (sort, row) => Buffer.from(JSON.stringify({ s: sort, k: row.k, i: idOf(row._id) })).toString('base64url');
function decodeCursor(raw, sort) {
  if (!raw) return null;
  try {
    const { s, k, i } = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    const kindOk = sort === 'number' ? Number.isInteger(k) : typeof k === 'string';
    if (s !== sort || !kindOk || !mongoose.isValidObjectId(i)) throw new Error('bad');
    return { k, id: new mongoose.Types.ObjectId(i) };
  } catch {
    throw fail('Invalid page cursor.', 400);
  }
}

/** Whose tasks, as the leading equality of an existing list index. */
function whoMatch(actor, who) {
  return who === 'byMe'
    ? { key: { createdBy: actor._id }, rest: { 'assignees.user': { $ne: actor._id } } }
    : { key: { 'assignees.user': actor._id }, rest: {} };
}

/** The month's tasks for `actor` — index-bounded, see the header. */
function baseMatch(actor, who, b) {
  const { key, rest } = whoMatch(actor, who);
  return {
    ...rest,
    $or: [
      { ...key, bucket: 'open', rank: { $gte: b.firstDay, $lt: b.nextFirstDay } },
      {
        ...key,
        bucket: 'done',
        rank: { $lte: placeOf({ status: 'done', completedAt: b.start }).rank },
        // Finished in M, or due in M (and so finished late, after M).
        $or: [{ completedAt: { $lt: b.end } }, { dueOn: { $gte: b.firstDay, $lt: b.nextFirstDay } }],
      },
    ],
  };
}

/** The status / priority / list / project narrowing (the group and lateness come later). */
async function filterMatch({ status, priority, place }) {
  const out = {};
  const st = oneOf(status, MONTH_STATUSES, 'status');
  // A retired 'waiting' reads as in progress (shownStatus).
  if (st) out.status = st === 'in_progress' ? { $in: ['in_progress', 'waiting'] } : st;
  const pr = oneOf(priority, TASK_PRIORITIES, 'priority');
  if (pr) out.priority = pr;
  if (place) {
    const [kind, id] = String(place).split(':');
    if (kind === 'none') { out.list = null; out.project = null; }
    else if (kind === 'list') out.list = objectId(id, 'list');
    else if (kind === 'project') out.project = objectId(id, 'project');
    else if (kind === 'folder') {
      const lists = await staffTaskListRepository.findInFolder(objectId(id, 'folder'));
      out.list = { $in: lists.map((l) => l._id) };
    } else throw fail('Invalid list or project.', 400);
  }
  return out;
}

/** Per-row flags, computed in the database so counts, filters and pages agree. */
function flagStage(b, today, now) {
  const dueIn = { $and: [{ $gte: ['$dueOn', b.firstDay] }, { $lt: ['$dueOn', b.nextFirstDay] }] };
  // The deadline instant: the due minute (IST), or the next IST midnight when untimed.
  const deadline = {
    $add: [
      { $dateFromString: { dateString: { $concat: ['$dueOn', 'T', { $ifNull: ['$dueTime', '00:00'] }, ':00'] }, timezone: 'Asia/Kolkata', onError: null, onNull: null } },
      { $cond: [{ $ifNull: ['$dueTime', false] }, 0, DAY_MS] },
    ],
  };
  const hasDue = { $eq: [{ $type: '$dueOn' }, 'string'] };
  const openLate = {
    $and: [
      { $eq: ['$bucket', 'open'] }, hasDue,
      { $or: [{ $lt: ['$dueOn', today] }, { $and: [{ $eq: ['$dueOn', today] }, { $ifNull: ['$dueTime', false] }, { $lte: ['$dueTime', now] }] }] },
    ],
  };
  // A date compares above null, so an unreadable due day must not count as late.
  const doneLate = { $and: [{ $eq: ['$bucket', 'done'] }, hasDue, {
    $let: { vars: { d: deadline }, in: { $and: [{ $ne: ['$$d', null] }, { $gte: ['$completedAt', '$$d'] }] } },
  }] };
  return {
    $addFields: {
      _dueIn: { $and: [hasDue, dueIn] },
      _late: { $or: [openLate, doneLate] },
      _completedIn: { $and: [{ $eq: ['$bucket', 'done'] }, { $gte: ['$completedAt', b.start] }, { $lt: ['$completedAt', b.end] }] },
    },
  };
}

const GROUP_EXPR = {
  completed: '$_completedIn',
  overdue: { $and: ['$_dueIn', '$_late'] },
  pending: { $and: ['$_dueIn', { $eq: ['$bucket', 'open'] }, { $not: ['$_late'] }] },
};

/** The sort key `k`: one type per sort, so the keyset compares like with like. */
const SORT_KEY = {
  due: { $concat: [{ $ifNull: ['$dueOn', '9999-12-31'] }, ' ', { $ifNull: ['$dueTime', '99:99'] }] },
  // Not finished sorts after every finished task (newest first).
  completed: { $ifNull: [{ $dateToString: { date: '$completedAt', format: '%Y-%m-%dT%H:%M:%S.%LZ' } }, '0'] },
  priority: { $indexOfArray: [['urgent', 'high', 'normal', 'low'], '$priority'] },
  title: { $toLower: '$title' },
  number: '$number',
};

/** The keyset clause: after the cursor's row, in the sort's direction (ties by _id, same way). */
function afterCursor(c, dir) {
  if (!c) return null;
  const op = dir === 1 ? '$gt' : '$lt';
  return { $or: [{ k: { [op]: c.k } }, { k: c.k, _id: { [op]: c.id } }] };
}

/** Names for the month's lists and projects (the filter's choices). */
async function placesOf(rows) {
  const listIds = [...new Set(rows.map((r) => idOf(r.list)).filter(Boolean))].slice(0, PLACES_MAX);
  const projectIds = [...new Set(rows.map((r) => idOf(r.project)).filter(Boolean))].slice(0, PLACES_MAX);
  const [lists, projects] = await Promise.all([
    listIds.length ? staffTaskListRepository.findByIds(listIds) : [],
    projectIds.length ? staffProjectRepository.findByIds(projectIds) : [],
  ]);
  const folderIds = [...new Set(lists.map((l) => idOf(l.folder)).filter(Boolean))];
  const folders = folderIds.length ? await staffTaskListRepository.findByIds(folderIds) : [];
  const folderName = new Map(folders.map((f) => [idOf(f._id), f.name]));
  return {
    lists: lists.map((l) => ({ id: idOf(l._id), name: l.name, folder: l.folder ? { id: idOf(l.folder), name: folderName.get(idOf(l.folder)) || '' } : null }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    projects: projects.map((p) => ({ id: idOf(p._id), name: p.name || `P-${p.number}` })).sort((a, b) => a.name.localeCompare(b.name)),
    hasNone: rows.some((r) => !r.list && !r.project),
  };
}

/**
 * One page of `actor`'s month.
 *
 * @param {object} actor
 * @param {{ month?: string, group?: string, who?: 'me'|'byMe', status?: string, priority?: string,
 *           place?: string, timing?: 'late'|'onTime', sort?: string, cursor?: string }} opts
 *   `place` is 'list:<id>', 'folder:<id>', 'project:<id>' or 'none'.
 *   The first page (no cursor) also carries the month's counts and filter choices.
 */
export async function listMonth(actor, { month, group, who, status, priority, place, timing, sort, cursor } = {}, { now = new Date() } = {}) {
  const b = cleanMonth(month, now);
  const g = oneOf(group, MONTH_GROUPS, 'group') || 'all';
  const w = oneOf(who, MONTH_WHO, 'whose tasks') || 'me';
  const tm = oneOf(timing, MONTH_TIMING, 'timing');
  const s = Object.hasOwn(MONTH_SORTS, sort ?? '') ? sort : 'due';
  if (sort && s !== sort) throw fail('Invalid sort.', 400);
  const dir = MONTH_SORTS[s];
  const after = decodeCursor(cursor, s);
  const today = todayIST(now);
  const clock = timeIST(now);

  const head = [
    { $match: { ...baseMatch(actor, w, b), ...(await filterMatch({ status, priority, place })) } },
    flagStage(b, today, clock),
    // In the month at all: due in it, or finished in it.
    { $match: { $expr: { $or: ['$_dueIn', '$_completedIn'] } } },
  ];
  const narrow = { $and: [
    g === 'all' ? true : GROUP_EXPR[g],
    tm === 'late' ? '$_late' : tm === 'onTime' ? { $not: ['$_late'] } : true,
  ] };
  const keyset = afterCursor(after, dir);
  const rows = await staffTaskRepository.aggregateMonth([
    ...head,
    { $match: { $expr: narrow } },
    { $addFields: { k: SORT_KEY[s] } },
    ...(keyset ? [{ $match: keyset }] : []),
    { $sort: { k: dir, _id: dir } },
    { $limit: MONTH_PAGE_SIZE + 1 },
    { $project: { ...LIST_PROJECTION, k: 1, _late: 1, _completedIn: 1, _dueIn: 1 } },
  ]);
  const more = rows.length > MONTH_PAGE_SIZE;
  const page = more ? rows.slice(0, MONTH_PAGE_SIZE) : rows;

  const tasks = page.map((t) => ({
    ...shape(t, actor, { today, now: clock }),
    month: {
      late: t._late === true,
      completed: t._completedIn === true,
      overdue: t._dueIn === true && t._late === true,
      pending: t._dueIn === true && t.bucket === 'open' && t._late !== true,
    },
  }));
  const out = { month: b.month, tasks, nextCursor: more ? encodeCursor(s, page[page.length - 1]) : null, sort: s };
  if (after) return out;

  // First page: the chips' counts (filters applied, but not the group or lateness, so
  // the chips stay put as you click them) and the lists / projects to filter by.
  const [counts] = await staffTaskRepository.aggregateMonth([
    ...head,
    {
      $group: {
        _id: null,
        all: { $sum: 1 },
        completed: { $sum: { $cond: [GROUP_EXPR.completed, 1, 0] } },
        overdue: { $sum: { $cond: [GROUP_EXPR.overdue, 1, 0] } },
        pending: { $sum: { $cond: [GROUP_EXPR.pending, 1, 0] } },
        finishedLate: { $sum: { $cond: [{ $and: ['$_completedIn', '$_late'] }, 1, 0] } },
        lists: { $addToSet: '$list' },
        projects: { $addToSet: '$project' },
        none: { $max: { $and: [{ $not: ['$list'] }, { $not: ['$project'] }] } },
      },
    },
  ]);
  const places = await placesOf([
    ...(counts?.lists ?? []).filter(Boolean).map((list) => ({ list })),
    ...(counts?.projects ?? []).filter(Boolean).map((project) => ({ project })),
    ...(counts?.none ? [{}] : []),
  ]);
  return {
    ...out,
    counts: {
      all: counts?.all ?? 0,
      completed: counts?.completed ?? 0,
      overdue: counts?.overdue ?? 0,
      pending: counts?.pending ?? 0,
      finishedLate: counts?.finishedLate ?? 0,
    },
    places,
  };
}
