/**
 * Managing logins across the whole company: the list, pause / switch on again, sign
 * out everywhere, give access back, make or unmake an Admin. Adding, editing, a new
 * password and removing are in services/staffService.js (team heads use those too).
 *
 * Rules (who may: services/staffAuthority.js):
 *   - HR and admins only; HR never on an Admin's login; nobody on their own access
 *   - only an admin makes or unmakes an Admin, and one who can sign in always remains
 *   - every change and its history line are saved together; access that gets smaller
 *     ends every session at once
 *   - nothing is ever deleted: attendance, leave, payslips, orders and chats stay
 */
import bcrypt from 'bcryptjs';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import userRepository from '../repositories/userRepository.js';
import employeeRepository from '../repositories/hr/employeeRepository.js';
import departureRepository from '../repositories/staffDepartureRepository.js';
import { changeLoginWithHistory } from './staffLoginHistory.js';
import { publicMember } from './staffService.js';
import { isClockFree, startClocking, stopClocking } from './hr/attendance/workPlan.js';
import { recomputeDays } from './hr/attendance/dayService.js';
import { formatIsoDateIST } from '../utils/datetime.js';
import { STAFF_TEAMS, STAFF_TEAM_LABELS, GTM_SUB_ROLE_VALUES, isStaffTeam } from '../config/staff.js';
import {
  isAdminUser, isActiveStaffUser, isSelf, managesEveryTeam, mayManageLogin, loginPaused,
} from './staffAuthority.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const LIST_MAX = 500;
const NOT_FOUND = 'Login not found.';
const CHANGED = 'This login was changed by someone else. Reload and try again.';

const roleOf = (u) => {
  if (isAdminUser(u)) return 'admin';
  return isActiveStaffUser(u) ? 'staff' : 'removed';
};
const statusOf = (u) => {
  if (roleOf(u) === 'removed') return 'removed';
  return loginPaused(u) ? 'paused' : 'active';
};

/** One login as the HR and Admin screens show it. Never a password or token. */
export const shapeLoginRow = (actor, u, employee = null) => ({
  ...publicMember(u),
  team: u.staff?.team || null,
  teamLabel: STAFF_TEAM_LABELS[u.staff?.team] || '',
  role: roleOf(u),
  status: statusOf(u),
  lastLoginAt: u.lastLoginAt || null,
  removedAt: roleOf(u) === 'removed' ? (u.staff?.deactivatedAt || null) : null,
  employee: employee ? { id: String(employee._id), name: employee.name, employeeCode: employee.employeeCode } : null,
  // What the screen offers; the server checks each again.
  canManage: mayManageLogin(actor, u),
  isSelf: isSelf(actor, u),
});

/** GET /staff/logins?state=current|removed: everyone who can (or could) get in. */
export async function listLogins(actor, { state = 'current' } = {}) {
  if (!managesEveryTeam(actor)) throw fail('Only HR or an administrator can see every login.', 403);
  const users = await userRepository.findTeamLogins({ state, limit: LIST_MAX });
  const profiles = users.length ? await employeeRepository.findByUsers(users.map((u) => u._id)) : [];
  const byUser = new Map(profiles.map((p) => [String(p.user), p]));
  return users.map((u) => shapeLoginRow(actor, u, byUser.get(String(u._id))));
}

/** The login, if `actor` may change its access. Refusals say why. */
async function loginToChange(actor, userId) {
  if (!managesEveryTeam(actor)) throw fail('Only HR or an administrator can do this.', 403);
  const target = await userRepository.findById(userId);
  // A customer's account is never a staff login, whoever asks.
  if (!target || !(isAdminUser(target) || target.staff?.team)) throw fail(NOT_FOUND, 404);
  if (!mayManageLogin(actor, target)) throw fail('Only an administrator can change an Admin login.', 403);
  if (isSelf(actor, target)) throw fail('You cannot change your own access. Ask another admin.', 400);
  return target;
}

const needsAccess = (target) => {
  if (roleOf(target) === 'removed') throw fail('This person no longer has access.', 409);
};

/** The role it had when read, so a write never lands on a login that was just promoted or removed. */
const stillIs = (target) => (isAdminUser(target) ? { role: 'admin' } : { role: 'staff', 'staff.active': true });

