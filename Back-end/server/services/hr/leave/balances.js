/**
 * Leave balances from the append-only ledger (models/hr/LeaveLedgerEntry.js).
 * Balance = Σ deltaHalfDays for (employee, leaveType, year). Every automatic row
 * has a deterministic `key`, so a re-run job or a double-click never counts twice:
 *
 *   grant:<emp>:<type>:<YYYY>        yearly_upfront types (pro-rated for joiners)
 *   grant:<emp>:<type>:<YYYY-MM>     monthly types
 *   cf-out:/cf-in:/lapse:<emp>:<type>:<YYYY>   year-end close of YYYY
 *   use:<request> / restore:<request>          written by requests.js
 *   adjust:<emp>:<clientRequestId>             HR adjustment (idempotent when the client sends an id)
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import leaveLedgerRepository from '../../../repositories/hr/leaveLedgerRepository.js';
import leaveTypeRepository from '../../../repositories/hr/leaveTypeRepository.js';
import leaveRequestRepository from '../../../repositories/hr/leaveRequestRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import { MONTH_RE } from '../../../config/hr.js';
import { recordHrAudit } from '../audit.js';
import { proRatedQuota, monthlyShare, firstAccrualMonth, istToday, yearOf } from './calendar.js';
import { countedFrom } from '../attendance/employment.js';
import { shapeLeaveType } from './types.js';
import {
  fail, isDup, isId, inTransaction,
} from './common.js';

const CURRENT = ['onboarding', 'active', 'notice'];
const EMPLOYEE_BATCH = 200;
const MAX_ADJUST = 730;

export const checkYear = (year) => {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2020 || y > 2100) throw fail('year must be a calendar year, e.g. 2026', 400);
  return y;
};

/**
 * Balances of one employee for `year`, one row per type that is active or has
 * ledger rows. All figures are half-days. `available` = balance − pending.
 */
export async function getBalances(employeeId, year) {
  const y = checkYear(year);
  const [sums, types, pendingRows] = await Promise.all([
    leaveLedgerRepository.sumsForEmployeeYear(employeeId, y),
    leaveTypeRepository.list(),
    leaveRequestRepository.pendingForYear(employeeId, y),
  ]);
  const byType = new Map();
  const bucket = (id) => {
    const k = String(id);
    if (!byType.has(k)) {
      byType.set(k, {
        granted: 0, used: 0, adjusted: 0, carriedIn: 0, carriedOut: 0, lapsed: 0, encashed: 0, balance: 0, pending: 0,
      });
    }
    return byType.get(k);
  };
  const FIELD = {
    grant: 'granted', opening_balance: 'granted', use: 'used', restore: 'used', adjust: 'adjusted', lapse: 'lapsed', encash: 'encashed',
  };
  for (const s of sums) {
    const b = bucket(s._id.leaveType);
    b.balance += s.total;
    if (s._id.reason === 'carry_forward') b[s.total >= 0 ? 'carriedIn' : 'carriedOut'] += s.total;
    else b[FIELD[s._id.reason]] += s.total;
  }
  for (const r of pendingRows) bucket(r.leaveType).pending += r.halfDays;
  // Comp-off is not a yearly balance (credits expire on their own clock, a
  // December credit is used in January): show it over all years.
  for (const t of types.filter((x) => x.accrual === 'comp_off')) {
    const [all, live] = await Promise.all([
      leaveLedgerRepository.sumsForEmployeeTypeAllYears(employeeId, t._id),
      leaveRequestRepository.liveForType(employeeId, t._id),
    ]);
    byType.delete(String(t._id));
    const b = bucket(t._id);
    for (const s of all) {
      b.balance += s.total;
      if (s._id.reason !== 'carry_forward') b[FIELD[s._id.reason]] += s.total;
    }
    b.pending = live.filter((r) => r.status !== 'approved').reduce((n, r) => n + r.halfDays, 0);
  }
  return types
    .filter((t) => t.active || byType.has(String(t._id)))
    .map((t) => {
      const b = byType.get(String(t._id)) || bucket(t._id);
      // `used` is stored negative in the ledger; report it as a positive count.
      return {
        leaveType: shapeLeaveType(t), year: y, ...b, used: -b.used, lapsed: -b.lapsed, encashed: -b.encashed, carriedOut: -b.carriedOut, available: b.balance - b.pending,
      };
    });
}

