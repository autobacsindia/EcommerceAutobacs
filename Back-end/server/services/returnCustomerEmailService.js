/**
 * Customer-facing return emails.
 *
 * Enqueued from returnController and processed by the notification worker
 * (send-return-submitted / send-return-status-email). DB access lives here; the
 * raw send is provider-only in emailHandler — mirrors careersApplicantEmailService.
 *
 * Idempotency: the "submitted" acknowledgement stamps submittedEmailedAt only
 * AFTER the provider accepts it, so a BullMQ retry re-sends on transient failure
 * but never double-mails on success. Status emails get the same guarantee from
 * ReturnRequest.emailsSent: one key per email (see emailKey), checked before the send
 * and stamped only after the provider accepts it. A queue retry, a double-click, or a
 * second team member pressing the same button therefore mails the customer once.
 */

import returnRequestRepository from '../repositories/returnRequestRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import emailHandler from './emailHandler.js';
import { emailTrack, RETURN_EVENT } from './customerMessageLog.js';
import companyInfo from '../config/company.js';
import { returnEmail } from '../utils/returnEmailTemplates.js';

const log = (msg) => console.log(`[ReturnEmail] ${msg}`);
const warn = (msg) => console.warn(`[ReturnEmail] ${msg}`);

/** Load a return with the fields the templates need. */
const loadReturn = (returnId) =>
  returnRequestRepository.findById(returnId)
    .populate('user', 'name email')
    .populate('order', '_id')
    .populate('items.product', 'name');

const recipientEmail = (rr) =>
  (rr.user && typeof rr.user === 'object' ? rr.user.email : null) || null;

/** The message-history row for a return email: one per return per once-only key. */
const returnTrack = (rr, event, key) => emailTrack(RETURN_EVENT[event] || 'other', {
  order: rr.order?._id ? { _id: rr.order._id } : null,
  user: rr.user && typeof rr.user === 'object' ? rr.user : null,
  key: `return:${rr._id}:${key}`,
});

/**
 * Load the order's Payment row so the refund email can state the EMI caveat.
 *
 * Only fetched for the `refunded` event — the other lifecycle emails have no use for
 * it, and this runs inside a BullMQ job where an extra round-trip per email is waste.
 * Best-effort: a missing or unreadable payment drops the EMI block, never fails the send.
 *
 * `loadReturn` populates `order` with only `orderNumber`, so re-read the order for its
 * payment pointer rather than widening that projection for every email.
 *
 * @param {Object} rr - ReturnRequest (order populated)
 * @returns {Promise<Object|null>}
 */
const loadPaymentForRefundEmail = async (rr) => {
  try {
    const orderId = rr.order?._id || rr.order;
    const order = await orderRepository.findById(orderId);
    if (!order?.payment) return null;
    return await paymentRepository.findById(order.payment);
  } catch (err) {
    warn(`could not load payment for return ${rr._id}: ${err.message}`);
    return null;
  }
};

/**
 * Acknowledge a freshly-submitted return, once.
 * @param {string} returnId
 * @returns {Promise<{status: 'sent'|'skipped'|'skipped-disabled'|'not-found'|'no-recipient'}>}
 */
export const emailReturnSubmitted = async (returnId) => {
  const rr = await loadReturn(returnId);
  if (!rr) { warn(`submitted: return ${returnId} not found`); return { status: 'not-found' }; }
  if (rr.submittedEmailedAt) { log(`submitted: already sent for ${returnId} — skipping`); return { status: 'skipped' }; }
  const to = recipientEmail(rr);
  if (!to) return { status: 'no-recipient' };

  const { subject, text, html } = returnEmail({ event: 'submitted', rr, order: rr.order, company: companyInfo });
  const result = await emailHandler.sendEmail({ to, subject, text, html, track: returnTrack(rr, 'submitted', 'submitted') });

  if (result?.fallbackToConsole) return { status: 'skipped-disabled' };
  if (result?.success) {
    rr.submittedEmailedAt = new Date();
    await returnRequestRepository.save(rr);
    log(`submitted: SENT to ${to} for ${returnId}`);
    return { status: 'sent' };
  }
  throw new Error(`Return submitted email failed for ${returnId}: ${result?.error || 'unknown error'}`);
};

/**
 * The once-only key for a status email, read off the return AS IT IS NOW.
 *
 * Most events happen once in a return's life, so the event name is the key. Two do not:
 *   courier_booked — a corrected AWB is a NEW message the customer must get, so the key
 *                    carries the AWB. Two quick corrections still send once: the first
 *                    job reads the latest AWB and sends it, the second finds the key.
 *   refunded       — an offline refund record can be withdrawn and the refund issued
 *                    again; each claim stamps a fresh initiatedAt, so each refund mails.
 */
export const emailKey = (rr, event) => {
  if (event === 'courier_booked') return `courier_booked:${rr?.courier?.trackingNumber || ''}`;
  if (event === 'refunded') {
    const at = rr?.refund?.initiatedAt ? new Date(rr.refund.initiatedAt).getTime() : '';
    return `refunded:${at}`;
  }
  return event;
};

/**
 * Return steps the customer is NOT emailed about. "Received at the warehouse" is an
 * internal milestone between "pickup booked" and the refund email — telling the
 * customer about it added an email without telling them anything they can act on.
 * The event stays (staff timeline, admin alerts); only the customer email stops.
 */
export const SILENT_RETURN_EVENTS = new Set(['received']);

/**
 * Send a lifecycle status email (approved / courier_booked / received / rejected / refunded).
 * @param {string} returnId
 * @param {'approved'|'courier_booked'|'received'|'rejected'|'refunded'} event
 * @returns {Promise<{status: 'sent'|'skipped'|'skipped-disabled'|'skipped-silent'|'not-found'|'no-recipient'}>}
 */
export const emailReturnStatus = async (returnId, event) => {
  if (SILENT_RETURN_EVENTS.has(event)) return { status: 'skipped-silent' };
  const rr = await loadReturn(returnId);
  if (!rr) { warn(`${event}: return ${returnId} not found`); return { status: 'not-found' }; }
  const to = recipientEmail(rr);
  if (!to) return { status: 'no-recipient' };

  const key = emailKey(rr, event);
  if (await returnRequestRepository.wasEmailed(rr._id, key)) {
    log(`${event}: already sent for ${returnId} (${key}) — skipping`);
    return { status: 'skipped' };
  }

  const payment = event === 'refunded' ? await loadPaymentForRefundEmail(rr) : null;
  const { subject, text, html } = returnEmail({ event, rr, order: rr.order, company: companyInfo, payment });
  const result = await emailHandler.sendEmail({ to, subject, text, html, track: returnTrack(rr, event, key) });

  if (result?.fallbackToConsole) return { status: 'skipped-disabled' };
  if (result?.success) {
    // Stamp AFTER the provider accepted it — a failed send stays unstamped and the
    // BullMQ retry sends it. A failed stamp is logged, never thrown: throwing would
    // make the queue retry and mail the customer a second time.
    try {
      await returnRequestRepository.markEmailed(rr._id, key);
    } catch (err) {
      warn(`${event}: sent for ${returnId} but could not record it (${err.message})`);
    }
    log(`${event}: SENT to ${to} for ${returnId}`);
    return { status: 'sent' };
  }
  throw new Error(`Return ${event} email failed for ${returnId}: ${result?.error || 'unknown error'}`);
};

export default { emailReturnSubmitted, emailReturnStatus };
