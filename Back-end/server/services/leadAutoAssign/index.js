/**
 * Automatic lead hand-out: the minute sweep the cron runs (services/cronService.js).
 *   1. leads whose time ran out move to the next person (reassignService.js)
 *   2. new leads go to the next person in turn (assignService.js)
 *   3. one alert per person for what 1–2 gave them; the GTM head for a lead missed
 *      twice; owners of WhatsApp customers waiting and of missed calls (alerts.js)
 * Who is available is read once per sweep and shared by the steps. Office hours only:
 * what arrives at night is handed out and told at 10 am, bundled.
 */
import * as Sentry from '@sentry/node';
import { isOfficeTime } from '../../utils/officeHours.js';
import { runAutoAssign, autoAssignOn } from './assignService.js';
import { runReassign } from './reassignService.js';
import { currentPool } from './rotation.js';
import { claimWaiting } from './waitingAlerts.js';
import { sendLeadAlerts, sendWaitingAlerts } from './alerts.js';

export { autoAssignOn };

/** One minute's work. Never throws. `deps` replaces the alert senders (tests). */
export async function runLeadAutoAssignSweep(now = new Date(), deps = {}) {
  const out = { assigned: [], moved: [], missed: [], waiting: { chats: [], calls: [] }, skipped: null };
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
  await sendLeadAlerts({ assigned, moved, missed }, now, deps);
  const waiting = await claimWaiting(now);
  await sendWaitingAlerts(waiting, now, deps);
  return { assigned, moved, missed, waiting, skipped };
}
