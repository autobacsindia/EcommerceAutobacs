/**
 * Linking an HR profile to a staff login. The phone app finds "my profile" by
 * the signed-in user (middleware/hrAuth.js loadSelfEmployee), so a profile
 * without a linked login cannot use the app at all.
 *
 * Rules:
 *   - only an active staff login (or an admin) can be linked; never a customer
 *   - one login ↔ one profile (checked here with a clear message; the partial
 *     unique index hr_employee_user_unique is the backstop for a race)
 *   - CAS on `rev`, like every profile write; an exited profile is read-only
 *   - linking ticks the "Login created" onboarding item in the same write
 *   - every link / unlink is in the HR audit log
 */
import mongoose from 'mongoose';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import userRepository from '../../repositories/userRepository.js';
import AppError from '../../utils/AppError.js';
import { isCompanyEmail } from '../../config/staff.js';
import { recordHrAudit } from './audit.js';
import { shapeEmployee } from './employeeService.js';
import { isClockFree, startClocking } from './attendance/workPlan.js';
import { istDate } from './attendance/time.js';
import { createCompanyAccount } from '../staffService.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const SEARCH_MAX = 20;
const QUERY_MAX = 80;

const isActiveStaff = (u) => !!u && (u.role === 'admin' || (u.role === 'staff' && u.staff?.active === true));

/** What HR sees about a login: who it is, never a password or token. */
export function shapeLogin(u) {
  if (!u) return null;
  const company = !!u.username || isCompanyEmail(u.email);
  return {
    id: String(u._id),
    name: u.name || '',
    // A company account signs in with its username; its email is a placeholder.
    email: company ? '' : (u.email || ''),
    username: u.username || '',
    role: u.role,
    team: u.staff?.team || '',
    active: isActiveStaff(u),
    paused: !!u.loginPausedAt,
  };
}

/** GET /hr/logins?q= — staff logins for the picker, with who already has each one. */
export async function searchStaffLogins(q) {
  const term = String(q || '').trim().slice(0, QUERY_MAX);
  const users = await userRepository.searchStaffLogins(term, SEARCH_MAX);
  const taken = users.length ? await employeeRepository.findByUsers(users.map((u) => u._id)) : [];
  const byUser = new Map(taken.map((p) => [String(p.user), p]));
  return users.map((u) => {
    const p = byUser.get(String(u._id));
    return { ...shapeLogin(u), linkedTo: p ? { id: String(p._id), name: p.name, employeeCode: p.employeeCode } : null };
  });
}

/** GET /hr/employees/:id/login — the linked login, or null. */
export async function getEmployeeLogin(employee) {
  if (!employee?.user) return null;
  return shapeLogin(await userRepository.findLoginSummary(employee.user));
}

/**
 * PUT /hr/employees/:id/login { user: id | null, rev, reason? }.
 * Returns { employee, login }. Linking the login it already has is a no-op.
 */
export async function setEmployeeLogin(actor, employeeId, { user, rev, reason = '' } = {}, req = null) {
  if (rev === undefined || rev === null || !Number.isInteger(Number(rev))) throw fail('rev is required', 400);
  if (user !== null && (typeof user !== 'string' || !mongoose.isValidObjectId(user))) {
    throw fail('Choose a login, or send null to unlink', 400);
  }

  const before = await employeeRepository.findById(employeeId);
  if (!before) throw fail('Employee not found', 404);
  if (before.status === 'exited') throw fail('This employee has left; their record is read-only', 409);
  const current = before.user ? String(before.user) : null;

  let login = null;
  if (user === null) {
    if (!current) throw fail('No login is linked to this employee', 400);
  } else {
    if (current === user) {
      return { employee: shapeEmployee(before), login: await getEmployeeLogin(before) };
    }
    const u = await userRepository.findLoginSummary(user);
    if (!isActiveStaff(u)) throw fail('That login is not an active staff account', 400);
    const other = await employeeRepository.findByUser(u._id);
    if (other && String(other._id) !== String(before._id)) {
      throw fail(`This login is already linked to ${other.name} (${other.employeeCode})`, 409);
    }
    login = u;
  }

  const set = { user: login ? login._id : null };
  // Being excused from clocking in belongs to an Admin login; it does not stay without one.
  if (isClockFree(before.noClock) && login?.role !== 'admin') set.noClock = startClocking(before.noClock, istDate(new Date()));
  // Team is a snapshot of the login's team; fill it when the profile has none.
  if (login && !before.team && login.staff?.team) set.team = login.staff.team;

  let updated;
  try {
    updated = await employeeRepository.setLoginIfRev(before._id, Number(rev), set, actor._id, { tickLogin: !!login });
  } catch (err) {
    if (err?.code === 11000 && err.keyPattern?.user) throw fail('This login is already linked to another employee', 409);
    throw err;
  }
  if (!updated) throw fail('This profile was changed by someone else since you opened it. Reload and try again.', 409);

  await recordHrAudit({
    action: login ? 'employee.login_linked' : 'employee.login_unlinked',
    entity: 'EmployeeProfile', entityId: updated._id, subject: updated._id, actor, reason, req,
    changes: [{ field: 'user', from: current, to: login ? String(login._id) : null }],
  });
  return { employee: shapeEmployee(updated), login: shapeLogin(login) };
}

/**
 * POST /hr/employees/:id/login { username, password, team, isHead?, subRole?, phone?, rev }:
 * make a company login for this person and link it, in one step. Both are saved or
 * neither is. The password is never returned: whoever typed it hands it over.
 */
export async function createEmployeeLogin(actor, employee, input = {}, req = null) {
  const rev = Number(input.rev);
  if (!Number.isInteger(rev)) throw fail('rev is required', 400);
  if (employee.status === 'exited') throw fail('This employee has left; their record is read-only', 409);
  if (employee.user) throw fail('This employee already has a login', 409);
  let linked = null;
  const member = await createCompanyAccount(actor, {
    ...input, name: employee.name, phone: input.phone || employee.phone, team: input.team || employee.team,
  }, req, {
    employee,
    alsoInTx: async (user, session) => {
      const set = { user: user._id, ...(employee.team ? {} : { team: user.staff.team }) };
      linked = await employeeRepository.setLoginIfRev(employee._id, rev, set, actor._id, { tickLogin: true, session });
      if (!linked) throw fail('This profile was changed by someone else since you opened it. Reload and try again.', 409);
      await recordHrAudit({
        action: 'employee.login_linked', entity: 'EmployeeProfile', entityId: linked._id, subject: linked._id, actor, req, session,
        changes: [{ field: 'user', from: null, to: String(user._id) }],
      });
    },
  });
  return { employee: shapeEmployee(linked), login: shapeLogin(await userRepository.findLoginSummary(member.id)) };
}
