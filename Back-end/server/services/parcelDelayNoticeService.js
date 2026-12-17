/**
 * "Your delivery is running late" — tells the customer when a parcel is delayed,
 * by email, WhatsApp and app notification. Driven by the team's MANUAL updates in
 * the team panel (courier tracking APIs come later):
 *
 *   • someone moves a parcel's expected date LATER (teamWorkflowService.setParcelEta
 *     enqueues a job after a short settle delay), or
 *   • the morning job finds a parcel still in transit after its date has passed
 *     (parcelEtaReminders.enqueueOverdueDelayNotices).
 *
 * WHEN, and what the date line says: utils/parcelDelay.js (one pure rule).
 *
 * ── ONCE PER DECISION ────────────────────────────────────────────────────────────
 * Every message has a key ('date-YYYY-MM-DD' / 'late-YYYY-MM-DD') recorded on the
 * parcel (`delayNotice.key`) once sent. The job re-reads the parcel and decides from
 * the LATEST data, so a double-save, a retried job, a date moved and moved back, or a
 * date moved earlier all send nothing.
 *
 * ── AT MOST ONE PER PARCEL PER DAY ───────────────────────────────────────────────
 * `delayNotice.sentDay` is the India day of the last message. A second delay on the
 * same day re-queues itself for 09:00 IST the next day (one job per parcel per day)
 * and decides again then — usually there is nothing left to say.
 *
 * ── TWO WORKERS AT ONCE ──────────────────────────────────────────────────────────
 * The send is guarded by an atomic claim (a short lease on the parcel). Then:
 *   1. WhatsApp + app push are queued — each with its own once-only key
 *      (`delayed:<parcel>:<key>`), so re-queuing after a crash never sends twice;
 *   2. the email is sent (a transient failure releases the claim and throws, so
 *      BullMQ retries — the WhatsApp/push jobs are not repeated);
 *   3. the decision is recorded and the claim dropped.
 *
 * Nothing staff-only is ever in the message: no overdue reason, no notes, no names.
 */
import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { orderUpdatesEmailTo, emailUpdatesOptedOut } from '../utils/orderUpdatesEmail.js';
import { isInternalEmail } from '../utils/customerContact.js';
import { enqueueOrderWhatsApp } from './whatsapp/orderWhatsAppService.js';
import { istDay } from '../utils/parcelEta.js';
import { delayDecision } from '../utils/parcelDelay.js';
// Namespace import, resolved at call time: tests stub queues.js with partial mocks.
import * as queues from '../queue/queues.js';

export const DELAY_JOB = 'send-parcel-delay-notice';
/** Wait this long after a date change, so a quick fix or undo sends nothing. */
export const SETTLE_MS = 2 * 60 * 1000;
/** A claim older than this belongs to a worker that died mid-send. */
export const CLAIM_LEASE_MS = 5 * 60 * 1000;
/** Try again this soon when another worker holds the claim. */
const BUSY_RETRY_MS = 60 * 1000;
/** A message held back by the daily limit goes at this India time the next day. */
const NEXT_DAY_HOUR_IST = 9;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const clean = (v) => String(v ?? '').trim();
const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

/** 09:00 IST on the India day after `now`, as epoch ms. */
export function nextIstMorning(now) {
  const tomorrow = istDay(now + 24 * 60 * 60 * 1000);
  return Date.parse(`${tomorrow}T00:00:00Z`) - IST_OFFSET_MS + NEXT_DAY_HOUR_IST * 60 * 60 * 1000;
}

/**
 * Queue a delay check for one parcel. Best-effort and never throws: a queue outage
 * must not fail the staff member's save or the morning job.
 * @param {string} orderId
 * @param {string} shipmentId
 * @param {{ delay?: number, jobId?: string }} [opts]
 */
export function enqueueParcelDelayNotice(orderId, shipmentId, { delay = SETTLE_MS, jobId } = {}) {
  if (!queueConfigured()) return Promise.resolve(null);
  const data = { orderId: String(orderId), shipmentId: String(shipmentId) };
  return Promise.resolve()
    .then(() => queues.getNotificationsQueue().add(DELAY_JOB, data, {
      ...(delay > 0 ? { delay } : {}),
      ...(jobId ? { jobId } : {}),
      attempts: 5,
      backoff: { type: 'exponential', delay: 60_000 },
    }))
    .catch((err) => {
      console.error(`[DelayNotice] Failed to enqueue for order ${orderId} parcel ${shipmentId}:`, err.message);
      return null;
    });
}

