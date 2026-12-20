/**
 * On-duty requests: the employee works away from the office (customer site,
 * supplier, installation) for a day or part of one, so they cannot clock in at
 * the geo-fenced site. apply → (team head) → HR → approved | rejected | cancelled,
 * the SAME approval path and inbox rules as leave (requests.js firstApprover /
 * deciderStep). An approved on-duty day counts as PRESENT in attendance and
 * payroll: no leave balance is used and the covered half has no late/early mark
 * (attendance/dayRules.js computeDay `onDuty`).
 *
 * Invariants (tests/hrOnDuty.test.js):
 *   - one request per (employee, clientRequestId): a double submit, even in
 *     parallel, returns the first request.
 *   - the covered days are SERVER-computed (weekly offs + site holidays left out).
 *   - a day is never both leave and on-duty, and two live on-duty requests never
 *     overlap. Checked inside a transaction that first touches the employee's
 *     leave lock row (models/hr/LeaveEmployeeLock.js), so racing requests are serialised.
 *   - every decision is a CAS on (rev, status): decided once; the same person
 *     repeating the same decision is a replay, anyone else gets 409.
 *   - HR never decides their own request (an admin may).
 *   - the attendance days are recomputed after approve and after cancelling an
 *     approved request (best effort after commit: AttendanceDay is a read model).
 */
import onDutyRequestRepository, { LIVE_STATUSES, PENDING_STATUSES } from '../../../repositories/hr/onDutyRequestRepository.js';
import leaveRequestRepository from '../../../repositories/hr/leaveRequestRepository.js';
import leaveLedgerRepository from '../../../repositories/hr/leaveLedgerRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import userRepository from '../../../repositories/userRepository.js';
import counterRepository from '../../../repositories/counterRepository.js';
import { STAFF_TEAMS } from '../../../config/staff.js';
import { ON_DUTY_SESSIONS } from '../../../config/hr.js';
import {
  canAccessEmployee, isHrOrAdmin, isActiveStaffUser,
} from '../../../middleware/hrAuth.js';
import { encodeCursor, decodeCursor, afterClause, sortSpec } from '../../../utils/listQuery.js';
import { recordHrAudit } from '../audit.js';
import { getHrSettings } from '../settings.js';
import { notifyOnDutyDecided } from '../notify/index.js';
import {
  countLeave, isValidDate, daysBetween, addDays, istToday,
} from './calendar.js';
import { holidayDatesInRange } from './holidays.js';
import {
  fail, isDup, isId, inTransaction, pageSize,
} from './common.js';
import {
  firstApprover, deciderStep, notifyAttendance, _internal as leaveInternal,
} from './requests.js';

/** Longest single on-duty request (inclusive days). */
export const OD_MAX_SPAN_DAYS = 31;
/** An employee may ask for on-duty up to this many days after the day (HR: any date). */
export const OD_BACKDATE_DAYS = 7;
/** …and at most this far ahead. */
export const OD_AHEAD_DAYS = 60;

const CLIENT_ID_RE = /^[\w-]{8,64}$/;
const NEWEST = Object.freeze({ field: 'createdAt', dir: -1, type: 'date' });
const LIST_SELECT = 'number employee from to session days place reason status approver decisions requestedBy cancelledAt rev createdAt';
const SESSION_LABEL = Object.freeze({ full: 'Full day', first_half: 'First half', second_half: 'Second half' });

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const notFound = () => fail('On-duty request not found', 404);
const halvesOf = (session) => (session === 'full' ? 2 : 1);

