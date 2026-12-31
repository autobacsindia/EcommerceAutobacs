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

/** → { chats, calls }: the ones this sweep claimed (and so must tell). Never throws. */
export async function claimWaiting(now) {
  const since = new Date(now.getTime() - LEAD_AUTO_ASSIGN.lookbackHours * HOUR_MS);
  const throttleMs = LEAD_AUTO_ASSIGN.waitingAlertEveryMin * MIN_MS;
  const out = { chats: [], calls: [] };
  try {
    for (const c of await conversations.findWaitingToAlert(since, now, throttleMs, LEAD_AUTO_ASSIGN.batch)) {
      if (await conversations.claimWaitingAlert(c._id, now, throttleMs)) out.chats.push(c);
    }
  } catch (err) {
    console.error('[LeadAutoAssign] waiting chats not checked:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'waiting-chats' } });
  }
  try {
    for (const c of await phoneCalls.findMissedToAlert(since, LEAD_AUTO_ASSIGN.batch)) {
      if (await phoneCalls.claimMissedAlert(c._id, now)) out.calls.push(c);
    }
  } catch (err) {
    console.error('[LeadAutoAssign] missed calls not checked:', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'missed-calls' } });
  }
  return out;
}
