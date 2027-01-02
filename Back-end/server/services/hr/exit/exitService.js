/**
 * Resignation / exit (docs/ADR-hr-system.md "Exit"). Status changes only:
 *
 *   record   → ExitCase 'accepted' (open), employee 'notice', exitDate = last day
 *   change   → a new last day while still on notice
 *   withdraw → ExitCase 'withdrawn' (closed), employee back to 'active', exitDate cleared
 *   complete → once the last day has come: ExitCase 'settled' (closed),
 *              employee 'exited' (read-only), attendance phones revoked
 *
 * Money: no new maths. The month of the last day is paid by the normal
 * payroll run, which already pro-rates to exitDate (payroll/calculate.js
 * notEmployedDays). Leave encashment or notice recovery go in as payroll extra
 * lines. Because exitDate changes that month's pay, it can only change while
 * that month's payroll is still a draft (or not prepared yet).
 *
 * Every change is CAS (rev) + one transaction + an audit row. Nothing is deleted.
 */
import mongoose from 'mongoose';
import exitRepository from '../../../repositories/hr/exitRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import payrollRepository from '../../../repositories/hr/payrollRepository.js';
import { EXIT_TYPES, DATE_RE } from '../../../config/hr.js';
import { isOwnRecord, OWN_RECORD_MESSAGE } from '../../../middleware/hrAuth.js';
import { recordHrAudit } from '../audit.js';
import { withTx, isDuplicateKey } from '../payroll/tx.js';
import { revokeDevices } from '../attendance/devices.js';
import { istDate } from '../attendance/time.js';
import AppError from '../../../utils/AppError.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const MAX_NOTICE_DAYS = 180;
const MAX_ASSETS = 30;
const PAGE_MAX = 50;
const CURRENT = ['onboarding', 'active'];

const isRealDate = (s) => DATE_RE.test(String(s || '')) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const checkRev = (rev) => {
  if (rev === undefined || rev === null || !Number.isInteger(Number(rev))) throw fail('rev is required', 400);
  return Number(rev);
};
const reasonOf = (r, min = 0) => {
  const s = String(r ?? '').trim().slice(0, 1000);
  if (s.length < min) throw fail('Say why (at least a few words).', 400);
  return s;
};

export const shapeExit = (c, employee = null) => (c ? {
  id: String(c._id),
  employee: String(c.employee),
  employeeName: employee?.name,
  employeeCode: employee?.employeeCode,
  type: c.type,
  status: c.status,
  open: !!c.open,
  resignedOn: c.resignedOn,
  noticeDays: c.noticeDays,
  lastDay: c.lastDay,
  reason: c.reason || '',
  assets: (c.assets || []).map((a) => ({ label: a.label, returned: !!a.returned })),
  rev: c.rev || 0,
  createdAt: c.createdAt,
} : null);

/** exitDate decides the pay of its month, so it may move only while that month's payroll is a draft. */
export async function assertPayrollOpen(dates, session) {
  for (const month of [...new Set(dates.filter(Boolean).map((d) => d.slice(0, 7)))]) {
    const run = await payrollRepository.findRun(month, session);
    if (run && run.status !== 'draft') {
      throw fail(`The ${month} payroll is ${run.status}. Unlock it before changing a last working day in that month.`, 409);
    }
  }
}

function checkAssets(assets) {
  if (assets === undefined) return undefined;
  if (!Array.isArray(assets) || assets.length > MAX_ASSETS) throw fail(`assets must be a list of up to ${MAX_ASSETS} items`, 400);
  return assets.map((a) => {
    const label = String(a?.label ?? '').trim().slice(0, 80);
    if (!label) throw fail('Each item needs a name (for example "Laptop")', 400);
    if (a.returned !== undefined && typeof a.returned !== 'boolean') throw fail('returned must be true or false', 400);
    return { label, returned: a.returned === true };
  });
}