export function shapeOnDuty(r, { employees = new Map() } = {}) {
  const e = employees.get(String(r.employee));
  const days = r.days || [];
  return {
    id: String(r._id),
    kind: 'on_duty',
    number: r.number,
    employee: String(r.employee),
    employeeName: e?.name || undefined,
    employeeCode: e?.employeeCode || undefined,
    from: r.from,
    to: r.to,
    session: r.session,
    sessionLabel: SESSION_LABEL[r.session] || r.session,
    // Working days covered, in days (a half day = 0.5). Weekly offs / holidays are not counted.
    dayCount: days.reduce((s, d) => s + halvesOf(d.session), 0) / 2,
    place: r.place || '',
    reason: r.reason || '',
    status: r.status,
    approver: r.approver ? String(r.approver) : null,
    decisions: (r.decisions || []).map((d) => ({
      step: d.step, decision: d.decision, by: String(d.by), byName: d.byName || '', at: d.at, note: d.note || '',
    })),
    requestedBy: r.requestedBy ? String(r.requestedBy) : null,
    cancelledAt: r.cancelledAt || null,
    rev: r.rev || 0,
    createdAt: r.createdAt,
  };
}

async function employeeMap(rows) {
  const ids = [...new Set(rows.map((r) => String(r.employee)))];
  if (!ids.length) return new Map();
  const emps = await employeeRepository.list({ _id: { $in: ids } }, { select: 'name employeeCode team', sort: { _id: 1 }, limit: ids.length });
  return new Map(emps.map((e) => [String(e._id), e]));
}

export function validateOnDuty(input = {}) {
  const clientRequestId = String(input.clientRequestId ?? '');
  if (!CLIENT_ID_RE.test(clientRequestId)) throw fail('clientRequestId must be 8–64 letters, digits, - or _', 400);
  const { from } = input;
  const to = input.to === undefined || input.to === '' ? from : input.to;
  if (!isValidDate(from) || !isValidDate(to)) throw fail('from and to must be real days, YYYY-MM-DD', 400);
  if (to < from) throw fail('The on-duty must end on or after the day it starts', 400);
  if (daysBetween(from, to) + 1 > OD_MAX_SPAN_DAYS) throw fail(`One request can cover at most ${OD_MAX_SPAN_DAYS} days`, 400);
  const session = input.session === undefined ? 'full' : String(input.session);
  if (!ON_DUTY_SESSIONS.includes(session)) throw fail("session must be 'full', 'first_half' or 'second_half'", 400);
  if (session !== 'full' && from !== to) throw fail('A half-day on-duty is for one date only', 400);
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 3) throw fail('Say where you are working and why (at least 3 characters)', 400);
  if (reason.length > 1000) throw fail('Keep the reason under 1000 characters', 400);
  const place = String(input.place ?? '').trim();
  if (place.length > 200) throw fail('Keep the place under 200 characters', 400);
  return {
    clientRequestId, from, to, session, reason, place,
  };
}

/** The working days the request covers: weekly offs and site holidays are left out. */
async function coveredDays(employee, v) {
  const [weeklyOff, holidays] = await Promise.all([
    leaveInternal.weeklyOffFor(employee),
    holidayDatesInRange(v.from, v.to, employee.workSites),
  ]);
  const { days } = countLeave({ from: v.from, to: v.to, weeklyOff, holidays });
  return days.map((d) => ({ date: d.date, session: v.session }));
}

/**
 * Ask for on-duty for `employee` (their own, or — `onBehalf` — by HR/admin).
 * Returns { request, replay }: replay=true when this clientRequestId was used already.
 */
