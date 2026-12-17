import * as queues from '../../queue/queues.js';
import { syncEnquiryLead } from './enquiryLeadService.js';
import { assignOwnerIfNone } from './chatOwnerService.js';
import { scheduleFirstReply } from './firstReplyService.js';

/**
 * The work a NEW customer message starts, after it is safely stored:
 *   1. create / refresh the sales lead
 *   2. give the chat an owner (this can take up to three calls to Waplify)
 *   3. book Sprocket's one welcome reply (only in first_reply style, AI on)
 *
 * It used to run inside the webhook, while Waplify waited for our answer. Waplify gives
 * up after 5 seconds and sends the event again; by then the message was already stored,
 * so the retry counted as a duplicate and steps 1-3 never happened for that customer.
 * Now the webhook stores the message, queues this job (one per message id) and answers
 * at once. Every step is safe to run twice, so the job's retries are too.
 *
 * Without a queue (tests, a dev machine with no Redis), or if queueing fails, it runs
 * inline as before: slower, never skipped.
 */
export const NEW_MESSAGE_JOB = 'whatsapp-new-message';

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

/** Steps 1-3, in order: a lead that already has an owner gives the chat to them. */
export async function processNewMessage({ contact_phone: phone, contact_name: name = '' }) {
  const lead = await syncEnquiryLead({ contact_phone: phone, contact_name: name });
  const owner = await assignOwnerIfNone(phone);
  const firstReply = await scheduleFirstReply(phone);
  return { lead, owner, firstReply };
}

/**
 * Webhook side. Only what the job needs is queued (number, name): never the message text.
 * @returns {Promise<'queued'|'inline'>}
 */
export async function followUpNewMessage(msg) {
  const data = {
    contact_phone: String(msg?.contact_phone || ''),
    contact_name: typeof msg?.contact_name === 'string' ? msg.contact_name.slice(0, 100) : '',
  };
  const id = String(msg?.message_id || '').slice(0, 200);
  if (queueConfigured() && id) {
    try {
      await queues.getNotificationsQueue().add(NEW_MESSAGE_JOB, data, {
        jobId: `wa-new|${id.replace(/[^A-Za-z0-9._=-]/g, '_')}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
      });
      return 'queued';
    } catch (err) {
      console.error('[SalesChat] Could not queue the new-message follow-up, running it now:', err.message);
    }
  }
  await processNewMessage(data);
  return 'inline';
}

export default { NEW_MESSAGE_JOB, processNewMessage, followUpNewMessage };
