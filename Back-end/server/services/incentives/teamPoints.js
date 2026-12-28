/**
 * The GTM team's points for one month, for every GTM member to see (owner,
 * 2026-12-21). Read-only.
 *
 * Each person is built field by field on purpose: a teammate sees a name, a role
 * the points, the level reached, and (owner, 2026-12-28) how many sales and their total
 * value; never the incentive in rupees, an order or its customer, returns, ratings or an
 * account id. Those stay with the person, the GTM head, Accounts
 * and the admin (access.js).
 */
import { activeTeamRoster } from '../../repositories/incentiveRepository.js';
import { STAFF_TEAMS, staffRoleLabel } from '../../config/staff.js';
import { monthView } from './monthService.js';
import { monthRange } from './months.js';
import gtmSalesRepository from '../../repositories/gtmSalesRepository.js';

const rupees = (n) => Math.round((Number(n) || 0) * 100) / 100;

export async function teamPoints(month, viewer) {
  const roster = await activeTeamRoster(STAFF_TEAMS.SALES);
  const keyOf = (member) => `u:${member._id}`;
  const { start, end } = monthRange(month);
  const [view, sold] = await Promise.all([
    monthView(month, { earnerFilter: { $in: roster.map(keyOf) } }),
    gtmSalesRepository.soldBetween(start, end),
  ]);
  const byKey = new Map(view.statements.map((s) => [s.earnerKey, s]));
  const soldBy = new Map(sold.map((r) => [String(r._id), r]));
  const people = roster
    .map((member) => ({
      name: member.name || '',
      role: staffRoleLabel(member),
      points: byKey.get(keyOf(member))?.finalPoints || 0,
      level: byKey.get(keyOf(member))?.slab || null,
      sales: soldBy.get(String(member._id))?.orders || 0,
      salesValue: rupees(soldBy.get(String(member._id))?.value),
      isMe: String(member._id) === String(viewer._id),
    }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  const total = (field) => people.reduce((sum, p) => sum + p[field], 0);
  return {
    month, status: view.status, people,
    totalPoints: total('points'), totalSales: total('sales'), totalSalesValue: rupees(total('salesValue')),
  };
}
