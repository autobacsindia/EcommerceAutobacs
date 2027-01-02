/**
 * Attendance alarms: the reasons staff give, and telling the team head
 * (owner decisions 2026-12-06).
 *
 * The PHONE rings — it knows the shift, the break and the work-site circle, and
 * must ring with no internet. The server:
 *   - stores the answer                     POST /hr/me/attendance-reasons
 *   - lists answers for HR / the team head  GET  /hr/attendance-reasons?date=
 *   - tells the head about every answer, and (cron, every 5 min) about an alarm
 *     nobody answered after all its repeats — computed here from punches and
 *     answers, so it works even when the phone is off or offline.
 *
 * A reason is information only. It never changes the attendance day, late
 * marks or pay; those keep their own rules and screens.
 *
 * Idempotent: an answer is keyed (employee, clientId); a head notification is
 * keyed by the event, so a cron rerun, a retry or a second instance sends one.
 */
import mongoose from 'mongoose';
import attendanceReasonRepository from '../../../repositories/hr/attendanceReasonRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import teamOverviewRepository from '../../../repositories/hr/teamOverviewRepository.js';
import userRepository from '../../../repositories/userRepository.js';
import { isOffice, officeUserIds } from './adminExempt.js';
import { isAdminUser, isHrOrAdmin, isActiveStaffUser } from '../../../middleware/hrAuth.js';
import {
  ALARM_KINDS, ALARM_CHOICES_BY_KIND, DATE_RE,
} from '../../../config/hr.js';
import { getHrSettings } from '../settings.js';
import { notifyEmployee } from '../notify/index.js';
import { loadFacts } from '../team/facts.js';
import { shiftOf, holidaysFor, dayKind } from '../team/rules.js';
import {
  istDate, addDays, shiftWindow, MINUTE_MS, DAY_MS,
} from './time.js';
import { fail } from './errors.js';

const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const REASON_MIN = 3;
const REASON_MAX = 500;
const FUTURE_SKEW_MS = 5 * MINUTE_MS;
const PAST_LIMIT_MS = 2 * DAY_MS; // an offline answer older than this is refused
const LATE_MAX_MS = 12 * 60 * MINUTE_MS;
// 'overtime' is the stored name of "I'm still working" (clock-out alarm): it only
// moves the reminder. Phones send it, so the name stays; it is never paid.
export const STAY_MIN = 15;
export const STAY_MAX = 720;
const PAGE_MAX = 50;
const BATCH = 300;
/** An escalation more than this late (cron down) is dropped, never sent stale. */
const ESCALATE_WINDOW_MIN = 180;
/** Extra minutes after the last ring before the head is told. */
const ESCALATE_GRACE_MIN = 5;

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const isActiveHead = (u) => isActiveStaffUser(u) && u.staff?.isHead === true;

const HHMM = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
});
export const clockText = (at) => HHMM.format(new Date(at)).replace(/\s/g, ' ').toLowerCase();

// ── Input ────────────────────────────────────────────────────────────────────
/**
 * Validates an answer. Pure (now is passed in) so every rule is unit-tested.
 * `choice: null` is allowed only for left_area: "the phone saw me leave, I have
 * not answered yet".
 */
