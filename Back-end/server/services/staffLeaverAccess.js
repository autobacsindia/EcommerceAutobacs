/**
 * Staff access ends by itself the day after someone's last day (owner decision, 31 Dec 2026).
 *
 * Recording a resignation, or an exit on the HR file, used to leave the login on until
 * somebody remembered to press Delete. Now everyone findLeftStaff names loses it just
 * after midnight, exactly as that button does it: signed out everywhere, record kept.
 *
 * Never touched: admins, people still working their last day, a cancelled resignation,
 * and anyone given access again since. Starts with last days on or after ACCESS_FROM,
 * or resignations recorded since then; earlier leavers are marked "Left" in the team list for an admin to remove.
 * Their tasks move at the next working-hours check (staffLeaverTasks.js), so nobody is
 * alerted at night. Safe to run twice; one failure never stops the rest.
 */
import * as Sentry from '@sentry/node';
import userRepository from '../repositories/userRepository.js';
import { removeLeaverAccess } from './staffService.js';

export const ACCESS_FROM = '2026-12-31';

/** @returns {Promise<{ removed: number, failed: number }>} */
export async function endLeaversAccess({ from = ACCESS_FROM, today } = {}) {
  const out = { removed: 0, failed: 0 };
  const start = new Date(`${from}T00:00:00+05:30`);
  for (const d of await userRepository.findLeftStaff(today)) {
    if (d.lastDay < from && !(d.recordedAt >= start)) continue;
    try {
      if (await removeLeaverAccess(d.user, d.lastDay)) out.removed += 1;
    } catch (err) {
      out.failed += 1;
      console.error(`[LeaverAccess] ${d.user} failed:`, err.message);
      Sentry.captureException(err);
    }
  }
  return out;
}
