/**
 * Who may use a department's Google account. Decided here only, from the person's CURRENT
 * team and role on every request: someone who moves team, leaves, or is taken off loses it at
 * once. Admins may use every account and are the only ones who manage them.
 *
 * Staff also need the switch (Feature switches: google-services) to be on.
 */
import { isActiveStaffUser, isAdminUser } from '../../middleware/hrAuth.js';
import { hasLeftWork } from '../chatAdminAccess.js';
import { isFeatureOn } from '../featureFlagService.js';
import { same } from '../salesCalendar/access.js';

/** By the record alone. Pure. */
export function isOn(connection, user) {
  if (isAdminUser(user)) return true;
  if (!isActiveStaffUser(user)) return false;
  if (connection.deny.some((p) => same(p.user, user._id))) return false;
  return connection.teams.includes(user.staff.team) || connection.allow.some((p) => same(p.user, user._id));
}

/** May this person use Google accounts at all right now? */
async function mayUseAny(user) {
  if (isAdminUser(user)) return true;
  return isActiveStaffUser(user) && (await isFeatureOn('team-panel', 'google-services')) && !(await hasLeftWork(user));
}

export const usableBy = async (connections, user) => ((await mayUseAny(user)) ? connections.filter((c) => isOn(c, user)) : []);