/** HR records a resignation (or other exit) with the last working day. */
export async function recordExit(actor, employee, input = {}, { req = null, now = new Date() } = {}) {
  if (isOwnRecord(actor, employee)) throw fail(OWN_RECORD_MESSAGE, 403);
  const type = String(input.type || 'resignation');
  if (!EXIT_TYPES.includes(type)) throw fail(`type must be one of ${EXIT_TYPES.join(', ')}`, 400);
  const resignedOn = String(input.resignedOn || istDate(now));
  const lastDay = String(input.lastDay || '');
  if (!isRealDate(resignedOn)) throw fail('resignedOn must be a real day, YYYY-MM-DD', 400);
  if (!isRealDate(lastDay)) throw fail('Pick the last working day', 400);
  if (lastDay < resignedOn) throw fail('The last working day cannot be before the day they resigned', 400);
  if (employee.joinDate && lastDay < employee.joinDate) throw fail('The last working day cannot be before they joined', 400);
  const noticeDays = daysBetween(resignedOn, lastDay);
  if (noticeDays > MAX_NOTICE_DAYS) throw fail(`The last day can be at most ${MAX_NOTICE_DAYS} days after resigning`, 400);
  const reason = reasonOf(input.reason);
  const assets = checkAssets(input.assets) ?? [];
  if (employee.status === 'notice') {
    // A retried "Save" (lost response) finds its own case: same answer, nothing new written.
    const open = await exitRepository.findOpenForEmployee(employee._id);
    if (open && open.lastDay === lastDay && open.type === type && open.resignedOn === resignedOn) return shapeExit(open, employee);
  }
  if (!CURRENT.includes(employee.status)) {
    throw fail(employee.status === 'notice' ? 'This person is already serving notice.' : 'This person has already left.', 409);
  }
  try {
    return await withTx(async (session) => {
      await assertPayrollOpen([lastDay], session);
      const emp = await exitRepository.setEmployeeExitState(employee._id, CURRENT, { status: 'notice', exitDate: lastDay }, actor._id, session);
      if (!emp) throw fail('This profile changed meanwhile. Reload and try again.', 409);
      const c = await exitRepository.create({
        employee: employee._id, type, status: 'accepted', resignedOn, noticeDays, lastDay, reason, assets, open: true, createdBy: actor._id,
      }, session);
      await recordHrAudit({
        action: 'exit.recorded', entity: 'ExitCase', entityId: c._id, subject: employee._id, actor, req, session, reason,
        changes: [{ field: 'status', from: employee.status, to: 'notice' }, { field: 'exitDate', from: employee.exitDate || null, to: lastDay }, { field: 'type', from: null, to: type }],
      });
      return shapeExit(c, emp);
    });
  } catch (err) {
    if (isDuplicateKey(err)) throw fail('This person already has an open exit.', 409);
    throw err;
  }
}

async function loadOpen(id, session = null) {
  if (!mongoose.isValidObjectId(id)) throw fail('Exit not found', 404);
  const c = await exitRepository.findById(id, session);
  if (!c) throw fail('Exit not found', 404);
  const employee = await employeeRepository.findById(c.employee);
  if (!employee) throw fail('Exit not found', 404);
  return { c, employee };
}

/** Change the last working day (and/or the asset checklist) while on notice. */
export async function updateExit(actor, id, input = {}, { req = null } = {}) {
  const rev = checkRev(input.rev);
  const { c, employee } = await loadOpen(id);
  if (isOwnRecord(actor, employee)) throw fail(OWN_RECORD_MESSAGE, 403);
  if (c.status !== 'accepted') throw fail(`This exit is already ${c.status}.`, 409);
  const set = {};
  const changes = [];
  if (input.lastDay !== undefined) {
    const lastDay = String(input.lastDay);
    if (!isRealDate(lastDay)) throw fail('Pick the last working day', 400);
    if (lastDay < c.resignedOn) throw fail('The last working day cannot be before the day they resigned', 400);
    const noticeDays = daysBetween(c.resignedOn, lastDay);
    if (noticeDays > MAX_NOTICE_DAYS) throw fail(`The last day can be at most ${MAX_NOTICE_DAYS} days after resigning`, 400);
    if (lastDay !== c.lastDay) {
      set.lastDay = lastDay;
      set.noticeDays = noticeDays;
      changes.push({ field: 'lastDay', from: c.lastDay, to: lastDay });
    }
  }
  const assets = checkAssets(input.assets);
  if (assets) {
    set.assets = assets;
    changes.push({ field: 'assets', from: `${(c.assets || []).filter((a) => a.returned).length}/${(c.assets || []).length} returned`, to: `${assets.filter((a) => a.returned).length}/${assets.length} returned` });
  }
  if (!Object.keys(set).length) throw fail('Nothing to change', 400);
  const reason = reasonOf(input.reason, set.lastDay ? 3 : 0);
  return withTx(async (session) => {
    if (set.lastDay) {
      await assertPayrollOpen([c.lastDay, set.lastDay], session);
      const emp = await exitRepository.setEmployeeExitState(employee._id, ['notice'], { exitDate: set.lastDay }, actor._id, session);
      if (!emp) throw fail('This profile changed meanwhile. Reload and try again.', 409);
    }
    const row = await exitRepository.updateIfRev(c._id, rev, set, { fromStatus: 'accepted', session });
    if (!row) throw fail('This exit was changed by someone else. Reload and try again.', 409);
    await recordHrAudit({ action: 'exit.updated', entity: 'ExitCase', entityId: c._id, subject: employee._id, actor, req, session, reason, changes });
    return shapeExit(row, employee);
  });
}