export function cleanReasonInput(body = {}, now = new Date()) {
  const clientId = String(body.clientId ?? '');
  if (!CLIENT_ID_RE.test(clientId)) throw fail('clientId must be 8–64 letters, digits, - or _', 400);
  const { kind } = body;
  if (!ALARM_KINDS.includes(kind)) throw fail(`kind must be ${ALARM_KINDS.join(', ')}`, 400);

  const choice = body.choice == null || body.choice === '' ? null : String(body.choice);
  if (choice === null && kind !== 'left_area') throw fail('Pick an answer', 400);
  if (choice !== null && !ALARM_CHOICES_BY_KIND[kind].includes(choice)) throw fail('That answer does not fit this alarm', 400);

  const reason = String(body.reason ?? '').trim().replace(/\s+/g, ' ');
  if (choice !== null && reason.length < REASON_MIN) throw fail('Please write the reason', 400);
  if (reason.length > REASON_MAX) throw fail(`Keep the reason under ${REASON_MAX} characters`, 400);

  const eventAt = body.eventAt ? new Date(body.eventAt) : new Date(now);
  if (Number.isNaN(eventAt.getTime())) throw fail('eventAt is not a valid time', 400);
  if (eventAt - now > FUTURE_SKEW_MS) throw fail("Your phone's clock is ahead. Set the time automatically and try again.", 400);
  if (now - eventAt > PAST_LIMIT_MS) throw fail('This alarm is too old to answer. Please tell HR instead.', 400);

  let expectedAt = null;
  if (choice === 'late') {
    expectedAt = new Date(body.expectedAt);
    if (!body.expectedAt || Number.isNaN(expectedAt.getTime())) throw fail('When will you arrive?', 400);
    if (expectedAt <= now) throw fail('Pick an arrival time later than now', 400);
    if (expectedAt - now > LATE_MAX_MS) throw fail('Pick an arrival time within the next 12 hours', 400);
  }
  let overtimeMinutes = null;
  if (choice === 'overtime') {
    overtimeMinutes = Number(body.overtimeMinutes);
    if (!Number.isInteger(overtimeMinutes) || overtimeMinutes < STAY_MIN || overtimeMinutes > STAY_MAX) {
      throw fail(`Pick a time from ${STAY_MIN} minutes to ${STAY_MAX / 60} hours`, 400);
    }
  }
  return {
    clientId, kind, choice, reason, eventAt, expectedAt, overtimeMinutes, date: istDate(eventAt),
  };
}

export function shapeReason(r, employee = null) {
  return {
    id: String(r._id),
    clientId: r.clientId,
    date: r.date,
    kind: r.kind,
    choice: r.choice ?? null,
    reason: r.reason || '',
    eventAt: r.eventAt,
    answeredAt: r.answeredAt || null,
    expectedAt: r.expectedAt || null,
    overtimeMinutes: r.overtimeMinutes ?? null,
    headNotified: !!r.headNotifiedAt,
    createdAt: r.createdAt,
    ...(employee ? {
      employee: {
        id: String(employee._id), name: employee.name, employeeCode: employee.employeeCode || '', team: employee.team || '',
      },
    } : {}),
  };
}

// ── Team head notes ──────────────────────────────────────────────────────────
const CHOICE_TEXT = {
  late: 'running late',
  not_coming: 'not coming in',
  working_outside: 'working outside',
  overtime: 'still working',
  forgot: 'forgot to clock out',
  left_early: 'left early',
  official_work: 'out on official work',
  on_break: 'on a break',
  left_for_day: 'left for the day',
  other: 'outside the work site',
};

/** Bell note to the employee's active team head(s) and `watchers` (profiles), never to the person themself. Never throws. */
export async function notifyHeads(employee, {
  key, type, title, body, path = '/today', watchers = [],
}) {
  try {
    const heads = employee?.team ? (await userRepository.findTeamHeads([employee.team])).filter((u) => !sameId(u._id, employee.user)) : [];
    const profiles = [...(heads.length ? await employeeRepository.findByUsers(heads.map((u) => u._id)) : []), ...watchers];
    let sent = 0;
    for (const p of profiles) {
      if (p.status === 'exited') continue;
      const r = await notifyEmployee({
        employeeId: p._id, type, key: `${key}:${p._id}`, title, body, path,
      });
      if (r.status === 'queued') sent += 1;
    }
    return { sent };
  } catch {
    return { sent: 0 };
  }
}

function answerNote(employee, r) {
  const name = employee.name || 'Someone';
  let detail = CHOICE_TEXT[r.choice] || 'answered an alarm';
  if (r.choice === 'late' && r.expectedAt) detail = `running late, arriving by ${clockText(r.expectedAt)}`;
  if (r.choice === 'overtime' && r.overtimeMinutes) detail = `still working, for ${formatMinutes(r.overtimeMinutes)} more`;
  return { title: `${name}: ${detail}`, body: r.reason ? `"${r.reason}"` : 'No reason given.' };
}

export function formatMinutes(m) {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (!h) return `${mm} min`;
  return mm ? `${h} h ${mm} min` : `${h} h`;
}

