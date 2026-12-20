/**
 * Comp-off (compensatory leave): work a weekly off or a company holiday, get
 * that day back as leave to take later.
 *
 * Where it lives: ONE leave type with `accrual: 'comp_off'` (seeded as COMP) and
 * rows in the append-only leave ledger. There is no second balance store.
 * Every comp-off credit row carries the worked day (`workDate`):
 *
 *   compoff:att:<emp>:<date>:<n>   'grant'  ± from attendance (earn, or reverse after a correction)
 *   compoff:man:<emp>:<cid>        'adjust' ± HR by hand (grant / revoke, reason required)
 *   compoff:exp:<emp>:<date>:<n>   'lapse'  −  the unused part after the expiry date
 *   use:<request> / restore:<request>        the normal leave rows (requests.js)
 *
 * How a credit is earned (decision: AUTOMATIC from attendance, not a separate
 * "worked on my off day" request). The day is already proven by face + GPS
 * clock-in, and HR already corrects attendance through its own approval flow,
 * so a second approval queue would only ask HR to approve the same fact twice.
 * HR covers work that never reached attendance (a customer site, no phone) with
 * a manual grant.
 *
 *   - the AttendanceDay is 'holiday_worked' (punches on a weekly off / holiday)
 *   - worked ≥ the shift's half-day minimum → 1 day (2 half-days)
 *   - worked ≥ the shift's absent-below minimum → ½ day; less → nothing
 *   - a day still waiting for face review is left alone until it is decided
 *
 * The nightly HR leave job (cronJobs.js) reconciles the last `compOffExpiryDays`
 * days: credit = what attendance says now. A re-run writes nothing (delta 0); a
 * corrected/removed day writes a NEGATIVE row (the reversal), never a delete.
 *
 * Expiry: a credit can be used for leave on or before workDate + compOffExpiryDays
 * (HR setting, default 60). Leave requests are matched to credits earliest-
 * expiring first; whatever is left of a credit after its expiry lapses with one
 * ledger row. A day that has lapsed is frozen: later corrections don't move it.
 *
 * Everything that writes runs in a transaction that first touches the
 * employee's lock row (models/hr/LeaveEmployeeLock.js) — the same lock leave
 * apply/approve take — and every row has a deterministic unique key, so two
 * concurrent runs, a retry or a double-click can never count twice.
 */
import crypto from 'crypto';
import leaveLedgerRepository from '../../../repositories/hr/leaveLedgerRepository.js';
import leaveTypeRepository from '../../../repositories/hr/leaveTypeRepository.js';
import leaveRequestRepository from '../../../repositories/hr/leaveRequestRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import attendanceDayRepository from '../../../repositories/hr/attendanceDayRepository.js';
import attendanceSetupRepository from '../../../repositories/hr/attendanceSetupRepository.js';
import { FALLBACK_SHIFT } from '../attendance/dayRules.js';
import { recordHrAudit } from '../audit.js';
import { getHrSettings } from '../settings.js';
import {
  addDays, isValidDate, istToday, yearOf,
} from './calendar.js';
import {
  fail, isDup, inTransaction,
} from './common.js';

const CURRENT = ['onboarding', 'active', 'notice'];
const EMPLOYEE_BATCH = 200;
const CLIENT_ID_RE = /^[\w-]{8,64}$/;
/** Most a single worked day can earn: one full day. */
export const MAX_HALVES_PER_DAY = 2;

export const isCompOffType = (t) => t?.accrual === 'comp_off';

/** The active comp-off type (oldest first if HR ever made two), or null when comp-off isn't set up. */
export async function findCompOffType() {
  const types = await leaveTypeRepository.list({ activeOnly: true });
  return types.filter(isCompOffType).sort((a, b) => String(a._id).localeCompare(String(b._id)))[0] || null;
}

async function expiryDays() {
  const s = await getHrSettings();
  return Number.isInteger(s.compOffExpiryDays) && s.compOffExpiryDays > 0 ? s.compOffExpiryDays : 60;
}

// ── Pure maths (unit-tested in tests/hrCompOff.test.js) ──────────────────────

