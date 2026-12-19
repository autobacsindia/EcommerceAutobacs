import * as Sentry from '@sentry/node';
import { isWithinSupportHours } from '../../config/supportHours.js';
import * as queues from '../../queue/queues.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import notificationLogRepository from '../../repositories/notificationLogRepository.js';
import { toE164India } from '../../utils/identity.js';
import { MATCH_WINDOW_MS } from './unconfirmedSend.js';

/**
 * A salesperson replying from the Waplify inbox or app (owner 2026-12-15).
 *
 * Live 2026-12-15: a salesperson asked "may i know the specific product you looking"
 * from Waplify, the customer answered it, and the AI salesman answered over them.
 * Waplify sends us no text and no sender for an outgoing message. Its only signal is
 * the `message.sent` webhook: message_id + contact_phone (+ campaign_id, null for API
 * and inbox sends). So an outgoing message whose id WE did not send is a person in the
 * Waplify inbox, or one of Waplify's own automatic replies (welcome / away message).
 *
 *   ours        the id is on the chat (assistant, Sprocket's welcome, staff panel) or
 *               in NotificationLog (order updates) → nothing to do.
 *   auto_reply  it went out within AUTO_REPLY_WINDOW_MS of the customer's latest
 *               message AND that message could have triggered one: the chat's first
 *               customer message (welcome) or one outside office hours (away reply).
 *               Shown on the chat as "Waplify" (since 2026-12-17), but not counted as
 *               a person: the chat keeps waiting for a reply. Owner 2026-12-16: a salesperson's quick
 *               reply mid-conversation was read as an auto-reply and the AI talked over them.
 *   recorded    otherwise: stored on the chat as a staff reply (no text — Waplify does
 *               not give it), so the AI salesman treats a person as on the chat.
 *
 * The check runs CHECK_DELAY_MS after the webhook: our own sends store their id just
 * AFTER Waplify accepts them, and the webhook can arrive first.
 * If Waplify does not send message.sent for inbox messages, none of this fires and
 * nothing changes.
 */
export const INBOX_SEND_JOB = 'waplify-inbox-send';
export const CHECK_DELAY_MS = 20_000;
export const AUTO_REPLY_WINDOW_MS = 15_000;
export const INBOX_SEND_TEXT = '[Sent from the Waplify inbox. Waplify does not share the text.]';
export const INBOX_AUTO_TEXT = '[Sent by Waplify. Waplify does not share the text.]';
const INBOX_SEND_NOTE = 'Sent from the Waplify inbox (Waplify does not say by whom)';

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);
const tail = (phone) => `…${String(phone).slice(-4)}`;
const firstName = (name) => {
  const w = String(name || '').trim().split(/\s+/)[0] || '';
  return w ? w[0].toUpperCase() + w.slice(1) : '';
};

/** Webhook side: queue the check. Fire-and-forget; a queue outage never fails the webhook. */
export function noteProviderSend({ phone, waId, at }) {
  const e164 = toE164India(phone);
  const id = String(waId || '').slice(0, 200);
  if (!e164 || !id || !queueConfigured()) return null;
  try {
    return queues.getNotificationsQueue()
      .add(INBOX_SEND_JOB, { phone: e164, waId: id, at: (at || new Date()).toISOString() }, {
        jobId: `inbox|${id.replace(/[^A-Za-z0-9._=-]/g, '_')}`,
        delay: CHECK_DELAY_MS,
        attempts: 3,
        backoff: { type: 'fixed', delay: 10_000 },
      })
      .catch((err) => console.error(`[InboxSend] Failed to queue a check for ${tail(e164)}:`, err.message));
  } catch (err) {
    console.error(`[InboxSend] Failed to queue a check for ${tail(e164)}:`, err.message);
    return null;
  }
}

/** Waplify replies by itself only to a chat's first message (welcome) or out of hours (away). */
const mayTriggerAutoReply = (inbound, lastIn) => inbound.length <= 1 || !isWithinSupportHours(new Date(lastIn));

/**
 * Worker side: decide whose message it was, and record a person's.
 * @returns {Promise<{status: 'ours'|'confirmed'|'auto_reply'|'recorded'|'duplicate'|'no_chat'|'invalid'}>}
 */
export async function processProviderSend({ phone, waId, at }) {
  const e164 = toE164India(phone);
  const id = String(waId || '');
  const sentAt = new Date(at);
  if (!e164 || !id || Number.isNaN(sentAt.getTime())) return { status: 'invalid' };

  if (await notificationLogRepository.hasWhatsAppProviderId(id)) return { status: 'ours' };
  const conv = await conversations.get(e164);
  if (!conv) return { status: 'no_chat' };
  const messages = conv.messages || [];
  if (messages.some((m) => m.waId === id)) return { status: 'ours' };
  // A panel reply that timed out a moment ago went out after all: this is its echo.
  if (await conversations.confirmUnconfirmedStaffSend(e164, id, sentAt, MATCH_WINDOW_MS)) {
    console.log(`[InboxSend] A timed-out panel reply to ${tail(e164)} was sent after all: confirmed by Waplify`);
    return { status: 'confirmed' };
  }

  const before = messages.filter((m) => m.dir === 'in' && new Date(m.at) <= sentAt);
  const lastIn = before.reduce((max, m) => Math.max(max, new Date(m.at).getTime()), 0);
  // Probably Waplify's own welcome / away message, but a salesperson's very quick reply
  // looks the same. Owner 2026-12-17: such replies went missing from the panel. Shown
  // now, labelled as either; it does not count as a person on the chat, so the chat
  // stays in "Waiting for a reply" until someone clearly answers.
  const maybeAuto = !!lastIn && sentAt.getTime() - lastIn <= AUTO_REPLY_WINDOW_MS && mayTriggerAutoReply(before, lastIn);

  try {
    // Waplify does not say who sent it. The agent Waplify has the chat assigned to is
    // the person working in Waplify's inbox; our panel owner may be someone else (owner
    // 2026-12-17: replies were labelled with the wrong salesperson). No guess otherwise.
    const staffName = maybeAuto ? 'Waplify' : firstName(conv.waplifyOwnerName) || 'Team';
    const res = await conversations.recordInboxSend(e164, {
      waId: id,
      staffName,
      text: maybeAuto ? INBOX_AUTO_TEXT : INBOX_SEND_TEXT,
      note: maybeAuto ? 'Waplify automatic reply, or a quick reply from the Waplify inbox' : INBOX_SEND_NOTE,
      personOnChat: !maybeAuto,
    }, sentAt);
    if (maybeAuto) return { status: res === 'new' ? 'auto_reply' : 'duplicate' };
    return { status: res === 'new' ? 'recorded' : 'duplicate' };
  } catch (err) {
    Sentry.captureException(err, { tags: { component: 'rexa', step: 'inbox_send' } });
    throw err;
  }
}

export default { noteProviderSend, processProviderSend, INBOX_SEND_JOB };
