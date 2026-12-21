/**
 * Who sees and changes what on the sales calendar (owner-approved 2026-12-21).
 *
 *   GTM member   sees     what is assigned to them, what they made, whole-team events
 *                changes  what they made for themselves; on something given to them:
 *                         move it, set its reminder, mark it done
 *                assigns  only themselves
 *   GTM head     sees     everyone in GTM; changes and assigns to any of them
 *   admin        sees and changes everything
 *   Marketing    sees     the sales team's meetings and activities (no customer, no notes),
 *                         and in full what they made or are on
 *                changes  what they made; assigns to anyone in GTM
 *   other teams  nothing (403)
 *
 * An event someone may not see answers 404, so its existence does not leak.
 */
import AppError from '../../utils/AppError.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';

export const fail = (message, status = 400) => new AppError(message, status, { expose: true });
export const idOf = (v) => (v == null ? '' : String(v._id ?? v));
export const same = (a, b) => !!a && !!b && idOf(a) === idOf(b);

/** 'admin' | 'head' | 'member' | 'marketing' | null */
export function calendarRole(u) {
  if (u?.role === 'admin') return 'admin';
  const gtm = gtmRoleOf(u);
  if (gtm) return gtm === 'head' ? 'head' : 'member';
  if (u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.MARKETING) return 'marketing';
  return null;
}

export function assertCalendar(u) {
  const role = calendarRole(u);
  if (!role) throw fail('The sales calendar is for the GTM team, Marketing and admin.', 403);
  return role;
}

/** May give events to other people in GTM, and look at other people's calendars. */
export const mayAssign = (u) => ['admin', 'head', 'marketing'].includes(calendarRole(u));
/** Sees everyone's lead follow-ups and dues, as on the lead sheets. */
export const seesTeamRecords = (u) => ['admin', 'head'].includes(calendarRole(u));

/** What Marketing sees of events that are not theirs. */
const OPEN_TO_MARKETING = Object.freeze(['meeting', 'other']);

const isOn = (u, e) => (e.assignees || []).some((p) => same(p.user, u._id));
const isMaker = (u, e) => same(e.createdBy, u._id);
/** `gtm`: a Set of the ids of everyone who is, or was, in GTM. */
const forSales = (e, gtm) => e.wholeTeam || (e.assignees || []).some((p) => gtm.has(idOf(p.user)));

export function canSee(u, e, gtm) {
  const role = calendarRole(u);
  if (role === 'admin') return true;
  if (!role) return false;
  if (isMaker(u, e) || isOn(u, e)) return true;
  if (role === 'head') return forSales(e, gtm);
  if (role === 'marketing') return OPEN_TO_MARKETING.includes(e.category) && forSales(e, gtm);
  return e.wholeTeam === true;
}

/** Customer, notes and outcome: everyone who sees it, except Marketing looking at someone else's. */
export const seesDetails = (u, e) => calendarRole(u) !== 'marketing' || isMaker(u, e) || isOn(u, e);

/** Title, people, everything; and delete. */
export function canEdit(u, e, gtm) {
  const role = calendarRole(u);
  return role === 'admin' || (!!role && isMaker(u, e)) || (role === 'head' && forSales(e, gtm));
}
/** The person it was given to: move it, set the reminder, mark it done. */
export const canWork = (u, e, gtm) => canEdit(u, e, gtm) || (!!calendarRole(u) && isOn(u, e));

/** The Mongo twin of canSee, narrowed to `people` (ids) when given. */
export function scopeQuery(u, gtm, people = null) {
  const role = calendarRole(u);
  const mine = [{ createdBy: u._id }, { 'assignees.user': u._id }];
  const sales = [{ wholeTeam: true }, { 'assignees.user': { $in: [...gtm] } }];
  let who;
  if (role === 'admin') who = {};
  else if (role === 'head') who = { $or: [...mine, ...sales] };
  else if (role === 'marketing') who = { $or: [...mine, { category: { $in: OPEN_TO_MARKETING }, $or: sales }] };
  else who = { $or: [...mine, { wholeTeam: true }] };
  if (!people) return who;
  return { $and: [who, { $or: [{ wholeTeam: true }, { 'assignees.user': { $in: people } }] }] };
}
