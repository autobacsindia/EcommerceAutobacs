/**
 * "Leave early" requests: going home an hour or two before the shift ends.
 * ask → team head (HR when there is no head) → approved | rejected | cancelled.
 * ONE approval decides it, because it is usually asked the same day; HR may answer
 * any waiting request, so a head who is away never blocks one.
 *
 * Effect (owner, 2026-12-31): an approved day has no early mark when the person
 * clocks out at the approved time or later. Nothing else changes: the punches
 * still decide present / half day / late (attendance/dayRules.js `earlyOut`).
 *
 * Invariants (tests/hrEarlyLeave.test.js):
 *   - one request per (employee, clientRequestId) and one live request per day, and
 *     never more than HrSettings.earlyLeavePerMonth live in a month. Checked in a
 *     transaction under the employee's leave lock, so racing submits are serialised
 *     and none of it depends on an index being built.
 *   - the time is checked by the SERVER against that day's shift and the limit.
 *   - asked before leaving, never after. An answer may come later: the day is
 *     recomputed then.
 *   - every decision is a CAS on (rev, status); nobody but an admin decides their own.
 */
import earlyLeaveRequestRepository, { LIVE_STATUSES, PENDING_STATUSES } from '../../../repositories/hr/earlyLeaveRequestRepository.js';
import leaveRequestRepository from '../../../repositories/hr/leaveRequestRepository.js';
import onDutyRequestRepository from '../../../repositories/hr/onDutyRequestRepository.js';
import leaveLedgerRepository from '../../../repositories/hr/leaveLedgerRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import counterRepository from '../../../repositories/counterRepository.js';
import { HHMM_RE } from '../../../config/hr.js';
import { canAccessEmployee, isHrOrAdmin, isActiveStaffUser } from '../../../middleware/hrAuth.js';
import { encodeCursor, decodeCursor, afterClause, sortSpec } from '../../../utils/listQuery.js';
import { recordHrAudit } from '../audit.js';
import { getHrSettings } from '../settings.js';
import { notifyEarlyLeaveDecided, notifyAwayCancelled } from '../notify/index.js';
import { notifyApprovers } from '../notify/approvalAlerts.js';
import { shiftFor } from '../attendance/dayService.js';
import {
  shiftOn, shiftWindow, weekday, monthDates, monthOf, MINUTE_MS,
} from '../attendance/time.js';
import { isValidDate, addDays, istToday } from './calendar.js';
import { holidayDatesInRange } from './holidays.js';
import {
  fail, isDup, isId, inTransaction, pageSize,
} from './common.js';
import { firstApprover, deciderStep, notifyAttendance } from './requests.js';

/** How far ahead it can be asked for. */
export const EL_AHEAD_DAYS = 30;
const CLIENT_ID_RE = /^[\w-]{8,64}$/;
const NEWEST = Object.freeze({ field: 'createdAt', dir: -1, type: 'date' });
const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const notFound = () => fail('Request not found', 404);
const byNameOf = (actor) => String(actor.name || actor.email || '').slice(0, 120);

export function shapeEarlyLeave(r, employee = null) {
  return {
    id: String(r._id),
    number: r.number,
    employee: String(r.employee),
    employeeName: employee?.name || undefined,
    employeeCode: employee?.employeeCode || undefined,
    date: r.date,
    leaveAt: r.leaveAt,
    minutesEarly: r.minutesEarly,
    reason: r.reason || '',
    status: r.status,
    decisions: (r.decisions || []).map((d) => ({
      step: d.step, decision: d.decision, by: String(d.by), byName: d.byName || '', at: d.at, note: d.note || '',
    })),
    cancelledAt: r.cancelledAt || null,
    rev: r.rev || 0,
    createdAt: r.createdAt,
  };
}

/** The instant of `leaveAt` within that day's shift (an overnight shift ends the next morning). */
const leaveInstant = (date, shift, leaveAt) => shiftWindow(date, { ...shiftOn(date, shift), end: leaveAt }).end;

const limitsOf = (settings) => ({
  maxMinutes: settings.earlyLeaveMaxMinutes ?? 120,
  perMonth: settings.earlyLeavePerMonth ?? 2,
});

