/**
 * Who is next in turn for a new lead (or a new WhatsApp chat).
 *
 *   in the rotation    active GTM members; the GTM head only when no member is available
 *   skipped            anyone on approved leave today, unless they clocked in anyway
 *   clocked in         when at least one member has clocked in today, only those who
 *                      have (the last punch is 'in'). When nobody has — the team does
 *                      not punch, or it is early — everyone not on leave stays in, so
 *                      the attendance app being unused never sends every lead to the head.
 *
 * HR is read, never written. Any HR read that fails counts as "no HR data": the
 * rotation then behaves as it did before HR (everyone in), and says so in the log.
 */
import * as Sentry from '@sentry/node';
import counterRepository from '../../repositories/counterRepository.js';
import userRepository from '../../repositories/userRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import teamOverviewRepository from '../../repositories/hr/teamOverviewRepository.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';
import { formatIsoDateIST } from '../../utils/datetime.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** Active GTM logins, in a stable order (by id), so the turn order does not shuffle. */
export async function salesTeam() {
  const people = (await userRepository.findActiveStaff(STAFF_TEAMS.SALES)).filter((u) => gtmRoleOf(u) !== null);
  return people.sort((a, b) => idOf(a).localeCompare(idOf(b)));
}

/**
 * Today's HR picture for these logins: { onLeave: Set<userId>, clockedIn: Set<userId> }.
 * Never throws: an HR outage must not stop leads from being handed out.
 */
export async function attendanceToday(people, now = new Date()) {
  const empty = { onLeave: new Set(), clockedIn: new Set() };
  if (!people.length) return empty;
  try {
    const profiles = await employeeRepository.findByUsers(people.map((u) => u._id));
    if (!profiles.length) return empty;
    const userOf = new Map(profiles.map((p) => [idOf(p._id), idOf(p.user)]));
    const ids = profiles.map((p) => p._id);
    const today = formatIsoDateIST(now);
    const [leave, punches] = await Promise.all([
      teamOverviewRepository.approvedLeave(ids, today, today, 200),
      teamOverviewRepository.punchState(ids, [today]),
    ]);
    return {
      onLeave: new Set(leave.map((l) => userOf.get(idOf(l.employee))).filter(Boolean)),
      clockedIn: new Set(punches.filter((p) => p.last === 'in').map((p) => userOf.get(idOf(p._id?.employee))).filter(Boolean)),
    };
  } catch (err) {
    console.warn('[LeadAutoAssign] HR attendance unavailable, rotating over everyone:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'attendance' } });
    return empty;
  }
}

/**
 * Pure: who may get new work right now, in turn order. Members first; heads only
 * when no member is available. On leave = out, unless clocked in (they are working).
 */
export function availablePool(team, { onLeave, clockedIn }) {
  const working = (u) => !onLeave.has(idOf(u)) || clockedIn.has(idOf(u));
  const pick = (group) => {
    const here = group.filter(working);
    const punched = here.filter((u) => clockedIn.has(idOf(u)));
    return punched.length ? punched : here;
  };
  const members = pick(team.filter((u) => !u.staff?.isHead));
  return members.length ? members : pick(team.filter((u) => u.staff?.isHead));
}

/**
 * Pure: the `seq`-th person in turn; when that person is in `exclude` (ids), the next
 * one after them who is not. Null when nobody is left.
 */
export function pickInTurn(pool, seq, exclude = []) {
  const skip = new Set(exclude.map(idOf));
  const start = (Math.max(1, seq) - 1) % (pool.length || 1);
  for (let i = 0; i < pool.length; i += 1) {
    const u = pool[(start + i) % pool.length];
    if (!skip.has(idOf(u))) return u;
  }
  return null;
}

/**
 * Next person for one piece of work, on the named counter. Each call takes one turn
 * (an atomic counter), so two leads handed out at the same moment go to two people.
 * `pool` may be passed in by a sweep that hands out many leads at once.
 */
export async function nextInTurn(counter, { exclude = [], pool = null, now = new Date() } = {}) {
  let people = pool;
  if (!people) {
    const team = await salesTeam();
    people = availablePool(team, await attendanceToday(team, now));
  }
  if (!people.filter((u) => !exclude.map(idOf).includes(idOf(u))).length) return null;
  const seq = await counterRepository.next(counter);
  return pickInTurn(people, seq, exclude);
}

/** The available pool, read once (a sweep hands out several leads against one read). */
export async function currentPool(now = new Date()) {
  const team = await salesTeam();
  return { team, pool: availablePool(team, await attendanceToday(team, now)) };
}