export async function applyOnDuty(actor, employee, input = {}, { onBehalf = false, req = null, now = new Date() } = {}) {
  const v = validateOnDuty(input);
  const existing = await onDutyRequestRepository.findByClientId(employee._id, v.clientRequestId);
  if (existing) return { request: shapeOnDuty(existing), replay: true };

  if (employee.status === 'exited') throw fail('On-duty cannot be asked for someone who has left', 422);
  if (!onBehalf) {
    const today = istToday(now);
    if (v.from < addDays(today, -OD_BACKDATE_DAYS)) {
      throw fail(`On-duty can be asked for at most ${OD_BACKDATE_DAYS} days after the day. Ask HR for older dates.`, 422);
    }
    if (v.to > addDays(today, OD_AHEAD_DAYS)) throw fail(`On-duty can be asked for at most ${OD_AHEAD_DAYS} days ahead`, 422);
  }

  const [days, settings] = await Promise.all([coveredDays(employee, v), getHrSettings()]);
  if (!days.length) {
    throw fail('Those dates are all weekly offs or holidays. Working on a day off is not on-duty — ask HR about a comp-off.', 422);
  }
  const approver = onBehalf ? null : await firstApprover(employee, settings);
  const number = `OD-${String(await counterRepository.next('on_duty_request')).padStart(4, '0')}`;

  try {
    const created = await inTransaction(async (session) => {
      // Same per-employee lock as leave: a leave and an on-duty for the same day
      // racing each other are serialised, so the overlap checks below see each other.
      await leaveLedgerRepository.lockEmployee(employee._id, session);
      const twin = await onDutyRequestRepository.findByClientId(employee._id, v.clientRequestId, session);
      if (twin) return { row: twin, replay: true };
      const odClash = await onDutyRequestRepository.findOverlapping(employee._id, v.from, v.to, {}, session);
      if (odClash.length) {
        throw fail(`These dates overlap on-duty ${odClash[0].number} (${odClash[0].from} – ${odClash[0].to}). Cancel that one first.`, 409);
      }
      const leaveClash = await leaveRequestRepository.findOverlapping(employee._id, v.from, v.to, {}, session);
      if (leaveClash.length) {
        throw fail(`These dates overlap leave ${leaveClash[0].number} (${leaveClash[0].from} – ${leaveClash[0].to}). Cancel that one first.`, 409);
      }
      const row = await onDutyRequestRepository.create({
        number,
        employee: employee._id,
        from: v.from,
        to: v.to,
        session: v.session,
        days,
        place: v.place,
        reason: v.reason,
        clientRequestId: v.clientRequestId,
        status: approver ? 'pending_head' : 'pending_hr',
        approver,
        requestedBy: actor._id,
      }, session);
      await recordHrAudit({
        action: onBehalf ? 'on_duty.applied_on_behalf' : 'on_duty.applied',
        entity: 'OnDutyRequest',
        entityId: row._id,
        subject: employee._id,
        actor,
        req,
        session,
        changes: [{ field: 'request', from: null, to: `${v.from}–${v.to} ${v.session}${v.place ? ` @ ${v.place}` : ''}`.slice(0, 300) }],
      });
      return { row, replay: false };
    });
    return { request: shapeOnDuty(created.row), replay: created.replay };
  } catch (err) {
    if (!isDup(err)) throw err;
    // A concurrent double submit with the same clientRequestId: return the winner.
    const winner = await onDutyRequestRepository.findByClientId(employee._id, v.clientRequestId);
    if (!winner) throw err;
    return { request: shapeOnDuty(winner), replay: true };
  }
}

const lastDecisionIs = (r, actor, decision) => {
  const d = (r.decisions || [])[(r.decisions || []).length - 1];
  return d && sameId(d.by, actor._id) && d.decision === decision;
};