// ── The app's answer ─────────────────────────────────────────────────────────
/**
 * Save an answer (or, for left_area, the unanswered alarm). Returns
 * { reason, replay, created }: `created` = a new row (201), else an existing
 * one was answered or replayed (200). A replay of an answered row returns it
 * unchanged.
 */
export async function submitReason(employee, body, { now = new Date() } = {}) {
  if (employee.status === 'exited') throw fail('Your employment has ended.', 403);
  const input = cleanReasonInput(body, now);
  const answered = input.choice !== null;
  const set = answered ? {
    choice: input.choice,
    reason: input.reason,
    answeredAt: now,
    expectedAt: input.expectedAt,
    overtimeMinutes: input.overtimeMinutes,
  } : {};

  let row = await attendanceReasonRepository.findByClientId(employee._id, input.clientId);
  let replay = !!row;
  let created = false;
  if (row && row.kind !== input.kind) throw fail('That alarm id is already used for something else', 409);
  if (!row) {
    try {
      row = (await attendanceReasonRepository.create({
        employee: employee._id,
        team: employee.team || '',
        clientId: input.clientId,
        date: input.date,
        kind: input.kind,
        eventAt: input.eventAt,
        pending: !answered,
        ...set,
      })).toObject();
      created = true;
    } catch (err) {
      if (err?.code !== 11000) throw err;
      row = await attendanceReasonRepository.findByClientId(employee._id, input.clientId);
      replay = true;
    }
  }
  // An unanswered left-area row being answered now (the same clientId).
  if (row.pending && answered) {
    row = await attendanceReasonRepository.answerPending(employee._id, input.clientId, set)
      || await attendanceReasonRepository.findByClientId(employee._id, input.clientId);
    replay = false;
  }
  if (!replay && row.choice) {
    await notifyHeads(employee, { key: `reason:${row._id}`, type: 'attendance_reason', ...answerNote(employee, row) });
  }
  return { reason: shapeReason(row), replay, created };
}

/** The app's own answers for one day (Today screen + alarm scheduling). */
export async function myReasons(employee, date) {
  return (await attendanceReasonRepository.listForDay(employee._id, date)).map((r) => shapeReason(r));
}

// ── HR / head list ───────────────────────────────────────────────────────────
function encodeCursor(row) {
  return Buffer.from(`${new Date(row.createdAt).toISOString()}|${row._id}`).toString('base64url');
}
function decodeCursor(c) {
  try {
    const [at, id] = Buffer.from(String(c), 'base64url').toString().split('|');
    const d = new Date(at);
    if (Number.isNaN(d.getTime()) || !mongoose.isValidObjectId(id)) return null;
    return { at: d, id: new mongoose.Types.ObjectId(id) };
  } catch { return null; }
}

/**
 * GET /hr/attendance-reasons?date=&team=&cursor=&limit=
 * HR/admin see everyone (optionally one team); an active team head sees their
 * own team. Anyone else: 404, like every HR list.
 */
export async function listReasons(actor, {
  date, team, cursor, limit,
} = {}, now = new Date()) {
  const hr = isHrOrAdmin(actor);
  if (!hr && !isActiveHead(actor)) throw fail('Not found', 404);
  const day = date ? String(date) : istDate(now);
  if (!DATE_RE.test(day)) throw fail('date must be YYYY-MM-DD', 400);
  const lim = Math.min(Math.max(Number(limit) || 25, 1), PAGE_MAX);
  const after = cursor ? decodeCursor(cursor) : null;
  if (cursor && !after) throw fail('Bad cursor', 400);

  const filter = { date: day };
  const teamFilter = hr ? (team ? String(team).slice(0, 60) : null) : actor.staff.team;
  if (teamFilter) filter.team = teamFilter;
  if (after) filter.$or = [{ createdAt: { $lt: after.at } }, { createdAt: after.at, _id: { $lt: after.id } }];

  const rows = await attendanceReasonRepository.listPage(filter, lim + 1);
  const hasMore = rows.length > lim;
  const page = hasMore ? rows.slice(0, lim) : rows;
  const ids = [...new Set(page.map((r) => String(r.employee)))];
  const emps = ids.length ? await employeeRepository.list({ _id: { $in: ids } }, {
    select: 'name employeeCode team user', sort: { _id: 1 }, limit: ids.length,
  }) : [];
  const byId = new Map(emps.map((e) => [String(e._id), e]));
  return {
    date: day,
    items: page
      // A head never reads their own row through the team list;
      // admins see everything.
      .filter((r) => hr || isAdminUser(actor) || !sameId(byId.get(String(r.employee))?.user, actor._id))
      .map((r) => shapeReason(r, byId.get(String(r.employee)) || { _id: r.employee, name: 'Former employee' })),
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
  };
}

