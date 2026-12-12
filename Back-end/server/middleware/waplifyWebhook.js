/**
 * Waplify webhook — POST /api/v1/webhooks/waplify
 *
 * Set in Waplify → Developers → Webhooks with a secret (WAPLIFY_WEBHOOK_SECRET) and
 * the events message.sent, message.delivered, message.read, message.failed and
 * message.received.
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
 *     id is ignored.
 *   message.received — a customer message. A bare STOP / START is the opt-out
 *     (services/whatsapp/optOutService.js). Anything else is stored for the sales
 *     panel and handed to the customer assistant (services/rexa/replyService.js),
 *     which does not answer while AI_REPLY_MODE is off; a first sighting also creates
 *     or refreshes the sales lead (services/rexa/enquiryLeadService.js, never fails
 *     the webhook). A brand-new chat also books Sprocket's one welcome reply
 *     (services/rexa/firstReplyService.js). Message content is never logged.
 * Anything else → 200 and ignored, so Waplify does not retry it.
 *
 * Waplify retries on 429/5xx/timeouts, so a database blip answers 500. Re-applying is
 * safe: statuses only move forward, opt-out is an upsert, and an inbound message is
 * stored once per message_id (a retry queues the same job id again, which is a no-op).
 */

import notificationLogRepository from '../repositories/notificationLogRepository.js';
import { isValidSignature } from './whatsappWebhook.js';
import { handleReply } from '../services/whatsapp/optOutService.js';
import { acceptInbound } from '../services/rexa/replyService.js';
import { syncEnquiryLead } from '../services/rexa/enquiryLeadService.js';
import { assignOwnerIfNone } from '../services/rexa/chatOwnerService.js';
import { scheduleFirstReply } from '../services/rexa/firstReplyService.js';

const STATUS_EVENTS = Object.freeze({
  'message.sent': 'sent',
  'message.delivered': 'delivered',
  'message.read': 'read',
  'message.failed': 'failed',
});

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
        if (status === 'failed') console.warn(`[WaplifyWebhook] Message ${msg.message_id} failed: ${error || 'no reason given'}`);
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
          if (stored === 'new') {
            await syncEnquiryLead(msg);
            // After the lead, so a lead that already has an owner gives the chat to them.
            await assignOwnerIfNone(msg.contact_phone);
            // A brand-new chat books Sprocket's ONE welcome reply (once per chat,
            // atomic; nothing when a person already wrote or the reply is off).
            await scheduleFirstReply(msg.contact_phone);
          }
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
