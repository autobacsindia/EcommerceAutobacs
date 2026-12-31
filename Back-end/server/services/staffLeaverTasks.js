/**
 * Nobody's open task stays in the name of someone who has left.
 *
 * Every working hour: each person whose last day has passed (recorded as a
 * resignation, or on their HR file) or whose staff access was removed is taken off
 * their open tasks (staffTaskService.nextHolders decides who has them next):
 *   others still on it   they keep it
 *   else                 the replacement named on the resignation, the head of its
 *                        team, or the team's only member
 *   else                 it stays with the team; any member may finish it or take
 *                        it over (services/taskCover.js)
 * Finished tasks are never touched: they stay as history under the person's name.
 * Sales leads and quotations are not moved here (GTM pick their own leads; the
 * handover screen moves them when a manager presses the button).
 *
 * Starts with people who left on or after RELEASE_FROM. Tasks of anyone who left
 * before are moved once, by hand, with scripts/release-leaver-tasks.js.
 *
 * Safe to run twice: a moved task no longer names them, and each move is one write
 * against the rev it was read at. One failure never stops the rest.
 */
import * as Sentry from '@sentry/node';
import userRepository from '../repositories/userRepository.js';
import departureRepository from '../repositories/staffDepartureRepository.js';
import handoverRepository from '../repositories/staffHandoverRepository.js';
import { releaseFromLeavers } from './staffTaskService.js';

export const RELEASE_FROM = '2026-12-31';
const MAX_TASKS = 500;
const idOf = (v) => String(v?._id ?? v);

/** Everyone who left on or after `from`: `Map(userId → successor | null)`. */
async function leaversSince(from) {
  const [left, removed] = await Promise.all([
    userRepository.findLeftStaff(),
    userRepository.findAccessRemovedSince(new Date(`${from}T00:00:00+05:30`)),
  ]);
  const out = new Map(removed.map((u) => [idOf(u), null]));
  // Losing access closes the resignation, so the replacement on it is read from closed ones too.
  if (removed.length) for (const d of await departureRepository.successorsOf(removed.map((u) => u._id))) out.set(idOf(d.user), d.successor);
  for (const d of left) if (d.lastDay >= from || out.has(idOf(d.user))) out.set(idOf(d.user), d.successor || null);
  return out;
}

/**
 * @param {{ from?: string, apply?: boolean }} opts  apply: false → says what would move, writes nothing
 * @returns {Promise<{ people: number, moved: object[], withTeam: string[], failed: number }>}
 */
export async function releaseLeaverTasks({ from = RELEASE_FROM, apply = true } = {}) {
  const leavers = await leaversSince(from);
  const out = { people: leavers.size, moved: [], withTeam: [], failed: 0 };
  if (!leavers.size) return out;
  const rows = await handoverRepository.openTaskIds([...leavers.keys()], MAX_TASKS);
  for (const t of rows) {
    const successor = t.assignees.map((p) => leavers.get(idOf(p.user))).find(Boolean) || null;
    try {
      const moved = await releaseFromLeavers(t._id, { successor, apply });
      if (moved) out.moved.push(moved); else out.withTeam.push(idOf(t));
    } catch (err) {
      out.failed += 1;
      console.error(`[LeaverTasks] task ${idOf(t)} failed:`, err.message);
      Sentry.captureException(err);
    }
  }
  return out;
}