const log = (req, target, details) => auditLogger.logAction(req, 'UPDATE', 'User', target._id, details);

/** Inside the change's own transaction: undo it if it would leave nobody in charge. */
async function keepAnAdmin(session) {
  if (await userRepository.countOpenAdmins(session) < 1) throw fail('This is the last Admin. Make someone else an Admin first.', 409);
}

/** POST /staff/members/:id/pause */
export async function pauseLogin(actor, userId, { reason = '' } = {}, req) {
  const target = await loginToChange(actor, userId);
  needsAccess(target);
  if (loginPaused(target)) return shapeLoginRow(actor, target);
  const saved = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.paused', reason, req, endSessions: true,
    write: async (session) => {
      const user = await userRepository.changeLogin(target._id, { ...stillIs(target), loginPausedAt: null }, { set: { loginPausedAt: new Date() }, endSessions: true }, session);
      if (user && isAdminUser(target)) await keepAnAdmin(session);
      return user;
    },
  });
  if (!saved) throw fail(CHANGED, 409);
  log(req, target, { change: 'login_paused' });
  return shapeLoginRow(actor, saved);
}

/** POST /staff/members/:id/resume */
export async function resumeLogin(actor, userId, { reason = '' } = {}, req) {
  const target = await loginToChange(actor, userId);
  needsAccess(target);
  if (!loginPaused(target)) return shapeLoginRow(actor, target);
  const saved = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.resumed', reason, req,
    write: (session) => userRepository.changeLogin(target._id, { ...stillIs(target), loginPausedAt: { $ne: null } }, { unset: ['loginPausedAt'] }, session),
  });
  if (!saved) throw fail(CHANGED, 409);
  log(req, target, { change: 'login_resumed' });
  return shapeLoginRow(actor, saved);
}

/** POST /staff/members/:id/sign-out: every phone and browser. They can sign in again. */
export async function signOutEverywhere(actor, userId, { reason = '' } = {}, req) {
  const target = await loginToChange(actor, userId);
  needsAccess(target);
  const saved = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.signed_out', reason, req, endSessions: true,
    write: (session) => userRepository.changeLogin(target._id, stillIs(target), { endSessions: true }, session),
  });
  if (!saved) throw fail(CHANGED, 409);
  log(req, target, { change: 'login_signed_out' });
  return shapeLoginRow(actor, saved);
}

/** { team, isHead, subRole } for someone joining a team, checked. */
function place({ team, isHead, subRole }) {
  if (!isStaffTeam(team)) throw fail('Choose a team.', 400);
  const head = isHead === true;
  const role = team === STAFF_TEAMS.SALES && !head ? (subRole || null) : null;
  if (role && !GTM_SUB_ROLE_VALUES.includes(role)) throw fail('Choose a GTM role.', 400);
  return { team, isHead: head, ...(role ? { subRole: role } : {}) };
}

/**
 * POST /staff/members/:id/restore { team, isHead?, subRole?, password? }: someone whose
 * access was removed comes back to the same account, so their history continues. A
 * company login needs a new password: whoever knew the old one must not get in with it.
 */
export async function restoreLogin(actor, userId, input = {}, req) {
  const target = await loginToChange(actor, userId);
  if (roleOf(target) !== 'removed') throw fail('This person already has access.', 409);
  // With the record still closed, the daily check would take the access away again.
  const record = await employeeRepository.findByUser(target._id);
  if (record?.status === 'exited') throw fail('Their employee record is closed. Use "Came back" on it first, then give access back.', 409);
  const at = new Date();
  const staff = { ...place(input), active: true, addedBy: actor._id, addedAt: at };
  if (target.companyAccount && !input.password) throw fail('Set a new password for this login.', 400);

  // A last day that is today or later would take the access away again by itself.
  const departure = await departureRepository.findOpenByUser(target._id);
  if (departure && departure.lastDay >= formatIsoDateIST(at)) {
    throw fail('Their resignation is still open. Cancel it first, then give access back.', 409);
  }

  const passwordHash = target.companyAccount ? await bcrypt.hash(String(input.password), await bcrypt.genSalt(10)) : null;
  const saved = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.restored', reason: input.reason, req, endSessions: true,
    changes: [{ field: 'access', from: 'off', to: 'on' }, { field: 'team', from: target.staff.team, to: staff.team }, { field: 'isHead', from: !!target.staff.isHead, to: staff.isHead }],
    write: (session) => userRepository.changeLogin(
      target._id, { role: 'customer', 'staff.active': false },
      { set: { role: 'staff', staff, ...(passwordHash ? { passwordHash } : {}) }, unset: ['loginPausedAt', 'staffPasswordView'], endSessions: true }, session,
    ),
  });
  if (!saved) throw fail(CHANGED, 409);
  log(req, target, { change: 'staff_access_restored', team: staff.team, isHead: staff.isHead });
  return shapeLoginRow(actor, saved);
}