/** Half-days one worked off-day earns under `shift`. */
export function earnedHalves(day, shift = FALLBACK_SHIFT) {
  if (!day || day.status !== 'holiday_worked') return 0;
  const worked = day.workedMinutes || 0;
  const full = shift.halfDayMinMinutes ?? FALLBACK_SHIFT.halfDayMinMinutes;
  const half = shift.absentBelowMinutes ?? FALLBACK_SHIFT.absentBelowMinutes;
  if (worked >= full) return 2;
  if (worked >= half) return 1;
  return 0;
}

/**
 * Fold one employee's comp-off ledger rows into per-worked-day credits.
 * Returns Map<workDate, { attendance, manual, lapsed, attRows, expRows }>
 * (attendance/manual are net half-days; lapsed is positive).
 */
export function creditsByDate(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!r.workDate) continue; // use / restore rows belong to requests
    if (!out.has(r.workDate)) out.set(r.workDate, { attendance: 0, manual: 0, lapsed: 0, attRows: 0, expRows: 0 });
    const c = out.get(r.workDate);
    if (r.reason === 'lapse') { c.lapsed += -r.deltaHalfDays; c.expRows += 1; } else if (r.compOffSource === 'manual') c.manual += r.deltaHalfDays;
    else { c.attendance += r.deltaHalfDays; c.attRows += 1; }
  }
  return out;
}

/**
 * The attendance part a worked day should have now. A manual grant already
 * covers the day (it is never paid twice); a manual REVOKE doesn't let the
 * attendance part grow back.
 */
export const attendanceTarget = (earned, manual) => Math.max(0, earned - Math.max(0, manual));

/**
 * Match live leave (approved + pending, oldest first) to credits, earliest-
 * expiring first. A request may only use a credit earned BEFORE its first day
 * whose expiry is on/after its last day. Pure and deterministic, so the expiry
 * job, apply and approve all agree on what is left.
 *
 * @param {Map} credits   creditsByDate()
 * @param {Array} claims  [{ id, from, to, halfDays }]
 * @returns {{ credits: Array, shortBy: Map<claimId, halfDays> }}
 */
export function allocate(credits, claims, days) {
  const list = [...credits.entries()]
    .map(([workDate, c]) => {
      const earned = c.attendance + c.manual;
      return {
        workDate, expiresOn: addDays(workDate, days), earned, lapsed: c.lapsed, used: 0, left: Math.max(0, earned - c.lapsed),
      };
    })
    .sort((a, b) => (a.workDate < b.workDate ? -1 : a.workDate > b.workDate ? 1 : 0));
  const shortBy = new Map();
  for (const claim of [...claims].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : String(a.id).localeCompare(String(b.id))))) {
    let need = claim.halfDays;
    for (const c of list) {
      if (need <= 0) break;
      if (c.left <= 0 || c.workDate >= claim.from || c.expiresOn < claim.to) continue;
      const take = Math.min(c.left, need);
      c.left -= take;
      c.used += take;
      need -= take;
    }
    if (need > 0) shortBy.set(String(claim.id), need);
  }
  return { credits: list, shortBy };
}

const shortTotal = (m) => [...m.values()].reduce((a, b) => a + b, 0);

// ── Reads ─────────────────────────────────────────────────────────────────────

async function loadState(employeeId, type, session = null) {
  const [rows, live] = await Promise.all([
    leaveLedgerRepository.listForEmployeeType(employeeId, type._id, session),
    leaveRequestRepository.liveForType(employeeId, type._id, session),
  ]);
  return { rows, live };
}
const claimsOf = (live) => live.map((r) => ({
  id: String(r._id), from: r.from, to: r.to, halfDays: r.halfDays, status: r.status,
}));

/**
 * One employee's comp-off: balance, what is waiting for approval, and every
 * credit still alive (or recently used/lapsed) with its expiry date. Half-days.
 */
