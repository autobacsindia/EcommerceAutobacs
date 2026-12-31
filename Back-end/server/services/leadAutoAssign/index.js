/**
 * Automatic lead hand-out: the minute sweep the cron runs (services/cronService.js).
 *   1. leads whose time ran out move to the next person (reassignService.js)
 *   2. new leads go to the next person in turn (assignService.js)
 *   3. one alert per person for what 1–2 gave them; the GTM head for a lead missed
 *      twice; owners of WhatsApp customers waiting (alerts.js)
 *   3b. missed calls → whoever should call back, else the GTM head. In office hours, whether
 *      or not the hand-out is on: turning lead hand-out off must not silence missed calls
 *   4. new leads nobody has → the team or the on-call person; the one reminder for a
 *      lead not opened in 15 office minutes (leadAlerts.js) — every minute, day and night
 * Who is available is read once per sweep and shared by the steps. Office hours only:
 * what arrives at night is handed out and told at opening time, bundled.
 */
import * as Sentry from '@sentry/node';
import { isOfficeTime } from '../../utils/officeHours.js';
import { runAutoAssign, autoAssignOn } from './assignService.js';
import { runReassign } from './reassignService.js';
import { currentPool } from './rotation.js';
import { claimLateCallbacks, claimMissedCalls, claimWaitingChats } from './waitingAlerts.js';
import { sendLeadAlerts, sendWaitingAlerts } from './alerts.js';
import { alertUnassignedLeads, sendLeadReminders } from './leadAlerts.js';
import { retryCallOwnership } from '../calls/callOwnership.js';
import { sendCallBackTexts } from '../calls/callBackText.js';
import { syncExotelAgents } from '../calls/exotelAgents.js';
import { alertWaitingDms } from '../instagram/dmWaitingAlerts.js';

export { autoAssignOn };

/**
 * One minute's work. Never throws. `deps` replaces the alert senders (tests).
 * New-lead alerts (leadAlerts.js) run every minute, day and night, whether or not the
 * hand-out is on: a lead nobody has goes to the team or the on-call person, and due
 * reminders go out after any move, so a lead just moved away is not reminded about.
 */
export async function runLeadAutoAssignSweep(now = new Date(), deps = {}) {
  const out = { assigned: [], moved: [], missed: [], waiting: { chats: [], calls: [] }, skipped: null };
  const result = await handOut(now, deps, out);
  await retryCallOwnership(now, deps); // off unless CALL_OWNERSHIP=on
  await sendCallBackTexts(now, deps); // off unless CALL_BUSY_TEXT=on
  await syncExotelAgents(now); // off unless EXOTEL_AVAILABILITY=on
  result.waiting = { ...result.waiting, calls: await alertMissedCalls(now, deps) };
  // A lead the hand-out could not give (off, closed, nobody available) is told to the team now.
  await alertUnassignedLeads(now, { handOutRunning: result.skipped === null }, deps);
  await sendLeadReminders(now, deps);
  await alertWaitingDms(now, deps); // Instagram customers waiting: own rules, whether or not the hand-out is on
  return result;
}

/** Tell people about missed calls, each call once. A call that comes in at night is told at opening. */
async function alertMissedCalls(now, deps) {
  if (!isOfficeTime(now)) return [];
  const calls = await claimMissedCalls(now);
  const late = await claimLateCallbacks(now);
  if (calls.length || late.length) await sendWaitingAlerts({ calls, late }, now, deps);
  return calls;
}

async function handOut(now, deps, out) {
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
  const chats = await claimWaitingChats(now);
  await sendWaitingAlerts({ chats }, now, deps);
  return { assigned, moved, missed, waiting: { chats, calls: [] }, skipped };
}