/** HR adjustment with a reason (±half-days). One transaction with the audit row. */
export async function adjustBalance(actor, employee, {
  leaveType, year, deltaHalfDays, reason, clientRequestId,
} = {}, req = null) {
  const y = checkYear(year);
  if (!isId(leaveType)) throw fail('Pick a leave type', 400);
  if (!Number.isInteger(deltaHalfDays) || deltaHalfDays === 0 || Math.abs(deltaHalfDays) > MAX_ADJUST) {
    throw fail('deltaHalfDays must be a non-zero whole number of half-days', 400);
  }
  const why = String(reason || '').trim();
  if (why.length < 3) throw fail('Say why the balance is being changed', 400);
  const cid = clientRequestId === undefined ? crypto.randomUUID() : String(clientRequestId);
  if (!/^[\w-]{8,64}$/.test(cid)) throw fail('clientRequestId must be 8–64 letters, digits, - or _', 400);
  const key = `adjust:${employee._id}:${cid}`;

  try {
    return await inTransaction(async (session) => {
      const type = await leaveTypeRepository.findById(leaveType, session);
      if (!type) throw fail('Leave type not found', 404);
      await leaveLedgerRepository.lockEmployee(employee._id, session);
      const before = await leaveLedgerRepository.balance(employee._id, type._id, y, session);
      if (!type.allowNegative && before + deltaHalfDays < 0) {
        throw fail(`That would take the ${type.code} balance below zero (it is ${before / 2} days)`, 422);
      }
      const row = await leaveLedgerRepository.append({
        employee: employee._id, leaveType: type._id, year: y, deltaHalfDays, reason: 'adjust', key, note: why.slice(0, 500), by: actor._id,
      }, session);
      await recordHrAudit({
        action: 'leave.balance_adjusted', entity: 'LeaveLedgerEntry', entityId: row._id, subject: employee._id, actor, reason: why, req, session,
        changes: [{ field: `${type.code}.${y}`, from: before, to: before + deltaHalfDays }],
      });
      return { entry: { id: String(row._id), deltaHalfDays, reason: 'adjust' }, balance: before + deltaHalfDays, replay: false };
    });
  } catch (err) {
    if (!isDup(err)) throw err;
    const existing = await leaveLedgerRepository.findByKey(key);
    return {
      entry: { id: String(existing._id), deltaHalfDays: existing.deltaHalfDays, reason: 'adjust' },
      balance: await leaveLedgerRepository.balance(employee._id, existing.leaveType, existing.year),
      replay: true,
    };
  }
}

/** Walk every current employee in _id order, EMPLOYEE_BATCH at a time. */
async function forEachEmployeeBatch(fn) {
  let after = null;
  for (;;) {
    const query = { status: { $in: CURRENT }, ...(after ? { _id: { $gt: after } } : {}) };
    const rows = await employeeRepository.list(query, { select: '_id joinDate gaps status name employeeCode', sort: { _id: 1 }, limit: EMPLOYEE_BATCH });
    if (!rows.length) return;
    await fn(rows);
    if (rows.length < EMPLOYEE_BATCH) return;
    after = rows[rows.length - 1]._id;
  }
}

/**
 * Yearly grant for every current employee and every active `yearly_upfront`
 * type with a quota. Joiners during `year` are pro-rated. Idempotent: re-run it
 * after onboarding someone new and only their rows are added.
 */