export async function compOffSummary(employeeId, { now = new Date() } = {}) {
  const type = await findCompOffType();
  if (!type) return { enabled: false, expiryDays: await expiryDays(), balance: 0, pending: 0, available: 0, credits: [] };
  const [days, { rows, live }] = await Promise.all([expiryDays(), loadState(employeeId, type)]);
  const today = istToday(now);
  const balance = rows.reduce((s, r) => s + r.deltaHalfDays, 0);
  const pending = live.filter((r) => r.status !== 'approved').reduce((s, r) => s + r.halfDays, 0);
  const { credits } = allocate(creditsByDate(rows), claimsOf(live), days);
  const keepFrom = addDays(today, -(days + 90)); // show the recent past too, bounded
  return {
    enabled: true,
    leaveType: { id: String(type._id), code: type.code, name: type.name },
    expiryDays: days,
    balance,
    pending,
    available: balance - pending,
    credits: credits
      .filter((c) => c.earned !== 0 || c.lapsed !== 0)
      .filter((c) => c.expiresOn >= keepFrom)
      .map((c) => ({
        workDate: c.workDate,
        expiresOn: c.expiresOn,
        earned: c.earned,
        used: c.used,
        lapsed: c.lapsed,
        left: c.expiresOn < today ? 0 : c.left,
        expired: c.expiresOn < today,
      }))
      .reverse(), // newest worked day first
  };
}

/**
 * Inside the apply/approve transaction: refuse when `claim` cannot be covered
 * by credits that are valid on its dates (without making other live leave
 * short). `claim.id` already among the live rows (approve) is not counted twice.
 */
export async function assertCompOffCovers(employeeId, type, claim, session) {
  const [days, { rows, live }] = await Promise.all([expiryDays(), loadState(employeeId, type, session)]);
  const credits = creditsByDate(rows);
  const others = claimsOf(live).filter((c) => c.id !== String(claim.id));
  const before = shortTotal(allocate(credits, others, days).shortBy);
  const after = shortTotal(allocate(credits, [...others, { ...claim, id: String(claim.id) }], days).shortBy);
  if (after > before) {
    const usable = claim.halfDays - (after - before);
    throw fail(
      `Not enough ${type.name}: ${Math.max(0, usable) / 2} day(s) can be used on these dates, ${claim.halfDays / 2} asked. `
      + `A comp-off must be taken after the day you worked and within ${days} days of it.`,
      422,
    );
  }
}

// ── The nightly reconcile + expiry ───────────────────────────────────────────

/**
 * One employee, in ONE transaction under their lock: bring each worked day of
 * the window in line with attendance, then lapse what has expired. Re-reads
 * everything inside the transaction (withTransaction may retry the callback).
 */
async function reconcileEmployee(employeeId, type, { earnedByDate, from, to, days, today }) {
  return inTransaction(async (session) => {
    await leaveLedgerRepository.lockEmployee(employeeId, session);
    const { rows, live } = await loadState(employeeId, type, session);
    const credits = creditsByDate(rows);
    const docs = [];
    const dates = new Set([...earnedByDate.keys(), ...[...credits.keys()].filter((d) => d >= from && d <= to)]);
    for (const date of [...dates].sort()) {
      const c = credits.get(date) || {
        attendance: 0, manual: 0, lapsed: 0, attRows: 0, expRows: 0,
      };
      const earned = earnedByDate.get(date);
      if (earned === null) continue; // day still under face review: decide later
      if (c.expRows > 0 || addDays(date, days) < today) continue; // lapsed / past expiry: frozen
      const delta = attendanceTarget(earned || 0, c.manual) - c.attendance;
      if (delta === 0) continue;
      docs.push({
        employee: employeeId,
        leaveType: type._id,
        year: yearOf(date),
        deltaHalfDays: delta,
        reason: 'grant',
        key: `compoff:att:${employeeId}:${date}:${c.attRows + 1}`,
        note: delta > 0 ? `Worked ${date} (weekly off / holiday)` : `Reversed: attendance for ${date} changed`,
        workDate: date,
        compOffSource: 'attendance',
      });
      c.attendance += delta;
      credits.set(date, c);
    }
    // Expiry, on the credits as they stand after the reconcile above.
    const { credits: alloc } = allocate(credits, claimsOf(live), days);
    for (const a of alloc) {
      if (a.expiresOn >= today || a.left <= 0) continue;
      const c = credits.get(a.workDate);
      docs.push({
        employee: employeeId,
        leaveType: type._id,
        year: yearOf(a.workDate),
        deltaHalfDays: -a.left,
        reason: 'lapse',
        key: `compoff:exp:${employeeId}:${a.workDate}:${c.expRows + 1}`,
        note: `Comp-off for ${a.workDate} expired on ${a.expiresOn}`,
        workDate: a.workDate,
        compOffSource: c.manual !== 0 && c.attendance === 0 ? 'manual' : 'attendance',
      });
    }
    for (const d of docs) await leaveLedgerRepository.append(d, session);
    return {
      granted: docs.filter((d) => d.reason === 'grant' && d.deltaHalfDays > 0).reduce((s, d) => s + d.deltaHalfDays, 0),
      reversed: -docs.filter((d) => d.reason === 'grant' && d.deltaHalfDays < 0).reduce((s, d) => s + d.deltaHalfDays, 0),
      lapsed: -docs.filter((d) => d.reason === 'lapse').reduce((s, d) => s + d.deltaHalfDays, 0),
    };
  });
}