/** Why this day cannot have a "leave early" at all, or ''. Reads only. */
async function dayProblem(employee, date, shift, now) {
  const today = istToday(now);
  if (employee.status === 'exited') return 'This cannot be asked for someone who has left';
  if (date < today) return 'Ask before you leave. For a past day, talk to HR.';
  if (date > addDays(today, EL_AHEAD_DAYS)) return `This can be asked for at most ${EL_AHEAD_DAYS} days ahead`;
  if ((shift.weeklyOff || []).includes(weekday(date)) || (await holidayDatesInRange(date, date, employee.workSites)).has(date)) {
    return 'That day is a day off';
  }
  const [leave, away] = await Promise.all([
    leaveRequestRepository.findOverlapping(employee._id, date, date),
    onDutyRequestRepository.findOverlapping(employee._id, date, date),
  ]);
  if (leave.length) return `You already have leave ${leave[0].number} on that day`;
  const duty = away.find((r) => r.kind !== 'work_from_home' && (r.days || []).some((d) => d.date === date && d.session !== 'first_half'));
  if (duty) return `You are already on duty that afternoon (${duty.number})`;
  return '';
}

const usedIn = (employeeId, date, session = null) => {
  const days = monthDates(monthOf(date));
  return earlyLeaveRequestRepository.findLiveInRange(employeeId, days[0], days[days.length - 1], session);
};
const limitText = (n) => `You have used your ${n} early ${n === 1 ? 'leaving' : 'leavings'} for this month. Apply for half-day leave instead.`;

/** What the form may offer for `date`: { ok, why, end, earliest, … }. The server checks again on submit. */
export async function earlyLeaveOptions(employee, date = istToday(), now = new Date()) {
  if (!isValidDate(date)) throw fail('date must be a real day, YYYY-MM-DD', 400);
  const [settings, shift, live] = await Promise.all([getHrSettings(), shiftFor(employee, date), usedIn(employee._id, date)]);
  const { maxMinutes, perMonth } = limitsOf(settings);
  const { start, end } = shiftOn(date, shift);
  const sameDay = live.find((r) => r.date === date);
  let why = '';
  if (!perMonth) why = 'Leaving early is not switched on. Ask HR.';
  else if (sameDay) why = `You already asked for that day (${sameDay.number})`;
  else if (live.length >= perMonth) why = limitText(perMonth);
  else why = await dayProblem(employee, date, shift, now);
  return {
    date, start, end, maxMinutes, graceMinutes: shift.earlyGraceMinutes ?? 10, perMonth, used: live.length, ok: !why, why,
    // The request already made for this day, so the app can show it instead of the form.
    request: sameDay ? {
      id: String(sameDay._id), number: sameDay.number, leaveAt: sameDay.leaveAt, status: sameDay.status,
    } : null,
  };
}

/** Ask to leave early. { request, replay }: replay = this clientRequestId was used already. */
export async function applyEarlyLeave(actor, employee, input = {}, { req = null, now = new Date() } = {}) {
  const clientRequestId = String(input.clientRequestId ?? '');
  if (!CLIENT_ID_RE.test(clientRequestId)) throw fail('clientRequestId must be 8–64 letters, digits, - or _', 400);
  const { date } = input;
  if (!isValidDate(date)) throw fail('date must be a real day, YYYY-MM-DD', 400);
  const leaveAt = String(input.leaveAt ?? '');
  if (!HHMM_RE.test(leaveAt)) throw fail('leaveAt must look like 15:30', 400);
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 3) throw fail('Say why you need to leave early (at least 3 characters)', 400);
  if (reason.length > 500) throw fail('Keep the reason under 500 characters', 400);

  const existing = await earlyLeaveRequestRepository.findByClientId(employee._id, clientRequestId);
  if (existing) return { request: shapeEarlyLeave(existing), replay: true };

  const [settings, shift] = await Promise.all([getHrSettings(), shiftFor(employee, date)]);
  const { maxMinutes, perMonth } = limitsOf(settings);
  if (!perMonth) throw fail('Leaving early is not switched on. Ask HR.', 422);
  const problem = await dayProblem(employee, date, shift, now);
  if (problem) throw fail(problem, 422);

  const window = shiftWindow(date, shift);
  const at = leaveInstant(date, shift, leaveAt);
  const minutesEarly = Math.round((window.end - at) / MINUTE_MS);
  const grace = shift.earlyGraceMinutes ?? 10;
  if (minutesEarly <= grace) throw fail(`You can leave up to ${grace} minutes before closing without asking. Pick an earlier time.`, 422);
  if (minutesEarly > maxMinutes || at <= window.start) {
    throw fail(`You can leave at most ${maxMinutes} minutes early. For longer, apply for half-day leave.`, 422);
  }
  if (at <= now) throw fail('That time has already passed. Pick a later time.', 422);

  const approver = await firstApprover(employee, settings);
  const number = `EL-${String(await counterRepository.next('early_leave_request')).padStart(4, '0')}`;
  try {
    const created = await inTransaction(async (session) => {
      await leaveLedgerRepository.lockEmployee(employee._id, session);
      const twin = await earlyLeaveRequestRepository.findByClientId(employee._id, clientRequestId, session);
      if (twin) return { row: twin, replay: true };
      const live = await usedIn(employee._id, date, session);
      const sameDay = live.find((r) => r.date === date);
      if (sameDay) throw fail(`You already asked for that day (${sameDay.number}). Cancel that one first.`, 409);
      if (live.length >= perMonth) throw fail(limitText(perMonth), 422);
      const row = await earlyLeaveRequestRepository.create({
        number,
        employee: employee._id,
        date,
        leaveAt,
        minutesEarly,
        reason,
        clientRequestId,
        status: approver ? 'pending_head' : 'pending_hr',
        approver,
        requestedBy: actor._id,
      }, session);
      await recordHrAudit({
        action: 'early_leave.applied', entity: 'EarlyLeaveRequest', entityId: row._id, subject: employee._id, actor, req, session,
        changes: [{ field: 'request', from: null, to: `${date} ${leaveAt}` }],
      });
      return { row, replay: false };
    });
    if (!created.replay) await notifyApprovers({ request: created.row, employee, actor, kind: 'early_leave' });
    return { request: shapeEarlyLeave(created.row), replay: created.replay };
  } catch (err) {
    if (!isDup(err)) throw err;
    const winner = await earlyLeaveRequestRepository.findByClientId(employee._id, clientRequestId);
    if (!winner) throw err;
    return { request: shapeEarlyLeave(winner), replay: true };
  }
}

