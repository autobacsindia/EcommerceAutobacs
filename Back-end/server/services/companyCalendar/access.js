/**
 * Who sees and changes what on the company calendar (owner-approved 2026-12-26). Decided
 * here only; the website and RV Team just show what the server answers.
 *
 *   employee   sees     events for everyone, for their team, or for them by name
 *              changes  nothing
 *   team head  the same, and makes and changes meetings, events and deadlines for people in
 *              their own team (whoever was head when it was made)
 *   HR         the same as any employee, and makes and changes HR events for anyone
 *   admin      sees and changes everything, except personal events
 *   editors    of a shared calendar (calendars.js) also make and change the events in it
 *   everyone   makes personal events: seen and changed by whoever made them, and nobody else
 *
 * Rights follow the person's CURRENT team and role, read on every request: someone who
 * moves team or stops being head loses the old team's calendar at once. An event someone
 * may not see answers 404, so its existence does not leak.
 */
import { COMPANY_KINDS, HEAD_KINDS, PERSONAL } from '../../config/companyCalendar.js';
import { STAFF_TEAMS, STAFF_TEAM_LABELS } from '../../config/staff.js';
import { isActiveStaffUser, isAdminUser, isHrUser } from '../../middleware/hrAuth.js';
import { fail, idOf, same } from '../salesCalendar/access.js';

export { fail, idOf, same };

export const teamOf = (u) => (isActiveStaffUser(u) ? u.staff.team || '' : '');
export const isHeadUser = (u) => isActiveStaffUser(u) && u.staff.isHead === true && !!u.staff.team;

export function assertStaff(u) {
  if (!isAdminUser(u) && !isActiveStaffUser(u)) throw fail('The company calendar is for staff only.', 403);
}

/** The kinds this person may make: [] = they only look. */
export function kindsFor(u) {
  if (isAdminUser(u)) return [...COMPANY_KINDS];
  const kinds = isHeadUser(u) ? [...HEAD_KINDS] : [];
  if (isHrUser(u)) kinds.push('hr_event');
  return kinds;
}

const isPersonal = (e) => e.kind === PERSONAL;
/** What they may save: the kinds above, and always their own entries. */
export const mayMake = (u, kind) => kind === PERSONAL || kindsFor(u).includes(kind);

/** May this person use this kind for people outside their own team? */
export const mayReachEveryone = (u, kind) => isAdminUser(u) || (isHrUser(u) && kind === 'hr_event');

/** Whose event it becomes when `u` makes it. HR looks after an HR event an admin made. */
export const ownerTeamFor = (u, kind) => (kind === 'hr_event' ? STAFF_TEAMS.HR : isAdminUser(u) || kind === PERSONAL ? '' : teamOf(u));

export function isInvited(u, e) {
  if (isPersonal(e)) return same(e.createdBy, u._id);
  return sees(u, e.audience);
}
/** Is an event or calendar with this audience for them? */
export function sees(u, { mode, teams = [], people = [] }) {
  if (mode === 'all') return true;
  if (mode === 'teams') return !!teamOf(u) && teams.includes(teamOf(u));
  return people.some((p) => same(p.user, u._id));
}

export const audienceLabel = ({ mode, teams, people }) => (mode === 'all' ? 'Everyone' : mode === 'teams' ? teams.map((t) => STAFF_TEAM_LABELS[t]).join(', ') : `${people.length} ${people.length === 1 ? 'person' : 'people'}`);

export function canEdit(u, e) {
  if (isPersonal(e)) return same(e.createdBy, u._id);
  if (isAdminUser(u) || e.editors?.some((p) => same(p.user, u._id))) return true;
  if (!e.ownerTeam || e.ownerTeam !== teamOf(u)) return false;
  return e.kind === 'hr_event' ? isHrUser(u) : isHeadUser(u);
}
export const canSee = (u, e) => isInvited(u, e) || canEdit(u, e);

/** The events they run: the Mongo twin of canEdit but for shared calendars they only add to. null = nothing. */
export function editQuery(u) {
  if (isAdminUser(u)) return { kind: { $ne: PERSONAL } };
  const or = [];
  if (isHeadUser(u)) or.push({ ownerTeam: teamOf(u), kind: { $ne: 'hr_event' } });
  if (isHrUser(u)) or.push({ ownerTeam: STAFF_TEAMS.HR, kind: 'hr_event' });
  return or.length ? { $or: or } : null;
}

/** The Mongo twin of `sees`, as a list for $or. */
export function audienceScope(u) {
  const team = teamOf(u);
  return [{ 'audience.mode': 'all' }, { 'audience.mode': 'people', 'audience.people.user': u._id }, ...(team ? [{ 'audience.mode': 'teams', 'audience.teams': team }] : [])];
}
/** The Mongo twin of canSee. */
export function scopeQuery(u) {
  if (isAdminUser(u)) return { $or: [{ kind: { $ne: PERSONAL } }, { createdBy: u._id }] };
  return { $or: [...audienceScope(u), { 'editors.user': u._id }, ...(editQuery(u)?.$or ?? [])] };
}

/** Who else is on an HR event is nobody else's business: an appraisal, an exit talk. */
export const seesPeople = (u, e) => e.kind !== 'hr_event' || canEdit(u, e);
