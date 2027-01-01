/** Who an event is for: reading the form's choice, and the list to pick from. */
import mongoose from 'mongoose';
import userRepository from '../../repositories/userRepository.js';
import { AUDIENCES, INVITE_KINDS, INVITE_MAX, PEOPLE_MAX, PERSONAL } from '../../config/companyCalendar.js';
import { STAFF_TEAM_LABELS, STAFF_TEAM_VALUES } from '../../config/staff.js';
import { isAdminUser, isHrUser } from '../../middleware/hrAuth.js';
import { fail, idOf, isHeadUser, kindsFor, mayReachEveryone, same, teamOf } from './access.js';

/**
 * The audience, checked. Whole teams: a head, for their own. Picked by name: any colleague for a
 * meeting or an event, else a head's own team. People already on the event stay without a check
 * (they may have left or moved since); anyone new must be active staff. `teamOnly`: what is
 * shared is a calendar, which a head shares with their own team.
 */
export async function readAudience(actor, kind, raw, current = null, { teamOnly = false } = {}) {
  // Theirs alone, whatever the form says.
  if (kind === PERSONAL) return { mode: 'people', teams: [], people: [{ user: actor._id, name: actor.name || 'Someone' }] };
  if (!raw || typeof raw !== 'object' || !AUDIENCES.includes(raw.mode)) throw fail('Pick who it is for.');
  const everyone = mayReachEveryone(actor, kind);
  const own = teamOf(actor);
  const byRole = everyone || kindsFor(actor).includes(kind);
  const ownOnly = () => fail(byRole ? 'You can add events for your own team only.' : 'Pick the colleagues by name. A team head, HR or an admin can invite a whole team.', 403);
  if (raw.mode === 'all') {
    if (!everyone) throw ownOnly();
    return { mode: 'all', teams: [], people: [] };
  }
  if (raw.mode === 'teams') {
    const teams = Array.isArray(raw.teams) ? [...new Set(raw.teams)] : [];
    if (!teams.length || !teams.every((t) => STAFF_TEAM_VALUES.includes(t))) throw fail('Pick at least one team.');
    if (!byRole || (!everyone && teams.some((t) => t !== own))) throw ownOnly();
    return { mode: 'teams', teams, people: [] };
  }
  const ids = Array.isArray(raw.people) ? [...new Set(raw.people.map(String))] : [];
  if (!ids.length || !ids.every((x) => mongoose.isValidObjectId(x))) throw fail('Pick at least one person.');
  if (ids.length > PEOPLE_MAX) throw fail(`Pick at most ${PEOPLE_MAX} people, or choose a team.`);
  if (!byRole && ids.length > INVITE_MAX) throw fail(`Pick at most ${INVITE_MAX} colleagues. A team head, HR or an admin can invite more.`);
  const anyone = everyone || (!teamOnly && INVITE_KINDS.includes(kind));
  const kept = new Map((current?.audience.people || []).map((p) => [idOf(p.user), p]));
  const added = new Map((await userRepository.findChatUsersByIds(ids.filter((id) => !kept.has(id)))).map((u) => [idOf(u._id), u]));
  return {
    mode: 'people',
    teams: [],
    people: ids.map((id) => {
      if (kept.has(id)) return kept.get(id);
      const u = added.get(id);
      if (!u) throw fail('Someone you picked is no longer on the staff list.');
      if (!anyone && !same(id, actor._id) && teamOf(u) !== own) throw ownOnly();
      return { user: u._id, name: u.name || 'Someone' };
    }),
  };
}

/** GET /people: who the caller may invite. Names and teams only. */
export async function pickList(actor) {
  const teams = isAdminUser(actor) || isHrUser(actor) ? STAFF_TEAM_VALUES : isHeadUser(actor) ? [teamOf(actor)] : [];
  const users = await userRepository.findChatUsers();
  return {
    teams: teams.map((key) => ({ key, label: STAFF_TEAM_LABELS[key] })),
    people: users.map((u) => ({ id: idOf(u._id), name: u.name || 'Someone', team: u.role === 'admin' ? '' : u.staff?.team || '' })),
  };
}
