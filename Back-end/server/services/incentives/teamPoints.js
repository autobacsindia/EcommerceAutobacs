/**
 * The GTM team's points for one month, for every GTM member to see (owner,
 * 2026-12-21). Read-only.
 *
 * Each person is built field by field on purpose: a teammate sees a name, a role
 * and the points, never the incentive in rupees, the orders behind it, returns,
 * ratings or an account id. Those stay with the person, the GTM head, Accounts
 * and the admin (access.js).
 */
import { activeTeamRoster } from '../../repositories/incentiveRepository.js';
import { STAFF_TEAMS, staffRoleLabel } from '../../config/staff.js';
import { monthView } from './monthService.js';

export async function teamPoints(month, viewer) {
  const roster = await activeTeamRoster(STAFF_TEAMS.SALES);
  const keyOf = (member) => `u:${member._id}`;
  const view = await monthView(month, { earnerFilter: { $in: roster.map(keyOf) } });
  const pointsByKey = new Map(view.statements.map((s) => [s.earnerKey, s.finalPoints]));
  const people = roster
    .map((member) => ({
      name: member.name || '',
      role: staffRoleLabel(member),
      points: pointsByKey.get(keyOf(member)) || 0,
      isMe: String(member._id) === String(viewer._id),
    }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  return { month, status: view.status, people, totalPoints: people.reduce((sum, p) => sum + p.points, 0) };
}