const lastDecisionIs = (r, actor, decision) => {
  const d = (r?.decisions || []).at(-1);
  return !!d && sameId(d.by, actor._id) && d.decision === decision;
};

/** The request and its employee, if the caller may see that person's leave (else 404). */
async function visible(actor, requestId) {
  const request = isId(requestId) ? await earlyLeaveRequestRepository.findById(requestId) : null;
  const employee = request ? await employeeRepository.findById(request.employee) : null;
  if (!employee || !canAccessEmployee(actor, employee, 'leave')) throw notFound();
  return { request, employee };
}

/** Approve or reject. One answer is final. CAS on `rev`. */
export async function decideEarlyLeave(actor, requestId, { decision, note = '', rev } = {}, { req = null } = {}) {
  if (!['approved', 'rejected'].includes(decision)) throw fail("decision must be 'approved' or 'rejected'", 400);
  if (!Number.isInteger(rev)) throw fail('rev is required', 400);
  const cleanNote = String(note ?? '').trim().slice(0, 500);
  if (decision === 'rejected' && cleanNote.length < 3) throw fail('Say why this is not approved', 400);

  const { request, employee } = await visible(actor, requestId);
  if (!PENDING_STATUSES.includes(request.status) || request.rev !== rev) {
    if (lastDecisionIs(request, actor, decision)) return { request: shapeEarlyLeave(request, employee), replay: true };
    throw fail(PENDING_STATUSES.includes(request.status)
      ? 'This request changed since you opened it. Reload and try again.'
      : `This request is already ${request.status}`, 409);
  }
  const step = await deciderStep(actor, request, employee);
  if (step === 'self') throw fail('Someone else in HR (or an admin) must answer your own request', 403);
  if (!step) throw notFound();

  const updated = await inTransaction(async (session) => {
    const row = await earlyLeaveRequestRepository.transition(request._id, { rev, fromStatus: request.status }, { status: decision, approver: null }, {
      decisions: {
        step, decision, by: actor._id, byName: byNameOf(actor), at: new Date(), note: cleanNote,
      },
    }, session);
    if (!row) return null; // lost the CAS: someone else decided first
    await recordHrAudit({
      action: `early_leave.${step}_${decision}`, entity: 'EarlyLeaveRequest', entityId: request._id, subject: employee._id, actor, reason: cleanNote, req, session,
      changes: [{ field: 'status', from: request.status, to: decision }],
    });
    return row;
  });
  if (!updated) {
    const latest = await earlyLeaveRequestRepository.findById(request._id);
    if (lastDecisionIs(latest, actor, decision)) return { request: shapeEarlyLeave(latest, employee), replay: true };
    throw fail('Someone else decided this request first. Reload to see it.', 409);
  }
  // They may have left before the answer came.
  if (decision === 'approved') await notifyAttendance(employee._id, request.date, request.date);
  await notifyEarlyLeaveDecided({
    employeeId: employee._id, requestId: request._id, date: request.date, leaveAt: request.leaveAt, decision,
  });
  return { request: shapeEarlyLeave(updated, employee), replay: false };
}

