/**
 * Whoever answers a customer's call follows that customer up (owner, 2026-12-31).
 *
 *   nobody has the customer   the answerer takes them: their open lead, or a new
 *                             `phone_call` lead when they have none
 *   somebody has them         nothing moves. The call is still credited to whoever
 *                             answered, and the owner is told their customer called.
 *                             Only the GTM head and the admin move customers.
 *   a closed lead             stays closed: a call ("where is my parcel?") is not a
 *                             new sale. Whoever wants to reopen it can.
 *   the report names nobody   nobody takes them: never a guess
 *
 * This is not the automatic hand-out (off since 2026-12-21): nobody is GIVEN a customer,
 * a person picked up the phone.
 *
 * Exactly once per call: the call is claimed with a compare-and-set before any work and
 * settled after it. The lead itself is taken with leadRepository.claimForTeam (also
 * compare-and-set), so two calls answered at the same moment by two people give the
 * customer to one of them. If the server stops half-way the claim expires and the minute
 * sweep finishes the job.
 *
 * Off unless CALL_OWNERSHIP=on.
 */
import * as Sentry from '@sentry/node';
import phoneCalls from '../../repositories/phoneCallRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import salesRepRepository from '../../repositories/salesRepRepository.js';
import userRepository from '../../repositories/userRepository.js';
import leadSyncService from '../leadSyncService.js';
import { recordLeadTaken } from '../salesActivityService.js';
import { deliver, firstName } from '../leadAutoAssign/alerts.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { OPEN_LEAD_STATUSES } from '../../config/leadConstants.js';
import { gtmRoleOf } from '../../config/staff.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
/** How long one server may hold a call before another may finish it. */
export const CLAIM_MS = 2 * 60_000;
/** The sweep never reaches further back: switching this on must not hand out old calls. */
const RETRY_LOOKBACK_MS = 60 * 60_000;
const RETRY_BATCH = 50;

export const callOwnershipOn = () => process.env.CALL_OWNERSHIP === 'on';

/** Decide who has the customer after an answered call. → { outcome, lead, owner, ownerName } */
async function decide(call) {
  if (call.internal || !call.callerPhone) return { outcome: 'no_customer' };
  if (!call.agent) return { outcome: 'unknown_answerer' };
  const answerer = await userRepository.findById(call.agent);
  // The admin oversees and never holds customers; someone who left cannot take one.
  if (!answerer?.staff?.active || gtmRoleOf(answerer) === null) return { outcome: 'not_sales' };

  let lead = await leadRepository.findForPhone(call.callerPhone, OPEN_LEAD_STATUSES);
  if (!lead) {
    await leadSyncService.upsertFromPhoneCall({ phone: call.callerPhone, name: call.customerName });
    lead = await leadRepository.findForPhone(call.callerPhone, OPEN_LEAD_STATUSES);
    if (!lead) return { outcome: 'no_customer' };
  }
  if (!OPEN_LEAD_STATUSES.includes(lead.status)) return { outcome: 'closed', lead: lead._id };

  const rep = await salesRepRepository.findOrCreateForUser(answerer);
  const won = await leadRepository.claimForTeam(lead._id, { repId: rep._id, actorId: answerer._id, openStatuses: OPEN_LEAD_STATUSES });
  if (won) {
    await recordLeadTaken({ user: answerer, source: 'lead', subjectId: idOf(lead) });
    return { outcome: 'claimed', lead: lead._id, owner: answerer._id, ownerName: answerer.name, answerer };
  }
  // Somebody has it (or closed it this second): read who, as it is now.
  const now = await leadRepository.findForPhone(call.callerPhone, OPEN_LEAD_STATUSES);
  if (!now?.assignedRep) return { outcome: 'closed', lead: lead._id };
  const mine = idOf(now.assignedRep) === idOf(rep);
  return {
    outcome: mine ? 'already_theirs' : 'kept', lead: now._id,
    owner: now.assignedRep.user || null, ownerName: now.assignedRep.name || '', answerer,
  };
}

/** "Your customer called": the owner, when a colleague picked up. First name only (lock screens). */
async function tellOwner(call, result, deps) {
  if (result.outcome !== 'kept' || !result.owner) return;
  const who = firstName(call.customerName) || 'Your customer';
  await deliver(idOf(result.owner), {
    title: `${who} called, ${firstName(result.answerer?.name) || 'a colleague'} answered`,
    text: 'They are still your customer. Open the call to see what happened.',
    url: '/team/calls', path: '/calls', tag: `call-owner-${call._id}`,
  }, { kind: 'call_answered', key: `call-owner:${call._id}` }, { send: sendToUsers, notify: notifyWorkspace, ...deps });
}

/**
 * Settle who has the customer for one answered call. Safe to call any number of times;
 * never throws (the call itself is already saved, and the sweep tries again).
 * @returns {Promise<string|null>} the outcome, or null when off / already settled / failed
 */
export async function settleCallOwnership(id, { now = new Date(), deps = {} } = {}) {
  if (!callOwnershipOn()) return null;
  try {
    const call = await phoneCalls.claimOwnership(id, now, CLAIM_MS);
    if (!call) return null;
    const result = await decide(call);
    await phoneCalls.settleOwnership(id, {
      outcome: result.outcome, lead: result.lead || null, owner: result.owner || null, ownerName: result.ownerName || '', at: now,
    });
    await tellOwner(call, result, deps).catch((err) => console.error('[CallOwnership] owner not told (ignored):', err.message));
    return result.outcome;
  } catch (err) {
    console.error(`[CallOwnership] ${id} not settled, the sweep will retry:`, err.message);
    Sentry.captureException(err, { tags: { component: 'call-ownership' } });
    return null;
  }
}

/** Answered calls whose ownership was never settled (a restart, a database blip). */
export async function retryCallOwnership(now = new Date(), deps = {}) {
  if (!callOwnershipOn()) return 0;
  try {
    const rows = await phoneCalls.findOwnershipToSettle(new Date(now.getTime() - RETRY_LOOKBACK_MS), new Date(now.getTime() - CLAIM_MS), RETRY_BATCH);
    let done = 0;
    for (const r of rows) if (await settleCallOwnership(r._id, { now, deps })) done += 1;
    return done;
  } catch (err) {
    console.error('[CallOwnership] retry sweep failed:', err.message);
    Sentry.captureException(err, { tags: { component: 'call-ownership', step: 'retry' } });
    return 0;
  }
}
