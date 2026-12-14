/**
 * Who owns a follow-up step, and who hears about each ladder level.
 *
 * Owner rule (2026-12-03): an admin is NEVER a holder, owner or assignee. Admins
 * only watch (the board / overview). Since 2026-12-05 they hear no ladder level
 * at all — their alerts are approvals, which come from each approval's own code.
 *
 *   owner   the person who moved the item into the stage (parcel: who set its
 *           date / dispatched it; any other source: the person it names), if
 *           they are still active staff on a team that works that stage.
 *           Otherwise (left, deactivated, deleted, the system, an admin, or
 *           someone from another team such as accounts paying a supplier):
 *             → the person an admin assigned it to (still active staff)
 *             → the head of the stage's team
 *             → the team's active members, together (source 'team')
 *             → Unassigned: held by nobody, shown at the top of the admin
 *               overview with an "Assign to…" action.
 *   remind / due   the owner; a team owner → its members; an owner who has
 *           left / Unassigned → the same chain again (head → members). Never
 *           an admin: with nobody left it reaches nobody and waits, visible as
 *           Unassigned, for an admin to assign it.
 *   head    the owner's OWN team head(s), never the owner themself → else nobody
 *   admin   nobody (kept as a level for the record; admins are not alerted)
 *   A step only an admin can act on (team 'admins' — "pay this", a leave clash —
 *   or "Admin to act") alerts nobody at any level: admins get no late pop-ups at
 *   all (owner, 2026-12-14) and see it on the board / bell / Approvals instead.
 * Within one ladder cycle nobody hears twice.
 *
 * Old rows: before this rule a step with nobody to hold it was stored with the
 * owner "Admins" (source 'admins'), and a task given to an admin with that admin
 * as owner. effectiveOwner() reads both as "no owner" and re-runs the chain, so
 * no migration is needed.
 */
import userRepository from '../../repositories/userRepository.js';
import { STAFF_TEAM_LABELS } from '../../config/staff.js';
import { HEAD_ONLY_STAGES, ADMINS_TEAM } from '../../config/hotSoup.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
export const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''));

/** Owner sources that are not a person someone chose: an admin may (re)assign these. */
export const FALLBACK_SOURCES = Object.freeze(['team_head', 'team', 'unassigned', 'admins', 'assigned']);

/** Everyone who can be alerted: admins and active staff. One query per sweep. */
export async function loadPeople(repo = userRepository) {
  const users = await repo.findChatUsers();
  const byId = new Map(users.map((u) => [idOf(u._id), u]));
  const admins = users.filter((u) => u.role === 'admin').sort(byName);
  const heads = new Map();
  const members = new Map();
  for (const u of users) {
    if (!isActiveStaff(u) || !u.staff.team) continue;
    if (!members.has(u.staff.team)) members.set(u.staff.team, []);
    members.get(u.staff.team).push(u);
    if (u.staff.isHead !== true) continue;
    if (!heads.has(u.staff.team)) heads.set(u.staff.team, []);
    heads.get(u.staff.team).push(u);
  }
  for (const list of heads.values()) list.sort(byName);
  for (const list of members.values()) list.sort(byName);
  const staff = users.filter(isActiveStaff).sort(byName);
  return {
    byId,
    admins,
    staff,
    headsOf: (team) => heads.get(team) || [],
    membersOf: (team) => members.get(team) || [],
  };
}

const snapshot = (u, source) => ({ user: u._id, name: u.name || '', team: u.staff?.team || '', source });
export const teamName = (team) => `${STAFF_TEAM_LABELS[team] || team} team`;
const UNASSIGNED = Object.freeze({ user: null, name: 'Unassigned', team: '', source: 'unassigned' });
/**
 * A step only an admin can do now (admin-only work, or a head-only step with no
 * head who may do it). A label, not a holder: admin never holds soup (owner,
 * 2026-12-05). Nobody is reminded or alerted, admins included (owner, 2026-12-14); the
 * admin sees it on the board, the bell and the Approvals tab. Not an "Assign to…" source: no staff member could do it.
 */
export const ADMIN_TO_ACT_SOURCE = 'admin_to_act';
const adminToAct = (team) => ({ user: null, name: 'Admin to act', team, source: ADMIN_TO_ACT_SOURCE });

/**
 * Nobody (valid) named: the team's head → the team's active members → Unassigned.
 * Admin-only steps → "Admin to act". Head-only steps (HEAD_ONLY_STAGES) stop at
 * the head — never the members, who cannot act — then "Admin to act"; `notUser`
 * (e.g. the seller on their own quotation) is never that head.
 */
export function fallbackOwner(team, people, { stage = '', notUser = null } = {}) {
  if (team === ADMINS_TEAM) return adminToAct(team);
  const head = people.headsOf(team).find((h) => !notUser || idOf(h._id) !== idOf(notUser));
  if (head) return snapshot(head, 'team_head');
  if (HEAD_ONLY_STAGES.has(stage)) return adminToAct(team);
  if (people.membersOf?.(team)?.length) return { user: null, name: teamName(team), team, source: 'team' };
  return { ...UNASSIGNED };
}