export async function yearlyGrant(year) {
  const y = checkYear(year);
  const types = (await leaveTypeRepository.list({ activeOnly: true }))
    .filter((t) => t.accrual === 'yearly_upfront' && t.annualQuotaHalfDays > 0);
  let inserted = 0;
  await forEachEmployeeBatch(async (emps) => {
    const docs = [];
    for (const e of emps) {
      for (const t of types) {
        const delta = proRatedQuota(t.annualQuotaHalfDays, y, countedFrom(e));
        if (delta > 0) {
          docs.push({
            employee: e._id, leaveType: t._id, year: y, deltaHalfDays: delta, reason: 'grant', key: `grant:${e._id}:${t._id}:${y}`, note: `${y} grant`,
          });
        }
      }
    }
    inserted += await leaveLedgerRepository.appendManyIdempotent(docs);
  });
  return { year: y, types: types.map((t) => t.code), inserted };
}

/** Monthly accrual for `month` ('YYYY-MM') for every active `monthly` type. Idempotent. */
export async function monthlyGrant(month) {
  if (!MONTH_RE.test(String(month || ''))) throw fail('month must be YYYY-MM', 400);
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  checkYear(y);
  const types = (await leaveTypeRepository.list({ activeOnly: true }))
    .filter((t) => t.accrual === 'monthly' && t.annualQuotaHalfDays > 0);
  let inserted = 0;
  await forEachEmployeeBatch(async (emps) => {
    const docs = [];
    for (const e of emps) {
      if (m < firstAccrualMonth(y, countedFrom(e))) continue;
      for (const t of types) {
        const delta = monthlyShare(t.annualQuotaHalfDays, m);
        if (delta > 0) {
          docs.push({
            employee: e._id, leaveType: t._id, year: y, deltaHalfDays: delta, reason: 'grant', key: `grant:${e._id}:${t._id}:${month}`, note: `${month} accrual`,
          });
        }
      }
    }
    inserted += await leaveLedgerRepository.appendManyIdempotent(docs);
  });
  return { month, types: types.map((t) => t.code), inserted };
}

/**
 * Year-end plan for `year`, computed server-side from the ledger: for each
 * paid type with a positive balance, carry up to the type's cap into year+1
 * and lapse the rest. A negative balance stays in the old year (it was LOP).
 * Rows already closed (their keys exist) are left out of `rows` and counted.
 */
const yearEndKeys = (employee, leaveType, y) => {
  const base = `${employee}:${leaveType}:${y}`;
  return { out: `cf-out:${base}`, into: `cf-in:${base}`, lapse: `lapse:${base}` };
};

async function forEachYearEndRow(y, onBatch) {
  // Comp-off never carries or lapses at year end: each credit expires on its own date.
  const types = (await leaveTypeRepository.list()).filter((t) => t.paid !== false && t.accrual !== 'comp_off');
  const typeById = new Map(types.map((t) => [String(t._id), t]));
  await forEachEmployeeBatch(async (emps) => {
    const rows = await leaveLedgerRepository.balancesForEmployees(emps.map((e) => e._id), types.map((t) => t._id), y);
    const plan = [];
    for (const r of rows) {
      const t = typeById.get(String(r.leaveType));
      if (!t || r.total <= 0) continue;
      const carry = Math.min(r.total, t.carryForwardMaxHalfDays || 0);
      plan.push({ r, t, carry, lapse: r.total - carry, keys: yearEndKeys(r.employee, r.leaveType, y) });
    }
    if (!plan.length) return;
    const done = await leaveLedgerRepository.existingKeys(plan.flatMap((p) => [p.keys.out, p.keys.lapse]));
    await onBatch(plan.map((p) => ({ ...p, closed: done.has(p.keys.out) || done.has(p.keys.lapse) })), emps);
  });
}

const PREVIEW_MAX_ROWS = 2000;

/**
 * Dry run: what closing `year` would do, per employee and type, before anyone
 * confirms. Writes nothing. Figures in half-days, like the rest of the API.
 */