/**
 * Worker body for DELAY_JOB. Returns a status for every "nothing to send" outcome;
 * throws only on a retryable email failure, so BullMQ retries it.
 *
 * @returns {Promise<{status: 'sent'|'nothing'|'not-in-transit'|'not-found'|'rescheduled'|'busy', key?: string}>}
 */
export async function sendParcelDelayNotice(orderId, shipmentId, { now = Date.now() } = {}) {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email isGuest' }]);
  if (!order) return { status: 'not-found' };
  const parcel = (order.shipments || []).find((s) => String(s._id) === String(shipmentId));
  if (!parcel) return { status: 'not-found' };
  if (parcel.status !== 'shipped') return { status: 'not-in-transit' }; // delivered, lost, packed

  const today = istDay(now);
  const decision = delayDecision(parcel, today);
  if (!decision) return { status: 'nothing' };
  const { key } = decision;
  const notice = parcel.delayNotice || {};

  // Daily limit: one message per parcel per India day. Look again tomorrow morning,
  // one job per parcel per day however many edits land today.
  if (notice.sentDay === today) {
    const at = nextIstMorning(now);
    await enqueueParcelDelayNotice(orderId, shipmentId, {
      delay: at - now,
      jobId: `delay-${orderId}-${shipmentId}-${istDay(at)}`,
    });
    return { status: 'rescheduled' };
  }

  // Claim: only one worker may send for this parcel at a time.
  const claimed = await orderRepository.updateDelayNoticeIf(order._id, shipmentId, {
    key: { $ne: key },
    sentDay: { $ne: today },
    $or: [{ claimedAt: null }, { claimedAt: { $lt: new Date(now - CLAIM_LEASE_MS) } }],
  }, { set: { claimKey: key, claimedAt: new Date(now) } });
  if (!claimed) {
    // Someone else is sending (or just sent). Look again shortly: if they sent an
    // older decision, this newer one still goes out (tomorrow, by the daily limit).
    await enqueueParcelDelayNotice(orderId, shipmentId, { delay: BUSY_RETRY_MS });
    return { status: 'busy' };
  }

  const release = () => orderRepository.updateDelayNoticeIf(order._id, shipmentId,
    { claimKey: key }, { unset: { claimKey: '', claimedAt: '' } });

  // 1. WhatsApp + app notification. Each has its own once-only key on this decision,
  //    and a deterministic job id, so a retry of this job never sends them twice.
  //    WhatsApp stays silent until its template is approved (config/whatsapp.js).
  enqueueOrderWhatsApp(order._id, 'delayed', { shipmentId: String(shipmentId), occurrence: key });

  // 2. Email.
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  if (emailUpdatesOptedOut(order)) return { status: 'opted-out' }; // the customer chose WhatsApp only
  const to = clean(orderUpdatesEmailTo(order, user));
  // A phone-only customer carries a placeholder `.invalid` address: no mailbox behind it.
  if (to && !isInternalEmail(to)) {
    let result;
    try {
      result = await emailHandler.sendOrderDelayed({ to, order, user, shipment: parcel, key, logKey: `${shipmentId}:${key}` });
    } catch (err) {
      await release();
      throw err;
    }
    if (!result?.success && !(result?.retryable === false || result?.skipped)) {
      await release();
      throw new Error(`Delay email failed for order ${orderId} (${shipmentId}): ${result?.error || 'unknown error'}`);
    }
    if (!result?.success) console.warn(`[DelayNotice] Email not sent for order ${orderId}: ${result?.error || 'refused'}`);
  } else {
    console.warn(`[DelayNotice] No customer email on order ${orderId} — WhatsApp / app only`);
  }

  // 3. Record what the customer was told.
  await orderRepository.updateDelayNoticeIf(order._id, shipmentId, { claimKey: key }, {
    set: { key, day: decision.day, kind: decision.kind, sentAt: new Date(now), sentDay: today },
    unset: { claimKey: '', claimedAt: '' },
  });
  return { status: 'sent', key };
}

export default { sendParcelDelayNotice, enqueueParcelDelayNotice, DELAY_JOB };