/**
 * Credit worked weekly offs / holidays from attendance, reverse credits whose
 * attendance changed, and lapse expired credits — for every current employee.
 * Idempotent: a second run the same day writes nothing.
 */
export async function runCompOff({ now = new Date() } = {}) {
  const type = await findCompOffType();
  if (!type) return { skipped: 'no active comp-off leave type' };
  const days = await expiryDays();
  const today = istToday(now);
  // Only finished days: today may still be in progress.
  const from = addDays(today, -days);
  const to = addDays(today, -1);
  const shifts = new Map((await attendanceSetupRepository.listShifts({}, { sort: { _id: 1 }, limit: 500 })).map((s) => [String(s._id), s]));
  const fallback = (await attendanceSetupRepository.findDefaultShift()) || FALLBACK_SHIFT;
  const totals = {
    employees: 0, granted: 0, reversed: 0, lapsed: 0, failed: 0,
  };

  let after = null;
  for (;;) {
    const emps = await employeeRepository.list(
      { status: { $in: CURRENT }, ...(after ? { _id: { $gt: after } } : {}) },
      { select: '_id', sort: { _id: 1 }, limit: EMPLOYEE_BATCH },
    );
    if (!emps.length) break;
    const ids = emps.map((e) => e._id);
    const [worked, withRows] = await Promise.all([
      attendanceDayRepository.listOffDayWork(ids, from, to),
      leaveLedgerRepository.employeesWithType(ids, type._id),
    ]);
    const byEmp = new Map();
    for (const d of worked) {
      const k = String(d.employee);
      if (!byEmp.has(k)) byEmp.set(k, new Map());
      // null = undecided (face review pending): leave the credit as it is for now.
      byEmp.get(k).set(d.date, d.needsReview ? null : earnedHalves(d, shifts.get(String(d.shift)) || fallback));
    }
    for (const id of withRows) if (!byEmp.has(String(id))) byEmp.set(String(id), new Map());
    for (const [empId, earnedByDate] of byEmp) {
      try {
        const r = await reconcileEmployee(empId, type, {
          earnedByDate, from, to, days, today,
        });
        totals.employees += 1;
        totals.granted += r.granted;
        totals.reversed += r.reversed;
        totals.lapsed += r.lapsed;
      } catch (err) {
        if (isDup(err)) continue; // a concurrent run wrote the same row: it is done
        totals.failed += 1;
        console.error(`[hr-compoff] employee ${empId} failed: ${err?.message}`);
      }
    }
    if (emps.length < EMPLOYEE_BATCH) break;
    after = emps[emps.length - 1]._id;
  }
  return { from, to, ...totals };
}

// ── HR by hand ────────────────────────────────────────────────────────────────

/**
 * HR grants (`halfDays` > 0) or revokes (< 0) comp-off for one worked day, with a
 * reason. Idempotent per clientRequestId. A grant can't push one day past a
 * full day in total; a revoke can't take back what is already used or lapsed.
 */
