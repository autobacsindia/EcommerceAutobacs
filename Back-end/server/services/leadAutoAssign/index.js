/**
 * Automatic lead hand-out: the minute sweep the cron runs (services/cronService.js).
 *   1. leads whose time ran out move to the next person (reassignService.js)
 *   2. new leads go to the next person in turn (assignService.js)
 * Who is available is read once per sweep and shared by both steps.
 */
import * as Sentry from '@sentry/node';
import { isOfficeTime } from '../../utils/officeHours.js';
import { runAutoAssign, autoAssignOn } from './assignService.js';
import { runReassign } from './reassignService.js';
import { currentPool } from './rotation.js';

export { autoAssignOn };

/** One minute's work. Never throws. */
export async function runLeadAutoAssignSweep(now = new Date()) {
  const out = { assigned: [], moved: [], missed: [], skipped: null };
  if (!autoAssignOn()) return { ...out, skipped: 'off' };
  if (!isOfficeTime(now)) return { ...out, skipped: 'closed' };
  let ctx;
  try {
    ctx = await currentPool(now);
  } catch (err) {
    console.error('[LeadAutoAssign] could not read the GTM team:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'team' } });
    return { ...out, skipped: 'error' };
  }
  const { moved, missed } = await runReassign(now, ctx);
  const { assigned, skipped } = await runAutoAssign(now, ctx);
  return { assigned, moved, missed, skipped };
}
