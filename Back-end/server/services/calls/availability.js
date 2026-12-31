/**
 * Who in Sales can take a customer's call right now: available, busy or offline.
 *
 *   automatic   offline outside office hours, and on approved leave (unless they
 *               clocked in anyway: they are working)
 *   their own   a salesperson sets Busy or Offline for themselves; it ends by itself
 *               (Busy after 15, 30 or 60 minutes, Offline at closing time)
 *   the head    the GTM head and the admin may set anyone's
 *
 * A call in progress is not shown: Exotel reports a call only when it ends, and it
 * already skips a phone that is on one of its calls. We never say "on a call" from a guess.
 *
 * Exotel rings phones by its own switch, so a change here also reaches it, but only when
 * EXOTEL_AVAILABILITY=on (services/calls/exotelAgents.js).
 */
import AppError from '../../utils/AppError.js';
import repo from '../../repositories/salesAvailabilityRepository.js';
import { AVAILABILITY } from '../../models/SalesAvailability.js';
import { gtmRoleOf } from '../../config/staff.js';
import { canSeeChats } from '../rexa/chatPanelService.js';
import { attendanceToday, salesTeam } from '../leadAutoAssign/rotation.js';
import { isOfficeTime } from '../../utils/officeHours.js';
import { officeHoursAt } from '../../config/officeHours.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
export const BUSY_MINUTES = Object.freeze([15, 30, 60]);
const DAY_MS = 24 * 3600_000;
const IST_MS = 5.5 * 3600_000;

const seesAll = (user) => user?.role === 'admin' || gtmRoleOf(user) === 'head';

/** Closing time today, or a day from now when that has passed. */
function closingTime(now) {
  const midnight = now.getTime() - ((now.getTime() + IST_MS) % DAY_MS);
  const close = midnight + officeHoursAt(midnight).endMinute * 60_000;
  return new Date(close > now.getTime() ? close : now.getTime() + DAY_MS);
}

/** Pure: one person's state. `why` is what the screen says under it. */
export function stateOf(row, { onLeave = false, clockedIn = false, open = true }, now) {
  if (onLeave && !clockedIn) return { status: AVAILABILITY.OFFLINE, why: 'leave', until: null };
  if (!open) return { status: AVAILABILITY.OFFLINE, why: 'closed', until: null };
  const set = row && row.status !== AVAILABILITY.AVAILABLE && row.until && new Date(row.until).getTime() > now.getTime();
  if (set) return { status: row.status, why: 'set', until: row.until };
  return { status: AVAILABILITY.AVAILABLE, why: '', until: null };
}

/** Everyone in Sales with their state. The HR read never throws (rotation.js). */
export async function teamAvailability(now = new Date()) {
  const team = await salesTeam();
  const [rows, hr] = await Promise.all([repo.findFor(team.map((u) => u._id)), attendanceToday(team, now)]);
  const byId = new Map(rows.map((r) => [idOf(r), r]));
  const open = isOfficeTime(now);
  return team.map((u) => ({
    user: u,
    row: byId.get(idOf(u)) || null,
    ...stateOf(byId.get(idOf(u)), { onLeave: hr.onLeave.has(idOf(u)), clockedIn: hr.clockedIn.has(idOf(u)), open }, now),
  }));
}

const shown = (p, me) => ({
  userId: idOf(p.user), name: p.user.name || '', head: !!p.user.staff?.isHead, me: idOf(p.user) === idOf(me),
  status: p.status, why: p.why, until: p.until,
  setByName: p.why === 'set' && idOf(p.row?.setBy) !== idOf(p.user) ? p.row?.setByName || '' : '',
});

/** The team's board. Colleagues see each other's state: it is who can pick up right now. */
export async function availabilityBoard(user, { now = new Date() } = {}) {
  if (!canSeeChats(user)) throw fail('Calls are for the GTM team and the admin', 403);
  const people = (await teamAvailability(now)).map((p) => shown(p, user));
  return { people, mine: people.find((p) => p.me) || null, canSetOthers: seesAll(user) };
}

/**
 * Set somebody's state. A salesperson: only their own. The head and the admin: anyone's.
 * @returns {Promise<{ person: object, before: string }>}
 */
export async function setAvailability(user, { userId, status, minutes } = {}, { now = new Date() } = {}) {
  if (!canSeeChats(user)) throw fail('Calls are for the GTM team and the admin', 403);
  const target = userId ? String(userId) : idOf(user);
  if (target !== idOf(user) && !seesAll(user)) throw fail('Only the GTM head or the admin can change someone else', 403);
  if (!Object.values(AVAILABILITY).includes(status)) throw fail('Choose available, busy or offline', 400);
  let until = null;
  if (status === AVAILABILITY.BUSY) {
    const m = minutes === undefined ? BUSY_MINUTES[1] : Number(minutes);
    if (!BUSY_MINUTES.includes(m)) throw fail(`Busy can be set for ${BUSY_MINUTES.join(', ')} minutes`, 400);
    until = new Date(now.getTime() + m * 60_000);
  } else if (status === AVAILABILITY.OFFLINE) until = closingTime(now);

  const before = (await teamAvailability(now)).find((p) => idOf(p.user) === target);
  if (!before) throw fail('That person is not in the sales team', 404);
  await repo.set(target, { status, until, setBy: user._id, setByName: String(user.name || '').slice(0, 100), setAt: now });
  const after = (await teamAvailability(now)).find((p) => idOf(p.user) === target);
  return { person: shown(after || before, user), before: before.status };
}

export default { teamAvailability, availabilityBoard, setAvailability, stateOf, BUSY_MINUTES };
