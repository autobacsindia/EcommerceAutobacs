import * as Sentry from '@sentry/node';
import conversations from '../../repositories/whatsappConversationRepository.js';
import leadSyncService from '../leadSyncService.js';
import { toE164India } from '../../utils/identity.js';

/**
 * Every customer who writes to the business WhatsApp becomes (or refreshes) a sales
 * lead, so no enquiry lives only in the Waplify inbox.
 *
 * Called by the Waplify webhook after the message is stored, ONLY for a message seen
 * for the first time ('new' — a webhook retry of the same message_id is 'duplicate'
 * and skipped). On top of that, the lead is refreshed at most once per
 * LEAD_SYNC_EVERY_MS per number (an atomic claim on the chat), so a burst of ten
 * messages is one lead write.
 *
 * Never fails the webhook: a lead problem is logged and the claim given back, so the
 * customer's next message tries again. The message itself is already stored.
 */

export const LEAD_SYNC_EVERY_MS = 6 * 60 * 60 * 1000;
const tail = (phone) => `…${String(phone).slice(-4)}`;

/**
 * @param {object} msg - Waplify's `message` object
 * @param {{ now?: Date }} [opts]
 * @returns {Promise<'synced'|'created'|'skipped'|'failed'>}
 */
export async function syncEnquiryLead(msg, { now = new Date() } = {}) {
  const phone = toE164India(msg?.contact_phone);
  if (!phone) return 'skipped';
  let claimed = false;
  try {
    claimed = await conversations.claimLeadSync(phone, LEAD_SYNC_EVERY_MS, now);
    if (!claimed) return 'skipped';
    const name = typeof msg.contact_name === 'string' ? msg.contact_name.slice(0, 100) : '';
    const { lead, created } = await leadSyncService.upsertFromWhatsAppEnquiry({ phone, name });
    if (!lead) return 'skipped';
    await conversations.setLead(phone, lead._id);
    if (created) {
      // 'status_change', not 'note': a note counts as "we contacted them", and nobody has yet.
      await leadSyncService.logActivity(lead._id, {
        type: 'status_change',
        notes: 'New WhatsApp enquiry',
        meta: { whatsappEnquiry: true },
      });
      console.log(`[SalesChat] New lead from a WhatsApp enquiry (${tail(phone)})`);
    }
    return created ? 'created' : 'synced';
  } catch (err) {
    console.error(`[SalesChat] Could not create or refresh the lead for ${tail(phone)}:`, err.message);
    Sentry.captureException(err, { tags: { component: 'sales-chat', step: 'enquiry-lead' } });
    if (claimed) await conversations.releaseLeadSync(phone).catch(() => {});
    return 'failed';
  }
}

export default { syncEnquiryLead, LEAD_SYNC_EVERY_MS };