/** Approve or reject at the caller's step (team head, then HR). CAS on `rev`. */
export async function decideOnDuty(actor, requestId, { decision, note = '', rev } = {}, { req = null } = {}) {
  if (!isId(requestId)) throw notFound();
  if (!['approved', 'rejected'].includes(decision)) throw fail("decision must be 'approved' or 'rejected'", 400);
  if (!Number.isInteger(rev)) throw fail('rev is required', 400);
  const cleanNote = String(note ?? '').trim().slice(0, 500);
  if (decision === 'rejected' && cleanNote.length < 3) throw fail('Say why the on-duty is not approved', 400);

  const request = await onDutyRequestRepository.findById(requestId);
  if (!request) throw notFound();
  const employee = await employeeRepository.findById(request.employee);
  if (!employee || !canAccessEmployee(actor, employee, 'leave')) throw notFound();

  if (!PENDING_STATUSES.includes(request.status) || request.rev !== rev) {
    if (lastDecisionIs(request, actor, decision)) return { request: shapeOnDuty(request), replay: true };
    throw fail(PENDING_STATUSES.includes(request.status)
      ? 'This request changed since you opened it. Reload and try again.'
      : `This request is already ${request.status.replace('_', ' ')}`, 409);
  }

  const step = await deciderStep(actor, request, employee);
  if (step === 'self') throw fail('Someone else in HR (or an admin) must decide your own on-duty', 403);
  if (!step) throw notFound();

  const decisionRow = {
    step, decision, by: actor._id, byName: String(actor.name || actor.email || '').slice(0, 120), at: new Date(), note: cleanNote,
  };
  const finalApprove = decision === 'approved' && step === 'hr';
  const nextStatus = decision === 'rejected' ? 'rejected' : (step === 'head' ? 'pending_hr' : 'approved');

  const updated = await inTransaction(async (session) => {
    if (finalApprove) {
      // Re-checked under the lock: approved leave on these days would make the
      // day both leave and present.
      await leaveLedgerRepository.lockEmployee(employee._id, session);
      const leave = await leaveRequestRepository.findOverlapping(employee._id, request.from, request.to, { statuses: ['approved'] }, session);
      if (leave.length) throw fail(`These dates overlap approved leave ${leave[0].number}. Cancel the leave or reject this on-duty.`, 409);
    }
    const row = await onDutyRequestRepository.transition(
      request._id, { rev, fromStatus: request.status }, { status: nextStatus, approver: null }, { decisions: decisionRow }, session,
    );
    if (!row) return null; // lost the CAS: someone else decided first
    await recordHrAudit({
      action: `on_duty.${step}_${decision}`,
      entity: 'OnDutyRequest',
      entityId: request._id,
      subject: employee._id,
      actor,
      reason: cleanNote,
      req,
      session,
      changes: [{ field: 'status', from: request.status, to: nextStatus }],
    });
    return row;
  });

  if (!updated) {
    const latest = await onDutyRequestRepository.findById(request._id);
    if (latest && lastDecisionIs(latest, actor, decision)) return { request: shapeOnDuty(latest), replay: true };
    throw fail('Someone else decided this request first. Reload to see it.', 409);
  }
  if (finalApprove) await notifyAttendance(employee._id, request.from, request.to);
  // Phone push on the FINAL outcome only (a head's approval just moves it to HR).
  if (finalApprove || decision === 'rejected') {
    await notifyOnDutyDecided({
      employeeId: employee._id, requestId: request._id, from: request.from, to: request.to, decision,
    });
  }
  return { request: shapeOnDuty(updated), replay: false };
}

/**
 * Cancel. The employee may cancel their own pending request, or an approved one
 * for a day still ahead; HR/admin may cancel any live request. Cancelling an
 * approved request recomputes those days (they go back to what the punches say).
 */
