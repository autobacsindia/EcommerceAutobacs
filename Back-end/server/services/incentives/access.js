/**
 * Who may see whose Roav Points.
 *   admin        — everyone, plus rules / month close / export.
 *   Accounts     — everyone, READ-ONLY (statements, rows, the all-entries list).
 *                  Rules, lock/approve/re-open, the payroll CSV and order flags
 *                  stay admin-only (routes gate those with `admin`).
 *   GTM head     — every active GTM (sales team) member, and themself.
 *   GTM member   — their own figures, plus each active GTM teammate's POINTS
 *                  (teamPoints.js: name, role and points; no rupees, no orders).
 *   anyone else  — their own figures only.
 * Name-only CRM reps (earnerKey 'r:…') have no login, so only an admin sees them.
 */
import { activeTeamMemberIds } from '../../repositories/incentiveRepository.js';
import AppError from '../../utils/AppError.js';
import { gtmRoleOf, STAFF_TEAMS } from '../../config/staff.js';

export const isAdmin = (user) => user?.role === 'admin';
export const isGtmHead = (user) => gtmRoleOf(user) === 'head';
/** An ACTIVE member of the Accounts team (a deactivated login sees nothing). */
export const isAccounts = (user) => user?.role === 'staff' && user.staff?.active === true
  && user.staff?.team === STAFF_TEAMS.ACCOUNTS;
/** Admin or Accounts: may read every person's figures (never change them). */
export const seesEveryone = (user) => isAdmin(user) || isAccounts(user);

/** Route guard for the read-only all-people views. 403 for everyone else. */
export function everyoneViewer(req, res, next) {
  if (seesEveryone(req.user)) return next();
  return next(new AppError('Only admin or the Accounts team can see everyone\'s Roav Points', 403, { expose: true }));
}

/** Route guard for the GTM points list: any active GTM member, or an admin. */
export function gtmPointsViewer(req, res, next) {
  if (isAdmin(req.user) || gtmRoleOf(req.user)) return next();
  return next(new AppError('Only the GTM team can see GTM Roav Points', 403, { expose: true }));
}
export const selfKey = (user) => `u:${user._id}`;

/** Earner keys a head may see. */
export async function teamKeys(user) {
  const members = await activeTeamMemberIds(STAFF_TEAMS.SALES);
  const keys = new Set(members.map((m) => `u:${m._id}`));
  keys.add(selfKey(user));
  return [...keys];
}

/** null = no filter (admin); otherwise a Mongo filter on earnerKey. */
export async function teamFilter(user) {
  if (seesEveryone(user)) return null;
  if (isGtmHead(user)) return { $in: await teamKeys(user) };
  throw new AppError('Only the GTM head, Accounts or an admin can see team figures', 403, { expose: true });
}

export async function assertCanSee(user, earnerKey) {
  if (seesEveryone(user) || earnerKey === selfKey(user)) return;
  if (isGtmHead(user) && (await teamKeys(user)).includes(earnerKey)) return;
  throw new AppError('Not authorized', 403);
}
