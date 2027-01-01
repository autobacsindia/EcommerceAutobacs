/**
 * Waplify webhook — POST /api/v1/webhooks/waplify
 *
 * Set in Waplify → Developers → Webhooks with a secret (WAPLIFY_WEBHOOK_SECRET) and
 * the events message.sent, message.delivered, message.read, message.failed,
 * message.received, conversation.assigned, conversation.unassigned, conversation.resolved
 * and conversation.reopened.
 *
 * Mounted in app.js with express.raw() BEFORE csrfProtection and the JSON parser: the
 * signature is over the exact bytes Waplify sent, and a server-to-server call carries
 * no CSRF token.
 *
 * `X-Webhook-Signature` must equal "sha256=" + HMAC-SHA256(raw body, secret), compared
 * in constant time. Missing/wrong signature → 401; secret unset → 503. NEVER 200, so a
 * forged request cannot opt a customer out or mark a message delivered.
 *
 * What it does:
 *   message.sent / delivered / read / failed — moves the NotificationLog row forward
 *     (never backwards; notificationLogRepository.advanceDeliveryStatus). An unknown
 *     id is ignored. message.failed for a customer-chat message also marks it "not
 *     delivered" in the sales panel and flags the chat for a person. A message.sent that is not a campaign also queues the check for
 *     a salesperson replying from the Waplify inbox (services/rexa/inboxSendService.js).
 *   message.received — a customer message. A bare STOP / START is the opt-out
 *     (services/whatsapp/optOutService.js). Anything else is stored for the sales
 *     panel and handed to the customer assistant (services/rexa/replyService.js),
 *     which does not answer while AI_REPLY_MODE is off; a first sighting also creates
 *     or refreshes the sales lead (services/rexa/enquiryLeadService.js, never fails
 *     the webhook). A brand-new chat also books Sprocket's one welcome reply
 *     (services/rexa/firstReplyService.js). Message content is never logged.
 *   conversation.assigned / unassigned / resolved / reopened — Waplify's current
 *     assignee for the chat. Applied as the chat's owner in the panel
 *     (services/rexa/chatOwnerService.js applyWaplifyAssignment), so the panel and the
 *     Waplify inbox show the same single owner. A newer assignment always wins; applying
 *     never calls Waplify back, so our own API moves echoing back are harmless.
 * Anything else → 200 and ignored, so Waplify does not retry it.
 *
 * Waplify retries on 429/5xx/timeouts, so a database blip answers 500. Re-applying is
 * safe: statuses only move forward, opt-out is an upsert, and an inbound message is
 * stored once per message_id (a retry queues the same job id again, which is a no-op).
 */

import notificationLogRepository from '../repositories/notificationLogRepository.js';
import { isValidSignature } from './whatsappWebhook.js';
import { handleReply } from '../services/whatsapp/optOutService.js';
import { acceptInbound, recordOptChange } from '../services/rexa/replyService.js';
import { applyWaplifyAssignment } from '../services/rexa/chatOwnerService.js';
import { followUpNewMessage } from '../services/rexa/newMessageFollowUp.js';
import { noteProviderSend } from '../services/rexa/inboxSendService.js';
import conversations from '../repositories/whatsappConversationRepository.js';
import { toE164India } from '../utils/identity.js';

const STATUS_EVENTS = Object.freeze({
  'message.sent': 'sent',
  'message.delivered': 'delivered',
  'message.read': 'read',
  'message.failed': 'failed',
});

const ASSIGNMENT_EVENTS = new Set([
  'conversation.assigned', 'conversation.unassigned', 'conversation.resolved', 'conversation.reopened',
]);

const parseDate = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : new Date();
};