// ── Escalation (cron) ────────────────────────────────────────────────────────
/**
 * Should the head be told that `kind` went unanswered? Pure, unit-tested.
 *   punch    { count, last } for that date, or null
 *   answers  that employee's answers for that date (kind, choice, expectedAt,
 *            overtimeMinutes, answeredAt), any order
 * Returns { due, reason, at?, round? }. `round` keys the notification, so a new
 * promise ("late until 11:30", "1 h more") that is broken again is a new
 * note, and the same broken promise is only ever one note.
 */
export function escalationDue({
  kind, date, now, shift, holidayDates, leaveHalves = 0, punch = null, answers = [], settings,
}) {
  const on = kind === 'clock_in' ? settings.alarmClockIn !== false : settings.alarmClockOut !== false;
  if (!on) return { due: false, reason: 'switched_off' };
  const k = dayKind({
    date, shift, holidayDates, leaveHalves,
  });
  if (k.off) return { due: false, reason: k.off };
  if (k.leaveHalves >= 2) return { due: false, reason: 'leave' };
  const { start, end } = shiftWindow(date, shift);
  const mine = answers.filter((a) => a.kind === kind && a.choice).sort((a, b) => new Date(a.answeredAt || a.createdAt) - new Date(b.answeredAt || b.createdAt));
  const last = mine[mine.length - 1] || null;
  let at;
  if (kind === 'clock_in') {
    if (k.leaveHalves > 0) return { due: false, reason: 'leave' };
    if (punch && punch.count > 0) return { due: false, reason: 'punched' };
    if (last && last.choice !== 'late') return { due: false, reason: 'answered' };
    at = last?.expectedAt ? new Date(last.expectedAt) : new Date(start.getTime() + (shift.graceMinutes || 0) * MINUTE_MS);
  } else {
    if (!punch || !punch.count || punch.last === 'out') return { due: false, reason: 'not_open' };
    if (last && last.choice !== 'overtime') return { due: false, reason: 'answered' };
    at = last?.overtimeMinutes
      ? new Date(Math.max(end.getTime(), new Date(last.answeredAt || last.createdAt).getTime()) + last.overtimeMinutes * MINUTE_MS)
      : end;
  }
  const repeats = Math.max(1, Number(settings.alarmRepeatTimes) || 3);
  const every = Math.max(1, Number(settings.alarmRepeatMinutes) || 5);
  const dueAt = new Date(at.getTime() + ((repeats - 1) * every + ESCALATE_GRACE_MIN) * MINUTE_MS);
  if (now < dueAt) return { due: false, reason: 'not_yet' };
  if (now - dueAt > ESCALATE_WINDOW_MIN * MINUTE_MS) return { due: false, reason: 'stale' };
  return {
    due: true, reason: 'due', at, round: at.toISOString(),
  };
}

const ESCALATION_TEXT = {
  clock_in: (name, at) => ({
    title: `${name} hasn't clocked in`,
    body: `The clock-in alarm rang from ${clockText(at)} and nobody answered.`,
  }),
  clock_out: (name, at) => ({
    title: `${name} is still clocked in`,
    body: `The clock-out alarm rang from ${clockText(at)} and nobody answered.`,
  }),
  left_area: (name, at) => ({
    title: `${name} left the work site`,
    body: `Left at ${clockText(at)} without a break or clock-out, and hasn't said why.`,
  }),
};

