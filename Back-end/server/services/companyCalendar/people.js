/** Who an event is for: reading the form's choice, and the list to pick from. */
import mongoose from 'mongoose';
import userRepository from '../../repositories/userRepository.js';
import { AUDIENCES, PEOPLE_MAX, PERSONAL } from '../../config/companyCalendar.js';
import { STAFF_TEAM_LABELS, STAFF_TEAM_VALUES } from '../../config/staff.js';
import { isAdminUser, isHrUser } from '../../middleware/hrAuth.js';
import { fail, idOf, kindsFor, mayReachEveryone, same, teamOf } from './access.js';

/**
 * The audience, checked. A head reaches their own team only. People already on the event
 * stay without a check (they may have left or moved since); anyone new must be active staff.
 */
export async function readAudience(actor, kind, raw, current = null) {
  // Theirs alone, whatever the form says.
  if (kind === PERSONAL) return { mode: 'people', teams: [], people: [{ user: actor._id, name: actor.name || 'Someone' }] };
  if (!raw || typeof raw !== 'object' || !AUDIENCES.includes(raw.mode)) throw fail('Pick who it is for.');
  const everyone = mayReachEveryone(actor, kind);
  const own = teamOf(actor);
  const ownOnly = () => fail('You can add events for your own team only.', 403);
  if (raw.mode === 'all') {
    if (!everyone) throw ownOnly();
    return { mode: 'all', teams: [], people: [] };
  }
  if (raw.mode === 'teams') {
    const teams = Array.isArray(raw.teams) ? [...new Set(raw.teams)] : [];
    if (!teams.length || !teams.every((t) => STAFF_TEAM_VALUES.includes(t))) throw fail('Pick at least one team.');
    if (!everyone && teams.some((t) => t !== own)) throw ownOnly();
    return { mode: 'teams', teams, people: [] };
  }
  const ids = Array.isArray(raw.people) ? [...new Set(raw.people.map(String))] : [];
  if (!ids.length || !ids.every((x) => mongoose.isValidObjectId(x))) throw fail('Pick at least one person.');
  if (ids.length > PEOPLE_MAX) throw fail(`Pick at most ${PEOPLE_MAX} people, or choose a team.`);
  const kept = new Map((current?.audience.people || []).map((p) => [idOf(p.user), p]));
  const added = new Map((await userRepository.findChatUsersByIds(ids.filter((id) => !kept.has(id)))).map((u) => [idOf(u._id), u]));
  return {
    mode: 'people',
    teams: [],
    people: ids.map((id) => {
      if (kept.has(id)) return kept.get(id);
      const u = added.get(id);
      if (!u) throw fail('Someone you picked is no longer on the staff list.');
      if (!everyone && !same(id, actor._id) && teamOf(u) !== own) throw ownOnly();
      return { user: u._id, name: u.name || 'Someone' };
    }),
  };
}

/** GET /people: who the caller may invite. Names and teams only. */
export async function pickList(actor) {
  if (!kindsFor(actor).length) return { teams: [], people: [] };
  const everyone = isAdminUser(actor) || isHrUser(actor);
  const users = everyone ? await userRepository.findChatUsers() : await userRepository.findActiveStaff(teamOf(actor));
  const teams = everyone ? STAFF_TEAM_VALUES : [teamOf(actor)];
  return {
    teams: teams.map((key) => ({ key, label: STAFF_TEAM_LABELS[key] })),
    people: users.map((u) => ({ id: idOf(u._id), name: u.name || 'Someone', team: u.role === 'admin' ? '' : u.staff?.team || '' })),
  };
}