/** They are staying after all: back to active, last day cleared. The case is kept, marked withdrawn. */
export async function withdrawExit(actor, id, input = {}, { req = null } = {}) {
  const rev = checkRev(input.rev);
  const reason = reasonOf(input.reason, 3);
  const { c, employee } = await loadOpen(id);
  if (isOwnRecord(actor, employee)) throw fail(OWN_RECORD_MESSAGE, 403);
  if (c.status === 'withdrawn') return { exit: shapeExit(c, employee), replay: true };
  if (c.status !== 'accepted') throw fail(`This exit is already ${c.status}.`, 409);
  return withTx(async (session) => {
    await assertPayrollOpen([c.lastDay], session);
    const emp = await exitRepository.setEmployeeExitState(employee._id, ['notice'], { status: 'active', exitDate: null }, actor._id, session);
    if (!emp) throw fail('This profile changed meanwhile. Reload and try again.', 409);
    const row = await exitRepository.updateIfRev(c._id, rev, { status: 'withdrawn', open: false }, { fromStatus: 'accepted', session });
    if (!row) throw fail('This exit was changed by someone else. Reload and try again.', 409);
    await recordHrAudit({
      action: 'exit.withdrawn', entity: 'ExitCase', entityId: c._id, subject: employee._id, actor, req, session, reason,
      changes: [{ field: 'status', from: 'notice', to: 'active' }, { field: 'exitDate', from: c.lastDay, to: null }],
    });
    return { exit: shapeExit(row, emp), replay: false };
  });
}

/**
 * The last day has come: the employee becomes 'exited' (read-only) and their
 * attendance phones are revoked. Their final month is paid by that month's
 * payroll (pro-rated to the last day).
 */
export async function completeExit(actor, id, input = {}, { req = null, now = new Date() } = {}) {
  const rev = checkRev(input.rev);
  const { c, employee } = await loadOpen(id);
  if (isOwnRecord(actor, employee)) throw fail(OWN_RECORD_MESSAGE, 403);
  if (c.status === 'settled') return { exit: shapeExit(c, employee), replay: true };
  if (c.status !== 'accepted') throw fail(`This exit is already ${c.status}.`, 409);
  const today = istDate(now);
  if (c.lastDay > today) throw fail(`Their last working day is ${c.lastDay}. Mark them as left on or after that day.`, 422);
  return withTx(async (session) => {
    const emp = await exitRepository.setEmployeeExitState(employee._id, ['notice'], { status: 'exited' }, actor._id, session);
    if (!emp) throw fail('This profile changed meanwhile. Reload and try again.', 409);
    const row = await exitRepository.updateIfRev(c._id, rev, { status: 'settled', open: false }, { fromStatus: 'accepted', session });
    if (!row) throw fail('This exit was changed by someone else. Reload and try again.', 409);
    await revokeDevices(employee._id, session, { actor, reason: 'exit' });
    const pending = (c.assets || []).filter((a) => !a.returned).map((a) => a.label);
    await recordHrAudit({
      action: 'exit.completed', entity: 'ExitCase', entityId: c._id, subject: employee._id, actor, req, session,
      reason: pending.length ? `Not returned: ${pending.join(', ')}` : '',
      changes: [{ field: 'status', from: 'notice', to: 'exited' }],
    });
    return { exit: shapeExit(row, emp), replay: false };
  });
}

/** The person's open exit, else their latest one (or null). */
export async function exitForEmployee(employeeId) {
  const c = (await exitRepository.findOpenForEmployee(employeeId)) || (await exitRepository.latestForEmployee(employeeId));
  return shapeExit(c);
}

/** HR list: open exits (on notice) by default, newest first, with names (one query per page). */
export async function listExits({ status = 'open', cursor, limit } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 25, 1), PAGE_MAX);
  const filter = status === 'open' ? { open: true } : {};
  if (cursor) {
    if (!mongoose.isValidObjectId(cursor)) throw fail('Bad cursor', 400);
    filter._id = { $lt: new mongoose.Types.ObjectId(String(cursor)) };
  }
  const rows = await exitRepository.list(filter, { limit: lim + 1 });
  const page = rows.slice(0, lim);
  const people = new Map((await exitRepository.namesByIds(page.map((r) => r.employee))).map((e) => [String(e._id), e]));
  return {
    items: page.map((c) => shapeExit(c, people.get(String(c.employee)))),
    nextCursor: rows.length > lim ? String(page[page.length - 1]._id) : null,
  };
}