export async function yearEndPreview(year) {
  const y = checkYear(year);
  const rows = [];
  let carriedHalfDays = 0;
  let lapsedHalfDays = 0;
  let alreadyClosed = 0;
  const people = new Set();
  await forEachYearEndRow(y, async (plan, emps) => {
    const byId = new Map(emps.map((e) => [String(e._id), e]));
    for (const p of plan) {
      if (p.closed) { alreadyClosed += 1; continue; }
      carriedHalfDays += p.carry;
      lapsedHalfDays += p.lapse;
      people.add(String(p.r.employee));
      if (rows.length < PREVIEW_MAX_ROWS) {
        const e = byId.get(String(p.r.employee));
        rows.push({
          employee: String(p.r.employee), name: e?.name || '', employeeCode: e?.employeeCode || '',
          leaveType: String(p.t._id), leaveTypeCode: p.t.code, leaveTypeName: p.t.name,
          balanceBefore: p.r.total, carry: p.carry, lapse: p.lapse, balanceAfter: 0, nextYearIn: p.carry,
        });
      }
    }
  });
  return {
    year: y, nextYear: y + 1, rows, truncated: rows.length >= PREVIEW_MAX_ROWS,
    totals: { employees: people.size, carriedHalfDays, lapsedHalfDays, alreadyClosed },
  };
}

/**
 * Year-end close of `year`. Only once the year is over in India time (closing
 * early would lapse leave people can still take). Idempotent per
 * employee/type/year by key; the rows of one employee/type are written in one
 * transaction, so pressing it twice adds nothing. One audit row per run.
 */
export async function yearEndClose(year, { actor = null, req = null, now = new Date() } = {}) {
  const y = checkYear(year);
  if (y >= yearOf(istToday(now))) throw fail(`${y} has not ended yet. Year-end can run from 1 January ${y + 1}.`, 422);
  let carried = 0;
  let lapsed = 0;
  let rowsClosed = 0;
  await forEachYearEndRow(y, async (plan) => {
    for (const p of plan) {
      if (p.closed) continue;
      const { r, carry, lapse, keys } = p;
      const docs = [];
      if (carry > 0) {
        docs.push({ employee: r.employee, leaveType: r.leaveType, year: y, deltaHalfDays: -carry, reason: 'carry_forward', key: keys.out, note: `carried to ${y + 1}`, by: actor?._id ?? null });
        docs.push({ employee: r.employee, leaveType: r.leaveType, year: y + 1, deltaHalfDays: carry, reason: 'carry_forward', key: keys.into, note: `carried from ${y}`, by: actor?._id ?? null });
      }
      if (lapse > 0) docs.push({ employee: r.employee, leaveType: r.leaveType, year: y, deltaHalfDays: -lapse, reason: 'lapse', key: keys.lapse, note: `${y} year end`, by: actor?._id ?? null });
      try {
        await inTransaction(async (session) => {
          for (const d of docs) {
            await leaveLedgerRepository.append(d, session);
          }
        });
        carried += carry;
        lapsed += lapse;
        rowsClosed += 1;
      } catch (err) {
        if (!isDup(err)) throw err; // closed meanwhile by a parallel press
      }
    }
  });
  if (rowsClosed > 0) {
    await recordHrAudit({
      action: 'leave.year_end_closed', entity: 'LeaveLedgerEntry', actor, req,
      reason: `Year-end ${y}`,
      changes: [{ field: 'carriedHalfDays', from: null, to: carried }, { field: 'lapsedHalfDays', from: null, to: lapsed }, { field: 'rows', from: null, to: rowsClosed }],
    });
  }
  return { year: y, carriedHalfDays: carried, lapsedHalfDays: lapsed, rowsClosed };
}

/** Recent ledger rows (statement) for one employee/year. */
export async function ledgerFor(employeeId, year) {
  const y = checkYear(year);
  const rows = await leaveLedgerRepository.listForEmployeeYear(new mongoose.Types.ObjectId(String(employeeId)), y);
  return rows.map((r) => ({
    id: String(r._id), leaveType: String(r.leaveType), deltaHalfDays: r.deltaHalfDays, reason: r.reason, note: r.note || '', request: r.request ? String(r.request) : null, at: r.createdAt,
  }));
}