export default async function waplifyWebhook(req, res, next) {
  if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').send('Method Not Allowed');
  try {
    const secret = String(process.env.WAPLIFY_WEBHOOK_SECRET || '');
    if (!secret) {
      console.warn('[WaplifyWebhook] WAPLIFY_WEBHOOK_SECRET not set — rejecting event');
      return res.status(503).json({ success: false, message: 'Not configured' });
    }
    if (!isValidSignature(req.body, req.get('x-webhook-signature'), secret)) {
      console.warn('[WaplifyWebhook] Invalid or missing signature — rejected');
      return res.status(401).json({ success: false, message: 'Invalid signature' });
    }

    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ success: false, message: 'Invalid JSON' });
    }
    const event = String(payload?.event || '');
    const msg = payload?.message || {};

    try {
      if (STATUS_EVENTS[event] && msg.message_id) {
        const status = STATUS_EVENTS[event];
        const error = status === 'failed'
          ? `${msg.error_code ?? ''} ${msg.error_message || ''}`.trim() || null
          : null;
        await notificationLogRepository.advanceDeliveryStatus(
          String(msg.message_id), status, parseDate(msg.status_timestamp || payload.timestamp), error,
        );
        if (status === 'failed') {
          console.warn(`[WaplifyWebhook] Message ${msg.message_id} failed: ${error || 'no reason given'}`);
          // A chat message (assistant, Sprocket's welcome, a staff reply): the panel must
          // not keep saying "sent". It shows "not delivered" and the chat needs a person.
          const phone = toE164India(msg.contact_phone);
          if (phone) await conversations.markOutboundFailed(phone, String(msg.message_id), msg.error_message ? String(msg.error_message) : '');
        }
        // An outgoing message we may not have sent: a salesperson in the Waplify inbox.
        // Campaigns carry a campaign_id and are never a person on the chat.
        if (event === 'message.sent' && msg.contact_phone && !payload.campaign_id) {
          noteProviderSend({ phone: String(msg.contact_phone), waId: String(msg.message_id), at: parseDate(msg.status_timestamp || payload.timestamp) });
        }
      } else if (ASSIGNMENT_EVENTS.has(event)) {
        const conv = payload?.conversation || {};
        if (event === 'conversation.resolved') {
          const closedPhone = toE164India(conv.contact_phone);
          if (closedPhone) await conversations.noteClosed(closedPhone, parseDate(payload.timestamp));
        }
        if (conv.contact_phone && Object.prototype.hasOwnProperty.call(conv, 'assigned_to')) {
          await applyWaplifyAssignment({
            phone: String(conv.contact_phone),
            agentId: conv.assigned_to != null && conv.assigned_to !== '' ? String(conv.assigned_to) : null,
            agentName: String(conv.assigned_to_name || ''),
            at: parseDate(payload.timestamp),
          });
        }
      } else if (event === 'message.received') {
        // A bare STOP / START is the opt-out and nothing else. Every other message —
        // text or a photo / voice note — goes to the customer assistant, which stores
        // it once (keyed by message_id) and queues the reply. Off unless AI_REPLY_MODE
        // is set; see services/rexa/replyService.js.
        const optOut = typeof msg.content === 'string'
          ? await handleReply(msg.contact_phone, msg.content, 'waplify')
          : 'ignored';
        if (optOut === 'ignored') {
          // Stored once per message_id; only a first sighting touches the sales lead.
          const stored = await acceptInbound(msg);
          // The lead, the chat's owner and Sprocket's welcome reply run in a queued job
          // (services/rexa/newMessageFollowUp.js), so Waplify gets its answer at once
          // and never times out and retries while we talk to Waplify's own API.
          if (stored === 'new') await followUpNewMessage(msg);
        } else {
          // Shown on the chat, so staff see why replies are now blocked (or open again).
          await recordOptChange(msg, optOut);
        }
      }
    } catch (err) {
      console.error(`[WaplifyWebhook] Failed to apply ${event}:`, err.message);
      return res.status(500).json({ success: false });
    }
    return res.status(200).json({ success: true });
  } catch (err) {
    return next(err);
  }
}
