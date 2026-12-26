/**
 * Which employees a caller may see in the team views. Decided ONLY here, on
 * the server, from the verified user (routes run after `protect`).
 *
 *   HR / admin     everyone current (optional ?team filter)
 *   team head      their own team + anyone whose `manager` is them
 *   manager        anyone whose `manager` is them
 *   employee       (calendar only) their own team; just themself with no team
 *
 * The dashboard ('manage') is refused with 403 to someone who manages nobody.
 */
import mongoose from 'mongoose';
import AppError from '../../../utils/AppError.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import { isHrOrAdmin, isActiveStaffUser } from '../../../middleware/hrAuth.js';
import { isStaffTeam } from '../../../config/staff.js';

export const CURRENT = Object.freeze(['onboarding', 'active', 'notice']);

const fail = (message, status) => new AppError(message, status, { expose: true });
const userId = (user) => new mongoose.Types.ObjectId(String(user._id));

/** Does the caller look after this employee (HR, their head or their manager), or are they just a teammate? */
export const isManaged = (actor, role, e) => role === 'hr' || (!!e.manager && String(e.manager) === String(actor._id))
  || (role === 'head' && !!e.team && e.team === actor.staff?.team);

/**
 * @param {object} actor  req.user
 * @param {'manage'|'calendar'} mode
 * @param {{ team?: string }} opts
 * @returns {Promise<{ query: object, role: 'hr'|'head'|'manager'|'employee', self: object|null }>}
 */
export async function teamScope(actor, mode, { team } = {}) {
  if (!actor?._id) throw fail('Not authorized', 401);
  const base = { status: { $in: [...CURRENT] } };
  if (isHrOrAdmin(actor)) {
    const self = await employeeRepository.findByUser(actor._id);
    return { query: team && isStaffTeam(team) ? { ...base, team } : base, role: 'hr', self };
  }
  if (!isActiveStaffUser(actor)) throw fail('Only staff can see this', 403);

  const self = await employeeRepository.findByUser(actor._id);
  const reports = { manager: userId(actor) };
  if (actor.staff.isHead === true && actor.staff.team) {
    return { query: { ...base, $or: [{ team: actor.staff.team }, reports] }, role: 'head', self };
  }
  if (mode === 'manage') {
    const any = await employeeRepository.list({ ...base, ...reports }, { select: '_id', sort: { _id: 1 }, limit: 1 });
    if (!any.length) throw fail('Only HR, an administrator, a team head or a manager can see this', 403);
    return { query: { ...base, ...reports }, role: 'manager', self };
  }
  // Calendar for an ordinary employee: their own team (plus anyone they manage).
  if (!self) throw fail('Your HR profile is not set up yet. Please ask HR.', 404);
  const myTeam = self.team || actor.staff.team || '';
  const or = [{ _id: self._id }, reports];
  if (myTeam) or.push({ team: myTeam });
  return { query: { ...base, $or: or }, role: 'employee', self };
}
