/** The people whose calendars this is: GTM, now and in the past. */
import userRepository from '../../repositories/userRepository.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';
import { idOf } from './access.js';

/** Active GTM members who have not left: who an event can be given to. */
export async function salesTeam() {
  const rows = await userRepository.findActiveStaff(STAFF_TEAMS.SALES);
  return rows.filter((u) => gtmRoleOf(u) !== null).map((u) => ({ id: idOf(u._id), name: u.name || 'Someone' }));
}

/** Ids of everyone in GTM, leavers included, so the head still sees what they left behind. */
export async function salesTeamEver() {
  return new Set((await userRepository.findTeamEverIds(STAFF_TEAMS.SALES)).map(String));
}

/** Who hears about an event: its people, or the whole team. Never someone who has left. */
export async function audienceOf(e) {
  if (e.wholeTeam) return (await salesTeam()).map((p) => p.id);
  const ids = (e.assignees || []).map((p) => idOf(p.user));
  return (await userRepository.findChatUsersByIds(ids)).map((u) => idOf(u._id));
}