/**
 * The owner of `step` now, as stored on the row. `assigned` = the row's admin
 * assignment ({ user }), used only when nobody valid is named on the item.
 */
export function resolveOwner(step, people, assigned = null) {
  const u = step.candidate?.user ? people.byId.get(idOf(step.candidate.user)) : null;
  const source = step.ownerSource || (step.itemKind === 'parcel' ? 'parcel' : 'mover');
  if (isActiveStaff(u) && (step.acceptTeams === '*' || step.acceptTeams.includes(u.staff.team))) {
    return snapshot(u, source);
  }
  const a = assigned?.user ? people.byId.get(idOf(assigned.user)) : null;
  if (isActiveStaff(a)) return snapshot(a, 'assigned');
  return fallbackOwner(step.team, people, { stage: step.stage, notUser: step.notUser });
}

/**
 * A stored owner snapshot as it stands now: an owner that is no person (the old
 * "Admins", Unassigned) or an admin (old rows) re-runs the fallback chain; a
 * person who has since left falls to the chain of THEIR team.
 */
export function effectiveOwner(owner, team, people, stage = '') {
  if (!owner) return fallbackOwner(team, people, { stage });
  if (owner.source === 'team') return owner;
  // "Admin to act" is re-checked: a head named since takes a head-only step back.
  if (owner.source === ADMIN_TO_ACT_SOURCE) return fallbackOwner(team, people, { stage });
  const u = owner.user ? people.byId.get(idOf(owner.user)) : null;
  if (isActiveStaff(u)) return owner;
  return fallbackOwner(u?.role === 'admin' ? team : (owner.team || team), people, { stage });
}

/** How alerts and the board name a holder — never "you", never "Admins". */
export function holderName(owner) {
  if (owner?.source === ADMIN_TO_ACT_SOURCE) return 'Admin to act';
  if (!owner || owner.source === 'admins' || owner.source === 'unassigned' || (!owner.user && owner.source !== 'team')) return 'Unassigned';
  if (owner.source === 'team') return owner.name || teamName(owner.team);
  return owner.name || 'Unassigned';
}

/** The people (active staff) an owner snapshot stands for. Never an admin; Unassigned → nobody. */
export function holdersOf(owner, people) {
  if (!owner) return [];
  if (owner.source === 'team') return people.membersOf?.(owner.team) || [];
  if (!owner.user) return [];
  const u = people.byId.get(idOf(owner.user));
  return isActiveStaff(u) ? [u] : [];
}

/**
 * The people (user docs) a level goes to, before the per-cycle de-duplication.
 * `owner` is the row's owner snapshot (ownerAtLate once late); `team` the step's team.
 */
export function recipientsFor(level, owner, team, people, stage = '') {
  return withoutAdmins(recipientsBeforeFilter(level, owner, team, people, stage));
}

/** Belt and braces: whatever the chain says, a late-step alert never reaches an admin. */
const withoutAdmins = (list) => list.filter((u) => u?.role !== 'admin');

function recipientsBeforeFilter(level, owner, team, people, stage) {
  const eff = effectiveOwner(owner, team, people, stage);
  if (level === 'remind' || level === 'due') return holdersOf(eff, people);
  // A step only an admin can act on — admin-only work (team 'admins': pay this,
  // a leave clash) or "Admin to act" (a head-only approval with no head) — reaches
  // NOBODY when it runs late (owner, 2026-12-14: "the Admin team doesn't want these
  // distractions"). The admin already sees it without a pop-up: the bell counts
  // payments waiting to be paid, the Approvals tab lists approvals, and the
  // hot-soup board shows every late step. No staff member may do it either, so
  // there is nobody else to tell.
  if (team === ADMINS_TEAM || eff.source === ADMIN_TO_ACT_SOURCE) return [];
  // Owner, 2026-12-05: otherwise admins are not told about late hot-soup /
  // follow-up steps. With no head it reaches nobody and waits on the admin's board.
  if (level === 'head') {
    return people.headsOf(eff.team || owner?.team || team).filter((h) => idOf(h._id) !== idOf(owner?.user) && idOf(h._id) !== idOf(eff.user));
  }
  return [];
}

/** Is `actor` the step's owner, a head of its team / the owner's team, or an admin? */
export function canActOn(actor, row) {
  if (!actor) return false;
  if (actor.role === 'admin') return true;
  if (!isActiveStaff(actor)) return false;
  const owner = row.ownerAtLate || row.owner;
  if (owner?.user && idOf(owner.user) === idOf(actor._id)) return true;
  if (owner?.source === 'team' && owner.team && owner.team === actor.staff.team) return true;
  return actor.staff.isHead === true && [row.team, owner?.team].includes(actor.staff.team);
}

/** May `actor` excuse this delay? Heads of the team / owner's team, or an admin — never your own. */
export function canExcuse(actor, row) {
  if (!actor) return false;
  const owner = row.ownerAtLate || row.owner;
  if (owner?.user && idOf(owner.user) === idOf(actor._id)) return false;
  if (actor.role === 'admin') return true;
  return isActiveStaff(actor) && actor.staff.isHead === true && [row.team, owner?.team].includes(actor.staff.team);
}
