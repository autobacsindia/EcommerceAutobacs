/**
 * WhatsApp twins of the customer return emails (services/returnCustomerEmailService.js).
 *
 * Queued from the SAME worker jobs that send the return emails (send-return-submitted /
 * send-return-status-email), before the email is attempted. That one hook covers every
 * place in the code that queues a return email — staff screens, the customer form, the
 * offline-refund and Razorpay refund paths — without touching each of them.
 *
 * Independence: the WhatsApp message is its own `send-order-whatsapp` job, so an email
 * failure never blocks it and a WhatsApp failure never touches the email. Because the
 * email job may retry, this may run more than once for the same event; that is safe —
 * the job id is deterministic and Order.whatsappNotified claims the key before a send.
 *
 * The key mirrors the email's once-only key (returnCustomerEmailService.emailKey) plus
 * the return id, so: one message per return per event; a corrected AWB is a new
 * message; a refund that was withdrawn and issued again is a new message.
 */

import returnRequestRepository from '../../repositories/returnRequestRepository.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { toE164India } from '../../utils/identity.js';
import { emailKey, SILENT_RETURN_EVENTS } from '../returnCustomerEmailService.js';
import { enqueueOrderWhatsApp } from './orderWhatsAppService.js';

/** Return email event → WhatsApp event. `received` is silent on email too. */
export const RETURN_WHATSAPP_EVENT = Object.freeze({
  submitted: 'return_submitted',
  approved: 'return_approved',
  courier_booked: 'return_pickup_booked',
  rejected: 'return_rejected',
  pickup_failed: 'return_pickup_failed',
  refunded: 'return_refunded',
});

/**
 * The once-only occurrence for this return event: the return id, plus whatever makes a
 * repeat of the same event a NEW message (the AWB, the refund's initiatedAt).
 */
export const returnOccurrence = (rr, emailEvent) => {
  const key = emailKey(rr, emailEvent);
  const suffix = key.includes(':') ? key.slice(key.indexOf(':') + 1) : '';
  return suffix ? `${rr._id}:${suffix}` : String(rr._id);
};

/**
 * Queue the WhatsApp message for one return email event. Never throws: a database or
 * Redis problem here must not stop the email job that called it.
 * @param {string} returnId
 * @param {string} emailEvent - submitted | approved | courier_booked | rejected | pickup_failed | refunded
 * @returns {Promise<{status: string}>}
 */
export async function enqueueReturnWhatsApp(returnId, emailEvent) {
  try {
    const status = RETURN_WHATSAPP_EVENT[emailEvent];
    if (!status || SILENT_RETURN_EVENTS.has(emailEvent)) return { status: 'unsupported' };
    // Off (or live without a key): skip the database read entirely.
    if (!getWhatsAppConfig(toE164India)) return { status: 'disabled' };
    const rr = await returnRequestRepository.findById(returnId)
      .select('order courier refund.initiatedAt')
      .lean();
    if (!rr?.order) return { status: 'not-found' };
    const job = enqueueOrderWhatsApp(rr.order, status, {
      occurrence: returnOccurrence(rr, emailEvent),
      returnId: String(rr._id),
    });
    if (job && typeof job.then === 'function') await job;
    return { status: job ? 'queued' : 'not-queued' };
  } catch (err) {
    console.error(`[WhatsApp] Could not queue return ${emailEvent} for return ${returnId}: ${err.message}`);
    return { status: 'error' };
  }
}

export default { enqueueReturnWhatsApp, returnOccurrence, RETURN_WHATSAPP_EVENT };