export async function cancelOnDuty(actor, requestId, { asHr = false, reason = '', req = null, now = new Date() } = {}) {
  if (!isId(requestId)) throw notFound();
  const request = await onDutyRequestRepository.findById(requestId);
  if (!request) throw notFound();
  const employee = await employeeRepository.findById(request.employee);
  if (!employee) throw notFound();
  if (asHr ? !isHrOrAdmin(actor) : !sameId(employee.user, actor._id)) throw notFound();

  if (request.status === 'cancelled') return { request: shapeOnDuty(request), replay: true };
  if (!LIVE_STATUSES.includes(request.status)) throw fail(`This request is already ${request.status}`, 409);
  if (request.status === 'approved' && !asHr && request.from <= istToday(now)) {
    throw fail('This on-duty is already approved for a day that has started. Ask HR to cancel it.', 422);
  }

  const wasApproved = request.status === 'approved';
  const why = String(reason ?? '').trim().slice(0, 500);
  const updated = await inTransaction(async (session) => {
    const row = await onDutyRequestRepository.transition(
      request._id, { rev: request.rev, fromStatus: request.status }, { status: 'cancelled', approver: null, cancelledAt: new Date() }, null, session,
    );
    if (!row) return null;
    await recordHrAudit({
      action: 'on_duty.cancelled',
      entity: 'OnDutyRequest',
      entityId: request._id,
      subject: employee._id,
      actor,
      reason: why,
      req,
      session,
      changes: [{ field: 'status', from: request.status, to: 'cancelled' }],
    });
    return row;
  });
  if (!updated) {
    const latest = await onDutyRequestRepository.findById(request._id);
    if (latest?.status === 'cancelled') return { request: shapeOnDuty(latest), replay: true };
    throw fail('This request changed while you were cancelling it. Reload and try again.', 409);
  }
  if (wasApproved) await notifyAttendance(employee._id, request.from, request.to);
  return { request: shapeOnDuty(updated), replay: false };
}

async function page(query, { cursor, limit }) {
  const lim = pageSize(limit);
  const ac = afterClause(NEWEST, cursor ? decodeCursor('newest', NEWEST, cursor) : null);
  const rows = await onDutyRequestRepository.page(ac ? { $and: [query, ac] } : query, { sort: sortSpec(NEWEST), limit: lim + 1, select: LIST_SELECT });
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const employees = await employeeMap(items);
  return { items: items.map((r) => shapeOnDuty(r, { employees })), nextCursor: hasMore ? encodeCursor('newest', NEWEST, items[items.length - 1]) : null };
}

/** One employee's on-duty requests, newest first. */
export const listEmployeeOnDuty = (employeeId, opts = {}) => page({ employee: employeeId }, opts);

/** The caller's decision inbox (same rules as leaveInbox): HR sees the HR step, a head their step. */
export async function onDutyInbox(actor, opts = {}) {
  if (isHrOrAdmin(actor)) {
    // Also rows waiting for a head who is no longer an active head (HR may decide that step).
    const heads = await userRepository.findTeamHeads(Object.values(STAFF_TEAMS));
    return page({
      $or: [
        { status: 'pending_hr' },
        { status: 'pending_head', approver: { $nin: heads.map((h) => h._id) } },
      ],
    }, opts);
  }
  if (isActiveStaffUser(actor) && actor.staff.isHead === true) {
    return page({ approver: actor._id, status: 'pending_head' }, opts);
  }
  throw fail('Only team heads and HR have an on-duty inbox', 403);
}

/** One request, if the caller may see that employee's leave (else 404). */
export async function getOnDutyRequest(actor, requestId) {
  if (!isId(requestId)) throw notFound();
  const request = await onDutyRequestRepository.findById(requestId);
  if (!request) throw notFound();
  const employee = await employeeRepository.findById(request.employee);
  if (!employee || !canAccessEmployee(actor, employee, 'leave')) throw notFound();
  const employees = await employeeMap([request]);
  return { ...shapeOnDuty(request, { employees }), days: (request.days || []).map((d) => ({ date: d.date, session: d.session })) };
}

/**
 * Approved on-duty per date for attendance/payroll (docs/ADR-hr-system.md §4):
 * [{ date, session ('full'|'first_half'|'second_half'), requestId }], sorted by date.
 */
export async function onDutyDaysInRange(employeeId, from, to) {
  if (!isValidDate(from) || !isValidDate(to) || to < from) throw fail('from/to must be YYYY-MM-DD with from ≤ to', 400);
  const rows = await onDutyRequestRepository.findApprovedInRange([employeeId], from, to);
  const out = [];
  for (const r of rows) {
    for (const d of r.days || []) {
      if (d.date >= from && d.date <= to) out.push({ date: d.date, session: d.session, requestId: String(r._id) });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
