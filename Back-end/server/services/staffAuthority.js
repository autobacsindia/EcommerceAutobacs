/**
 * Who may manage whose staff login. One rule, used by the team panels, the HR and
 * Admin panels and the phone apps, so they cannot disagree (owner, 2 Jan 2027):
 *
 *   admin   every login, Admin logins included
 *   HR      every login except an Admin's
 *   head    members of their own team: add, new password, remove
 *   others  nobody
 *
 * Nobody, whoever they are, changes their own team, role or access here: another
 * person with the authority does it. Only an admin makes or unmakes an Admin.
 * Pure: services pass in the two user documents.
 */
import { isAdminUser, isHrUser, isActiveStaffUser } from '../middleware/hrAuth.js';

export { isAdminUser, isHrUser, isActiveStaffUser };
export const isActiveHead = (u) => isActiveStaffUser(u) && u.staff.isHead === true;
/** Admin or HR: people who manage logins in every team. */
export const managesEveryTeam = (u) => isAdminUser(u) || isHrUser(u);
export const isSelf = (actor, target) => String(actor?._id) === String(target?._id);

/** May `actor` manage `target`'s login at all? Says nothing about acting on oneself. */
export function mayManageLogin(actor, target) {
  if (!actor || !target) return false;
  if (isAdminUser(actor)) return true;
  if (isAdminUser(target)) return false;
  if (isHrUser(actor)) return true;
  return isActiveHead(actor) && isActiveStaffUser(target)
    && target.staff.team === actor.staff.team && target.staff.isHead !== true;
}

/** A company login works only while the person is active staff or an admin. */
export const companyLoginClosed = (u) => !!u?.companyAccount && !isAdminUser(u) && !isActiveStaffUser(u);
/** Paused by HR or an admin: nobody gets in with it until it is switched on again. */
export const loginPaused = (u) => !!u?.loginPausedAt;
export const LOGIN_PAUSED_MESSAGE = 'Your access is paused. Please ask HR or an admin.';