/** Cancel: your own until the approved time has come; HR/admin any live one (the mark then counts again). */
export async function cancelEarlyLeave(actor, requestId, { asHr = false, reason = '', req = null, now = new Date() } = {}) {
  const request = isId(requestId) ? await earlyLeaveRequestRepository.findById(requestId) : null;
  const employee = request ? await employeeRepository.findById(request.employee) : null;
  if (!employee || (asHr ? !isHrOrAdmin(actor) : !sameId(employee.user, actor._id))) throw notFound();
  if (request.status === 'cancelled') return { request: shapeEarlyLeave(request, employee), replay: true };
  if (!LIVE_STATUSES.includes(request.status)) throw fail(`This request is already ${request.status}`, 409);
  const wasApproved = request.status === 'approved';
  if (wasApproved && !asHr && leaveInstant(request.date, await shiftFor(employee, request.date), request.leaveAt) <= now) {
    throw fail('That time has already come. Ask HR to cancel it.', 422);
  }
  const updated = await inTransaction(async (session) => {
    const row = await earlyLeaveRequestRepository.transition(
      request._id, { rev: request.rev, fromStatus: request.status }, { status: 'cancelled', approver: null, cancelledAt: new Date() }, null, session,
    );
    if (!row) return null;
    await recordHrAudit({
      action: 'early_leave.cancelled', entity: 'EarlyLeaveRequest', entityId: request._id, subject: employee._id, actor, reason: String(reason ?? '').trim().slice(0, 500), req, session,
      changes: [{ field: 'status', from: request.status, to: 'cancelled' }],
    });
    return row;
  });
  if (!updated) {
    const latest = await earlyLeaveRequestRepository.findById(request._id);
    if (latest?.status === 'cancelled') return { request: shapeEarlyLeave(latest, employee), replay: true };
    throw fail('This request changed while you were cancelling it. Reload and try again.', 409);
  }
  if (wasApproved) await notifyAttendance(employee._id, request.date, request.date);
  if (!sameId(employee.user, actor._id)) {
    await notifyAwayCancelled({
      employeeId: employee._id, requestId: request._id, from: request.date, to: request.date, kind: 'early_leave',
    });
  }
  return { request: shapeEarlyLeave(updated, employee), replay: false };
}

async function page(query, { cursor, limit } = {}) {
  const lim = pageSize(limit);
  const ac = afterClause(NEWEST, cursor ? decodeCursor('newest', NEWEST, cursor) : null);
  const rows = await earlyLeaveRequestRepository.page(ac ? { $and: [query, ac] } : query, { sort: sortSpec(NEWEST), limit: lim + 1 });
  const items = rows.slice(0, lim);
  const ids = [...new Set(items.map((r) => String(r.employee)))];
  const emps = ids.length ? await employeeRepository.list({ _id: { $in: ids } }, { select: 'name employeeCode', sort: { _id: 1 }, limit: ids.length }) : [];
  const byId = new Map(emps.map((e) => [String(e._id), e]));
  return {
    items: items.map((r) => shapeEarlyLeave(r, byId.get(String(r.employee)))),
    nextCursor: rows.length > lim ? encodeCursor('newest', NEWEST, items[items.length - 1]) : null,
  };
}

export const listEmployeeEarlyLeave = (employeeId, opts) => page({ employee: employeeId }, opts);

/** Waiting requests the caller may answer: HR sees all of them (a head may be away), a head their team's. */
export async function earlyLeaveInbox(actor, opts) {
  if (isHrOrAdmin(actor)) return page({ status: { $in: PENDING_STATUSES } }, opts);
  if (isActiveStaffUser(actor) && actor.staff.isHead === true) return page({ approver: actor._id, status: 'pending_head' }, opts);
  throw fail('Only team heads and HR answer these requests', 403);
}

export async function getEarlyLeave(actor, requestId) {
  const { request, employee } = await visible(actor, requestId);
  return shapeEarlyLeave(request, employee);
}

/** Requests for `date` that were not cancelled (the day's detail screen). */
export async function earlyLeaveRequestsOn(employeeId, date) {
  return (await earlyLeaveRequestRepository.findOnDate(employeeId, date)).map((r) => shapeEarlyLeave(r));
}

/** Approved leaving times for attendance: [{ date, leaveAt }]. */
export async function earlyLeaveDaysInRange(employeeId, from, to) {
  const rows = await earlyLeaveRequestRepository.findApprovedInRange(employeeId, from, to);
  return rows.map((r) => ({ date: r.date, leaveAt: r.leaveAt }));
}
