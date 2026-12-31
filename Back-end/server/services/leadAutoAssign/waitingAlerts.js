/**
 * Customers waiting for a person: a WhatsApp chat handed to the team (`needsHuman`)
 * where the customer wrote since the last alert, and a missed call still to call
 * back. Each is claimed once (compare-and-set on the chat / call) before it is
 * counted, so overlapping sweeps or replicas tell each person once.
 *
 * Office hours only, like the rest of the sweep: what came in at night is told at
 * opening time, bundled. A chat whose customer keeps writing is told at most every 30 min.
 */
import * as Sentry from '@sentry/node';
import conversations from '../../repositories/whatsappConversationRepository.js';
import phoneCalls from '../../repositories/phoneCallRepository.js';
import { LEAD_AUTO_ASSIGN } from '../../config/leadConstants.js';

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

const lookback = (now) => new Date(now.getTime() - LEAD_AUTO_ASSIGN.lookbackHours * HOUR_MS);

/** The waiting chats this sweep claimed (and so must tell). Never throws. */
export async function claimWaitingChats(now) {
  const since = lookback(now);
  const throttleMs = LEAD_AUTO_ASSIGN.waitingAlertEveryMin * MIN_MS;
  const out = [];
  try {
    for (const c of await conversations.findWaitingToAlert(since, now, throttleMs, LEAD_AUTO_ASSIGN.batch)) {
      if (await conversations.claimWaitingAlert(c._id, now, throttleMs)) out.push(c);
    }
  } catch (err) {
    console.error('[LeadAutoAssign] waiting chats not checked:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'waiting-chats' } });
  }
  return out;
}

/** Call backs past their time that this sweep claimed (and so must tell the head). Never throws. */
export async function claimLateCallbacks(now) {
  const out = [];
  try {
    for (const c of await phoneCalls.findCallbacksToEscalate(lookback(now), now, LEAD_AUTO_ASSIGN.batch)) {
      if (await phoneCalls.claimEscalation(c._id, now)) out.push(c);
    }
  } catch (err) {
    console.error('[LeadAutoAssign] late call backs not checked:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'late-callbacks' } });
  }
  return out;
}

/** The missed calls this sweep claimed (and so must tell). Never throws. */
export async function claimMissedCalls(now) {
  const out = [];
  try {
    for (const c of await phoneCalls.findMissedToAlert(lookback(now), LEAD_AUTO_ASSIGN.batch, now)) {
      if (await phoneCalls.claimMissedAlert(c._id, now)) out.push(c);
    }
  } catch (err) {
    console.error('[LeadAutoAssign] missed calls not checked:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'missed-calls' } });
  }
  return out;
}