/**
 * An Admin need not clock in (owner, 2027-01-02): from today when they become one, and
 * again from tomorrow when they stop. Saved with the change of role itself.
 */
async function setClockFree(userId, free, session) {
  const profile = await employeeRepository.findByUser(userId);
  if (!profile || free === isClockFree(profile.noClock)) return null;
  const today = formatIsoDateIST(new Date());
  const saved = await employeeRepository.setNoClock(profile._id, profile.rev || 0, (free ? stopClocking : startClocking)(profile.noClock, today), session);
  if (!saved) throw fail(CHANGED, 409);
  return saved;
}

/** POST /staff/members/:id/make-admin: an active staff member becomes an Admin. */
export async function makeAdmin(actor, userId, { reason = '' } = {}, req) {
  if (!isAdminUser(actor)) throw fail('Only an administrator can make someone an Admin.', 403);
  const target = await loginToChange(actor, userId);
  if (isAdminUser(target)) return shapeLoginRow(actor, target);
  if (!isActiveStaffUser(target)) throw fail('Give this person access to a team first.', 409);
  let excused = null;
  const saved = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.admin_given', reason, req, endSessions: true,
    changes: [{ field: 'role', from: 'staff', to: 'admin' }, { field: 'clockNeeded', from: true, to: false }],
    write: async (session) => {
      const user = await userRepository.changeLogin(
        target._id, stillIs(target),
        // They leave their team: an Admin holds no team work, so their open tasks move on.
        { set: { role: 'admin', 'staff.active': false, 'staff.deactivatedBy': actor._id, 'staff.deactivatedAt': new Date() }, endSessions: true }, session,
      );
      excused = user ? await setClockFree(target._id, true, session) : null;
      return user;
    },
  });
  if (!saved) throw fail(CHANGED, 409);
  // Today is worked out again without a late mark; any earlier day stays as it was.
  if (excused) await recomputeDays(excused._id, formatIsoDateIST(new Date()), formatIsoDateIST(new Date()), { storedOnly: true });
  log(req, target, { change: 'admin_given', team: target.staff.team });
  return shapeLoginRow(actor, saved);
}

/** POST /staff/members/:id/remove-admin { team, isHead?, subRole? }: an Admin goes (back) to a team. */
export async function removeAdmin(actor, userId, input = {}, req) {
  if (!isAdminUser(actor)) throw fail('Only an administrator can change an Admin login.', 403);
  const target = await loginToChange(actor, userId);
  if (!isAdminUser(target)) throw fail('This person is not an Admin.', 409);
  const staff = { ...place(input), active: true, addedBy: actor._id, addedAt: new Date() };
  const saved = await changeLoginWithHistory({
    actor, userId: target._id, action: 'login.admin_removed', reason: input.reason, req, endSessions: true,
    changes: [{ field: 'role', from: 'admin', to: 'staff' }, { field: 'team', from: null, to: staff.team }, { field: 'isHead', from: null, to: staff.isHead }],
    write: async (session) => {
      const user = await userRepository.changeLogin(target._id, { role: 'admin' }, { set: { role: 'staff', staff }, endSessions: true }, session);
      if (user) {
        await keepAnAdmin(session);
        await setClockFree(target._id, false, session);
      }
      return user;
    },
  });
  if (!saved) throw fail(CHANGED, 409);
  log(req, target, { change: 'admin_removed', team: staff.team, isHead: staff.isHead });
  return shapeLoginRow(actor, saved);
}
