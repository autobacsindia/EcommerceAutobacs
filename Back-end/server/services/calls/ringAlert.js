/**
 * "Who is calling": while a customer's call is ringing, tell the salespeople who can
 * pick up who it is. Their phone shows Exotel's number, not the customer's (the law does
 * not let Exotel pass it on), so this is how they know.
 *
 * Sent on Exotel's `start` report, once per call, only while it is still news: a report
 * that arrives late says nothing. Everyone available gets it, because everyone's phone
 * may ring. The lock screen has the FIRST name only; the number and the orders are
 * behind the sign-in (liveCalls). Off unless CALL_RING_ALERT=on.
 */
import * as Sentry from '@sentry/node';
import AppError from '../../utils/AppError.js';
import phoneCalls from '../../repositories/phoneCallRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import orderRepository from '../../repositories/orderRepository.js';
import { AVAILABILITY } from '../../models/SalesAvailability.js';
import { OPEN_LEAD_STATUSES } from '../../config/leadConstants.js';
import { toE164India } from '../../utils/identity.js';
import { orderRefOf } from '../customerMessageLog.js';
import { canSeeChats } from '../rexa/chatPanelService.js';
import { sendToUsers } from '../pushService.js';
import { publishWork } from '../liveWork.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { deliver, firstName } from '../leadAutoAssign/alerts.js';
import { teamAvailability } from './availability.js';
import { callRoutingOn, customerOwner } from './callRouting.js';

/** After this a call is no longer "ringing now": answered, or the caller gave up. */
export const RING_NEWS_MS = 60_000;
/** How long the panel's card may show one call whose final report has not come. */
export const LIVE_MS = 90_000;
const LIVE_MAX = 5;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

export const ringAlertOn = () => process.env.CALL_RING_ALERT === 'on';

/** @returns {Promise<number>} people told. Never throws: the call is already saved. */
export async function alertRinging(id, { now = new Date(), deps = {} } = {}) {
  if (!ringAlertOn()) return 0;
  try {
    const call = await phoneCalls.claimRingAlert(id, new Date(now.getTime() - RING_NEWS_MS), now);
    if (!call) return 0;
    const team = await teamAvailability(now);
    // With our routing on, somebody's customer rings only their phone: only they are told.
    const owner = callRoutingOn() ? await customerOwner(call.callerPhone, { now, team }) : null;
    const rung = owner ? team.filter((p) => p === owner.person) : team;
    const people = rung.filter((p) => p.status === AVAILABILITY.AVAILABLE).map((p) => p.user);
    if (!people.length) return 0;
    const name = firstName(call.customerName);
    const usual = call.callback?.ownerName || call.usualAgentName;
    const body = {
      title: name ? `${name} is calling` : 'A new customer is calling',
      text: [usual ? `Usually with ${firstName(usual) || 'a colleague'}.` : '', 'Your phone shows the Exotel number. Open to see who it is.'].filter(Boolean).join(' '),
      url: '/team/calls', path: '/calls', tag: `ring-${id}`,
    };
    publishWork(people, 'call'); // the card on open panels, before the slower pushes
    const d = { send: sendToUsers, notify: notifyWorkspace, ...deps };
    await Promise.all(people.map((u) => deliver(idOf(u), body, { kind: 'call_ringing', key: `ring:${id}` }, d)));
    return people.length;
  } catch (err) {
    console.error('[RingAlert] not sent (ignored):', err.message);
    Sentry.captureException(err, { tags: { component: 'ring-alert' } });
    return 0;
  }
}

/** The calls ringing right now, with what the salesperson needs before saying hello. */
export async function liveCalls(user, { now = new Date() } = {}) {
  if (!canSeeChats(user)) throw new AppError('Calls are for the GTM team and the admin', 403, { expose: true });
  const rows = await phoneCalls.findRinging(new Date(now.getTime() - LIVE_MS), LIVE_MAX);
  return Promise.all(rows.map(async (c) => {
    const [lead, orders] = c.callerPhone
      ? await Promise.all([leadRepository.findForPhone(c.callerPhone, OPEN_LEAD_STATUSES), orderRepository.findForCallerPhone(c.callerPhone, 3)])
      : [null, []];
    return {
      id: c._id,
      phone: toE164India(c.callerPhone) || '',
      customerName: c.customerName || '',
      startedAt: c.startedAt,
      leadId: lead ? idOf(lead) : null,
      with: lead?.assignedRep?.name || c.usualAgentName || '',
      orders: orders.map((o) => ({ id: idOf(o), ref: orderRefOf(o._id), status: o.status })),
    };
  }));
}