export async function manualCompOff(actor, employee, {
  workDate, halfDays, reason, clientRequestId,
} = {}, { req = null, now = new Date() } = {}) {
  const type = await findCompOffType();
  if (!type) throw fail('Comp-off is not set up. Add the Comp-off leave type first (Leave types → Add default types).', 409);
  if (!isValidDate(workDate)) throw fail('workDate must be the day that was worked, YYYY-MM-DD', 400);
  if (![-2, -1, 1, 2].includes(halfDays)) throw fail('halfDays must be 1 or 2 to grant, -1 or -2 to revoke', 400);
  const why = String(reason || '').trim();
  if (why.length < 3) throw fail('Say why (at least 3 letters)', 400);
  const cid = clientRequestId === undefined ? crypto.randomUUID() : String(clientRequestId);
  if (!CLIENT_ID_RE.test(cid)) throw fail('clientRequestId must be 8–64 letters, digits, - or _', 400);
  const today = istToday(now);
  if (workDate > today) throw fail('The worked day cannot be in the future', 400);
  if (employee.status === 'exited') throw fail('This person has left', 422);
  const days = await expiryDays();
  if (addDays(workDate, days) < today) throw fail(`A comp-off for ${workDate} would already have expired (${days} days)`, 422);
  const key = `compoff:man:${employee._id}:${cid}`;
  const replayOf = (row) => ({ entry: { id: String(row._id), workDate: row.workDate, deltaHalfDays: row.deltaHalfDays }, replay: true });
  // A retried click gets the first answer back, before any rule re-runs on the new state.
  const seen = await leaveLedgerRepository.findByKey(key);
  if (seen) return replayOf(seen);

  try {
    return await inTransaction(async (session) => {
      await leaveLedgerRepository.lockEmployee(employee._id, session);
      const { rows, live } = await loadState(employee._id, type, session);
      const credits = creditsByDate(rows);
      const c = credits.get(workDate) || {
        attendance: 0, manual: 0, lapsed: 0, attRows: 0, expRows: 0,
      };
      if (c.expRows > 0) throw fail(`The comp-off for ${workDate} has already lapsed`, 422);
      const total = c.attendance + c.manual;
      if (halfDays > 0 && total + halfDays > MAX_HALVES_PER_DAY) {
        throw fail(`${workDate} already has ${total / 2} day of comp-off; one worked day earns at most 1 day`, 422);
      }
      if (halfDays < 0) {
        const { credits: alloc } = allocate(credits, claimsOf(live), days);
        const left = alloc.find((a) => a.workDate === workDate)?.left || 0;
        if (-halfDays > left) {
          throw fail(`Only ${left / 2} day of the ${workDate} comp-off is unused. Cancel the leave that uses it first.`, 422);
        }
      }
      const row = await leaveLedgerRepository.append({
        employee: employee._id,
        leaveType: type._id,
        year: yearOf(workDate),
        deltaHalfDays: halfDays,
        reason: 'adjust',
        key,
        note: why.slice(0, 500),
        by: actor._id,
        workDate,
        compOffSource: 'manual',
      }, session);
      await recordHrAudit({
        action: halfDays > 0 ? 'leave.comp_off_granted' : 'leave.comp_off_revoked',
        entity: 'LeaveLedgerEntry',
        entityId: row._id,
        subject: employee._id,
        actor,
        reason: why,
        req,
        session,
        changes: [{ field: `COMP.${workDate}`, from: total, to: total + halfDays }],
      });
      return { entry: { id: String(row._id), workDate, deltaHalfDays: halfDays }, replay: false };
    });
  } catch (err) {
    if (!isDup(err)) throw err;
    const existing = await leaveLedgerRepository.findByKey(key);
    if (!existing) throw err;
    return replayOf(existing);
  }
}

/** HR panel: comp-off balance of every current employee who has any comp-off rows. */
export async function compOffBalances() {
  const type = await findCompOffType();
  if (!type) return { enabled: false, items: [] };
  const items = [];
  let after = null;
  for (;;) {
    const emps = await employeeRepository.list(
      { status: { $in: CURRENT }, ...(after ? { _id: { $gt: after } } : {}) },
      { select: '_id name employeeCode team', sort: { _id: 1 }, limit: EMPLOYEE_BATCH },
    );
    if (!emps.length) break;
    const totals = new Map((await leaveLedgerRepository.totalsByEmployee(emps.map((e) => e._id), type._id))
      .map((t) => [String(t.employee), t.total]));
    for (const e of emps) {
      if (!totals.has(String(e._id))) continue;
      items.push({
        employeeId: String(e._id), name: e.name, employeeCode: e.employeeCode || '', team: e.team || '', balance: totals.get(String(e._id)),
      });
    }
    if (emps.length < EMPLOYEE_BATCH) break;
    after = emps[emps.length - 1]._id;
  }
  items.sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  return { enabled: true, leaveType: { id: String(type._id), code: type.code, name: type.name }, items };
}