/** Cron: tell heads about alarms nobody answered. Idempotent by key. */
export async function sendAlarmEscalations(now = new Date()) {
  const settings = await getHrSettings();
  const result = {
    checked: 0, escalated: 0, leftArea: 0,
  };
  const repeats = Math.max(1, Number(settings.alarmRepeatTimes) || 3);
  const every = Math.max(1, Number(settings.alarmRepeatMinutes) || 5);
  const office = await officeUserIds();
  // Admins and HR who asked to hear about everyone (notify/alertChoices.js).
  const watchers = (await employeeRepository.findByUsers([...office], 'user status alerts')).filter((p) => p.alerts?.team === true);

  // 1. Left the work site, never answered.
  if (settings.alarmLeftArea !== false) {
    const before = new Date(now.getTime() - ((repeats - 1) * every + ESCALATE_GRACE_MIN) * MINUTE_MS);
    const rows = await attendanceReasonRepository.listUnanswered(before, BATCH);
    const emps = rows.length ? await employeeRepository.list({ _id: { $in: [...new Set(rows.map((r) => String(r.employee)))] } }, {
      select: 'name team user status', sort: { _id: 1 }, limit: rows.length,
    }) : [];
    const byId = new Map(emps.map((e) => [String(e._id), e]));
    for (const r of rows) {
      const e = byId.get(String(r.employee));
      // Claim first: a second instance finds it taken and sends nothing.
      const claimed = await attendanceReasonRepository.markHeadNotified(r._id, now);
      if (!claimed.modifiedCount || !e || e.status === 'exited' || isOffice(e, office)) continue;
      if (now - r.eventAt > (ESCALATE_WINDOW_MIN + (repeats - 1) * every) * MINUTE_MS) continue; // stale
      await notifyHeads(e, { key: `alarm_head:left_area:${r._id}`, type: 'attendance_unanswered', ...ESCALATION_TEXT.left_area(e.name, r.eventAt), watchers });
      result.leftArea += 1;
    }
  }

  // 2. Not clocked in / not clocked out, never answered (from punches, so a dead phone still counts).
  const kinds = [settings.alarmClockIn !== false && 'clock_in', settings.alarmClockOut !== false && 'clock_out'].filter(Boolean);
  if (!kinds.length) return result;
  const today = istDate(now);
  const dates = [addDays(today, -1), today];
  const query = { status: { $in: ['active', 'notice'] }, user: { $type: 'objectId' }, manualAttendance: { $ne: true } };
  let afterId = null;
  for (;;) {
    const employees = await teamOverviewRepository.employeesPage(query, afterId, BATCH);
    if (!employees.length) break;
    afterId = employees[employees.length - 1]._id;
    const [facts, answers] = await Promise.all([
      loadFacts(employees, dates),
      attendanceReasonRepository.listForEmployeesDates(employees.map((e) => e._id), dates),
    ]);
    const answersBy = new Map();
    for (const a of answers) {
      const k = `${a.employee}|${a.date}`;
      if (!answersBy.has(k)) answersBy.set(k, []);
      answersBy.get(k).push(a);
    }
    for (const e of employees) {
      if (isOffice(e, office)) continue; // admins and HR are never chased
      const id = String(e._id);
      const holidayDates = holidaysFor(facts.holidays, e.workSites);
      for (const date of dates) {
        const shift = shiftOf(e, facts.shifts, facts.defaultShift, date);
        for (const kind of kinds) {
          result.checked += 1;
          const r = escalationDue({
            kind,
            date,
            now,
            shift,
            holidayDates,
            settings,
            leaveHalves: facts.leaveBy.get(`${id}|${date}`)?.halves || 0,
            punch: facts.punchBy.get(`${id}|${date}`) || null,
            answers: answersBy.get(`${id}|${date}`) || [],
          });
          if (!r.due) continue;
          const sent = await notifyHeads(e, {
            key: `alarm_head:${kind}:${id}:${date}:${r.round}`, type: 'attendance_unanswered', ...ESCALATION_TEXT[kind](e.name, r.at), watchers,
          });
          if (sent.sent) result.escalated += 1;
        }
      }
    }
    if (employees.length < BATCH) break;
  }
  return result;
}
