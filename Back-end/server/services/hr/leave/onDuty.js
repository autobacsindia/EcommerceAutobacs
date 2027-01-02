/**
 * On-duty requests: the employee works away from the office (customer site,
 * supplier, installation) for a day or part of one, so they cannot clock in at
 * the geo-fenced site. apply → (team head) → HR → approved | rejected | cancelled,
 * the SAME approval path and inbox rules as leave (requests.js firstApprover /
 * deciderStep). An approved on-duty day counts as PRESENT in attendance and
 * payroll: no leave balance is used and the covered half has no late/early mark
 * (attendance/dayRules.js computeDay `onDuty`).
 *
 * The same request with kind 'work_from_home' is a day worked at home. Approved, it
 * lets the employee clock in and out away from the site that day; it NEVER counts as
 * present on its own (no punches = absent) and late / early / half-day rules are
 * unchanged. It goes straight to HR, with no team head step (owner, 2026-12-25), and HR
 * adding it for someone else is itself the approval.
 *
 * Invariants (tests/hrOnDuty.test.js, tests/hrAttendanceApi.test.js):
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
import { ON_DUTY_SESSIONS, AWAY_KINDS } from '../../../config/hr.js';
import {
  canAccessEmployee, isHrOrAdmin, isActiveStaffUser,
} from '../../../middleware/hrAuth.js';
import { encodeCursor, decodeCursor, afterClause, sortSpec } from '../../../utils/listQuery.js';
import { recordHrAudit } from '../audit.js';
import { getHrSettings } from '../settings.js';
import { notifyAwayCancelled, notifyOnDutyDecided } from '../notify/index.js';
import { notifyApprovers } from '../notify/approvalAlerts.js';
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
const LIST_SELECT = 'kind number employee from to session days place reason status approver decisions requestedBy cancelledAt rev createdAt';
const SESSION_LABEL = Object.freeze({ full: 'Full day', first_half: 'First half', second_half: 'Second half' });

// The words and the number series of each kind.
const KIND = Object.freeze({
  on_duty: { name: 'on-duty', title: 'On-duty', prefix: 'OD', counter: 'on_duty_request', audit: 'on_duty' },
  work_from_home: { name: 'work from home', title: 'Work from home', prefix: 'WFH', counter: 'work_from_home_request', audit: 'work_from_home' },
});
const kindOf = (r) => (r?.kind === 'work_from_home' ? 'work_from_home' : 'on_duty'); // old rows have no kind

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const notFound = () => fail('Request not found', 404);
const halvesOf = (session) => (session === 'full' ? 2 : 1);

export function shapeOnDuty(r, { employees = new Map() } = {}) {
  const e = employees.get(String(r.employee));
  const days = r.days || [];
  return {
    id: String(r._id),
    kind: kindOf(r),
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
  const kind = input.kind === undefined ? 'on_duty' : String(input.kind);
  if (!AWAY_KINDS.includes(kind)) throw fail("kind must be 'on_duty' or 'work_from_home'", 400);
  const k = KIND[kind];
  const { from } = input;
  const to = input.to === undefined || input.to === '' ? from : input.to;
  if (!isValidDate(from) || !isValidDate(to)) throw fail('from and to must be real days, YYYY-MM-DD', 400);
  if (to < from) throw fail(`The ${k.name} must end on or after the day it starts`, 400);
  if (daysBetween(from, to) + 1 > OD_MAX_SPAN_DAYS) throw fail(`One request can cover at most ${OD_MAX_SPAN_DAYS} days`, 400);
  const session = input.session === undefined ? 'full' : String(input.session);
  if (!ON_DUTY_SESSIONS.includes(session)) throw fail("session must be 'full', 'first_half' or 'second_half'", 400);
  if (session !== 'full' && from !== to) throw fail(`A half-day ${k.name} is for one date only`, 400);
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 3) throw fail(kind === 'on_duty' ? 'Say where you are working and why (at least 3 characters)' : 'Say what you will work on (at least 3 characters)', 400);
  if (reason.length > 1000) throw fail('Keep the reason under 1000 characters', 400);
  const place = String(input.place ?? '').trim();
  if (place.length > 200) throw fail('Keep the place under 200 characters', 400);
  return {
    kind, clientRequestId, from, to, session, reason, place,
  };
}

/** The working days the request covers: weekly offs and site holidays are left out. */
async function coveredDays(employee, v) {
  const [weeklyOff, holidays] = await Promise.all([
    leaveInternal.weeklyOffFor(employee, v.from),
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
  const k = KIND[v.kind];
  const existing = await onDutyRequestRepository.findByClientId(employee._id, v.clientRequestId);
  if (existing) return { request: shapeOnDuty(existing), replay: true };

  if (employee.status === 'exited') throw fail(`${k.title} cannot be asked for someone who has left`, 422);
  if (!onBehalf) {
    const today = istToday(now);
    // Home days are for clocking in from home, so a past one would change nothing.
    if (v.kind === 'work_from_home' && v.from < today) {
      throw fail('Add work from home for today or a day ahead. For a past day, ask HR to fix your attendance.', 422);
    }
    if (v.from < addDays(today, -OD_BACKDATE_DAYS)) {
      throw fail(`On-duty can be asked for at most ${OD_BACKDATE_DAYS} days after the day. Ask HR for older dates.`, 422);
    }
    if (v.to > addDays(today, OD_AHEAD_DAYS)) throw fail(`${k.title} can be asked for at most ${OD_AHEAD_DAYS} days ahead`, 422);
  }

  const [days, settings] = await Promise.all([coveredDays(employee, v), getHrSettings()]);
  if (!days.length) {
    throw fail(`Those dates are all weekly offs or holidays. Working on a day off is not ${k.name} — ask HR about a comp-off.`, 422);
  }
  // Work from home needs HR's approval only (owner, 2026-12-25); on-duty keeps the head step.
  const approver = onBehalf || v.kind === 'work_from_home' ? null : await firstApprover(employee, settings);
  // HR adding a home day for someone else has already decided it. Their own still
  // needs another HR person (an admin may decide their own, as in decideOnDuty).
  const autoApprove = onBehalf && v.kind === 'work_from_home' && isHrOrAdmin(actor)
    && (!sameId(employee.user, actor._id) || actor.role === 'admin');
  const number = `${k.prefix}-${String(await counterRepository.next(k.counter)).padStart(4, '0')}`;

  try {
    const created = await inTransaction(async (session) => {
      // Same per-employee lock as leave: a leave and an on-duty for the same day
      // racing each other are serialised, so the overlap checks below see each other.
      await leaveLedgerRepository.lockEmployee(employee._id, session);
      const twin = await onDutyRequestRepository.findByClientId(employee._id, v.clientRequestId, session);
      if (twin) return { row: twin, replay: true };
      const odClash = await onDutyRequestRepository.findOverlapping(employee._id, v.from, v.to, {}, session);
      if (odClash.length) {
        throw fail(`These dates overlap ${KIND[kindOf(odClash[0])].name} ${odClash[0].number} (${odClash[0].from} – ${odClash[0].to}). Cancel that one first.`, 409);
      }
      const leaveClash = await leaveRequestRepository.findOverlapping(employee._id, v.from, v.to, {}, session);
      if (leaveClash.length) {
        throw fail(`These dates overlap leave ${leaveClash[0].number} (${leaveClash[0].from} – ${leaveClash[0].to}). Cancel that one first.`, 409);
      }
      const row = await onDutyRequestRepository.create({
        kind: v.kind,
        number,
        employee: employee._id,
        from: v.from,
        to: v.to,
        session: v.session,
        days,
        place: v.place,
        reason: v.reason,
        clientRequestId: v.clientRequestId,
        status: autoApprove ? 'approved' : (approver ? 'pending_head' : 'pending_hr'),
        approver,
        ...(autoApprove ? {
          decisions: [{
            step: 'hr', decision: 'approved', by: actor._id, byName: String(actor.name || actor.email || '').slice(0, 120), at: new Date(), note: 'Added by HR',
          }],
        } : {}),
        requestedBy: actor._id,
      }, session);
      await recordHrAudit({
        action: `${k.audit}.${autoApprove ? 'added' : onBehalf ? 'applied_on_behalf' : 'applied'}`,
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
    if (autoApprove && !created.replay) {
      await notifyAttendance(employee._id, v.from, v.to);
      await notifyOnDutyDecided({
        employeeId: employee._id, requestId: created.row._id, from: v.from, to: v.to, decision: 'approved', kind: v.kind,
      });
    }
    if (!created.replay) await notifyApprovers({ request: created.row, employee, actor, kind: v.kind });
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
  if (decision === 'rejected' && cleanNote.length < 3) throw fail('Say why this is not approved', 400);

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
  if (step === 'self') throw fail(`Someone else in HR (or an admin) must decide your own ${KIND[kindOf(request)].name}`, 403);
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
      if (leave.length) throw fail(`These dates overlap approved leave ${leave[0].number}. Cancel the leave or reject this ${KIND[kindOf(request)].name}.`, 409);
    }
    const row = await onDutyRequestRepository.transition(
      request._id, { rev, fromStatus: request.status }, { status: nextStatus, approver: null }, { decisions: decisionRow }, session,
    );
    if (!row) return null; // lost the CAS: someone else decided first
    await recordHrAudit({
      action: `${KIND[kindOf(request)].audit}.${step}_${decision}`,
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
  // The head said yes: now it waits for HR.
  if (updated.status === 'pending_hr') {
    await notifyApprovers({
      request: updated, employee, actor, kind: kindOf(updated),
    });
  }
  // The person who asked hears the FINAL outcome only (a head's approval just moves it to HR).
  if (finalApprove || decision === 'rejected') {
    await notifyOnDutyDecided({
      employeeId: employee._id, requestId: request._id, from: request.from, to: request.to, decision, kind: kindOf(request),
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
    throw fail(`This ${KIND[kindOf(request)].name} is already approved for a day that has started. Ask HR to cancel it.`, 422);
  }

  const wasApproved = request.status === 'approved';
  const why = String(reason ?? '').trim().slice(0, 500);
  const updated = await inTransaction(async (session) => {
    const row = await onDutyRequestRepository.transition(
      request._id, { rev: request.rev, fromStatus: request.status }, { status: 'cancelled', approver: null, cancelledAt: new Date() }, null, session,
    );
    if (!row) return null;
    await recordHrAudit({
      action: `${KIND[kindOf(request)].audit}.cancelled`,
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
  if (!sameId(employee.user, actor._id)) await notifyAwayCancelled({ employeeId: employee._id, requestId: request._id, from: request.from, to: request.to, kind: kindOf(request) });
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

/** One employee's on-duty / home requests covering `date`, newest first; cancelled ones left out. */
export async function onDutyRequestsOn(employeeId, date) {
  const { items } = await page({
    employee: employeeId, to: { $gte: date }, from: { $lte: date }, status: { $ne: 'cancelled' },
  }, { limit: 10 });
  return items;
}

/** The caller's decision inbox (same rules as leaveInbox): HR sees the HR step, a head their step. */
export async function onDutyInbox(actor, opts = {}) {
  if (isHrOrAdmin(actor)) {
    // Also rows waiting for a head who is no longer an active head (HR may decide that step),
    // and work from home asked for before it stopped needing the head.
    const heads = await userRepository.findTeamHeads(Object.values(STAFF_TEAMS));
    return page({
      $or: [
        { status: 'pending_hr' },
        { status: 'pending_head', approver: { $nin: heads.map((h) => h._id) } },
        { status: 'pending_head', kind: 'work_from_home' },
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
 * Approved away days for attendance, both kinds from ONE read:
 * { onDuty, workFromHome }, each [{ date, session ('full'|'first_half'|'second_half'), requestId }] by date.
 */
export async function awayDaysInRange(employeeId, from, to) {
  if (!isValidDate(from) || !isValidDate(to) || to < from) throw fail('from/to must be YYYY-MM-DD with from ≤ to', 400);
  const rows = await onDutyRequestRepository.findApprovedInRange([employeeId], from, to);
  const out = { onDuty: [], workFromHome: [] };
  for (const r of rows) {
    const list = kindOf(r) === 'work_from_home' ? out.workFromHome : out.onDuty;
    for (const d of r.days || []) {
      if (d.date >= from && d.date <= to) list.push({ date: d.date, session: d.session, requestId: String(r._id) });
    }
  }
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  out.onDuty.sort(byDate);
  out.workFromHome.sort(byDate);
  return out;
}

/**
 * Approved ON-DUTY per date for attendance/payroll (docs/ADR-hr-system.md §4).
 * Work from home is deliberately not here: it never counts as present by itself.
 */
export const onDutyDaysInRange = async (employeeId, from, to) => (await awayDaysInRange(employeeId, from, to)).onDuty;
