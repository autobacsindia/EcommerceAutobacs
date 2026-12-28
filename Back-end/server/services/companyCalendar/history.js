/**
 * GET /staff/company-calendar/history: who changed what on the calendar, newest first. Read only,
 * from the two logs that already exist: each event's own changes, and HR's audit log for
 * holidays, salary dates, leave and home days.
 *
 *   admin       everything
 *   HR          HR events and HR's own records
 *   team head   their team's events
 *   others      403: they see an event's current state, not who edited it
 *
 * Reasons and places of leave are never sent; for those, HR opens the person's page.
 */
import repo from '../../repositories/companyEventRepository.js';
import hrAuditRepository from '../../repositories/hr/hrAuditRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import leaveRequestRepository from '../../repositories/hr/leaveRequestRepository.js';
import onDutyRequestRepository from '../../repositories/hr/onDutyRequestRepository.js';
import { isAdminUser, isHrOrAdmin } from '../../middleware/hrAuth.js';
import { assertStaff, editQuery, fail, idOf } from './access.js';

const PAGE = 30;
/** A team's newest events; older ones still show their own history when opened. */
const EVENTS_MAX = 1000;

/** The cursor holds how far each log was read: { e: [ms, id], h: [ms, id] }. */
const place = (row, at) => [new Date(row[at]).getTime(), String(row._id)];
const encode = (c) => Buffer.from(JSON.stringify(c)).toString('base64url');
function decode(raw) {
  if (!raw) return {};
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString());
    const read = (v, id) => (v === undefined ? undefined : Array.isArray(v) && Number.isSafeInteger(v[0]) && id.test(v[1]) ? { at: new Date(v[0]), id: v[1] } : null);
    const [e, h] = [read(c.e, /^[a-f\d]{24}:\d+$/), read(c.h, /^[a-f\d]{24}$/)];
    if (e !== null && h !== null) return { e, h };
  } catch { /* said below */ }
  throw fail('Please reload and try again.');
}

const shapeEvent = (c) => ({ key: c._id, kind: 'event', eventId: idOf(c.event), title: c.title, at: c.at, who: c.byName, action: c.action, note: c.note, changes: c.changes });

const change = (field, from, to) => ({ field, from, to });
const kindWords = (k) => (k === 'work_from_home' ? 'Everyone works from home' : 'Holiday');
function holidayRow(a, now) {
  const get = (f) => a.changes.find((c) => c.field === f);
  if (a.action === 'holiday.deleted') {
    const [day, ...name] = String(get('holiday')?.from ?? '').split(' ');
    return { action: 'removed', title: name.join(' ') || 'Holiday', day, changes: [] };
  }
  const created = a.action === 'holiday.created';
  const words = {
    date: (c) => change('day', c.from, c.to),
    name: (c) => change('name', c.from, c.to),
    kind: (c) => change('kind', kindWords(c.from), kindWords(c.to)),
    optional: (c) => change('optional', c.from ? 'Optional' : 'Office closed', c.to ? 'Optional' : 'Office closed'),
    sites: (c) => change('sites', c.from?.length ? 'Some work sites' : 'All work sites', c.to?.length ? 'Some work sites' : 'All work sites'),
  };
  return {
    action: created ? 'created' : 'edited',
    title: get('name')?.to || now?.name || 'Holiday',
    day: get('date')?.to || now?.date || '',
    changes: created ? [] : a.changes.filter((c) => words[c.field]).map((c) => words[c.field](c)),
  };
}
function salaryRow(a) {
  const c = a.changes.find((x) => x.field === 'paydayOverrides');
  const [was, is] = [c.from, c.to].map((list) => new Map((list || []).map((o) => [o.month, o.date])));
  const month = [...new Set([...is.keys(), ...was.keys()])].find((m) => was.get(m) !== is.get(m));
  const usual = 'The usual date';
  return { action: 'edited', title: 'Salary date', month: month || '', changes: month ? [change('salaryDate', was.get(month) || usual, is.get(month) || usual)] : [] };
}
function awayRow(a, { requests, people }) {
  const r = requests.get(idOf(a.entityId));
  return {
    action: a.action.endsWith('cancelled') ? 'cancelled' : 'approved',
    title: people.get(idOf(a.subject)) || 'Someone who has left',
    day: r?.from || '', endDay: r?.to || '', changes: [],
  };
}
async function shapeHr(rows) {
  const ids = (entity) => rows.filter((a) => a.entity === entity).map((a) => a.entityId);
  const [holidays, leave, duty, staff] = await Promise.all([
    holidayRepository.findByIds(ids('HrHoliday')),
    leaveRequestRepository.daysByIds(ids('LeaveRequest')),
    onDutyRequestRepository.daysByIds(ids('OnDutyRequest')),
    employeeRepository.namesByIds(rows.map((a) => a.subject).filter(Boolean)),
  ]);
  const byId = (list) => new Map(list.map((x) => [idOf(x._id), x]));
  const now = byId(holidays);
  const look = { requests: byId([...leave, ...duty]), people: new Map(staff.map((p) => [idOf(p._id), p.name])) };
  return rows.map((a) => ({
    key: idOf(a._id), at: a.createdAt, who: a.actorName, note: '',
    ...(a.entity === 'HrHoliday' ? { kind: now.get(idOf(a.entityId))?.kind === 'work_from_home' ? 'home' : 'holiday', ...holidayRow(a, now.get(idOf(a.entityId))) }
      : a.entity === 'HrSettings' ? { kind: 'salary', ...salaryRow(a) }
        : { kind: a.action.startsWith('work_from_home') ? 'home' : 'leave', ...awayRow(a, look) }),
  }));
}

export async function calendarHistory(actor, { cursor } = {}) {
  assertStaff(actor);
  const scope = editQuery(actor);
  if (!scope) throw fail('Only the people who run the calendar can see its history.', 403);
  const after = decode(cursor);
  const events = isAdminUser(actor) ? null : await repo.idsIn(scope, EVENTS_MAX);
  const [mine, hr] = await Promise.all([
    repo.changesAcross(events, after.e, PAGE + 1),
    isHrOrAdmin(actor) ? hrAuditRepository.calendarChanges(after.h, PAGE + 1) : [],
  ]);
  const merged = [...mine.map((row) => ({ log: 'e', at: row.at, row })), ...hr.map((row) => ({ log: 'h', at: row.createdAt, row }))].sort((a, b) => b.at - a.at);
  const page = merged.slice(0, PAGE);
  const last = (log, at) => { const x = page.filter((p) => p.log === log).pop(); return x ? place(x.row, at) : after[log] && [after[log].at.getTime(), after[log].id]; };
  const shapedHr = await shapeHr(page.filter((p) => p.log === 'h').map((p) => p.row));
  const hrRow = new Map(shapedHr.map((r) => [r.key, r]));
  return {
    changes: page.map((p) => (p.log === 'e' ? shapeEvent(p.row) : hrRow.get(idOf(p.row._id)))),
    next: merged.length > PAGE ? encode({ e: last('e', 'at'), h: last('h', 'createdAt') }) : null,
  };
}
