/**
 * "This WhatsApp chat just changed — refresh it."
 *
 * The panel used to find new customer messages only by polling (open chat every
 * 20 s, chat list every 30 s), so a message showed up 10-15 s late on average and
 * up to 30 s late at worst. Every panel tab already holds one live stream
 * (GET /chat/stream, fed by services/chatEvents.js over Redis pub/sub), so a
 * change rides on that: no new connection, no new service.
 *
 * The event carries only the chat's phone number. The panel then re-reads the
 * chat through the normal REST endpoints, which apply every permission check, and
 * the stream passes the event only to people who may see WhatsApp chats at all
 * (routes/chat.js). A dropped event costs a delay (the panel still polls, more
 * slowly), never a wrong or leaked answer.
 *
 * One customer message causes several writes (store it, mark it, the AI's reply,
 * its status), so changes to one chat are collapsed into one event per
 * DEBOUNCE_MS. Best effort and never throws: whatever caused it is already saved.
 */
import { publishChatEvent } from '../chatEvents.js';

export const WHATSAPP_EVENT = 'whatsapp';
export const DEBOUNCE_MS = Number.parseInt(process.env.WHATSAPP_LIVE_DEBOUNCE_MS, 10) || 300;
/** A burst across many chats (a bulk import) must not grow this without bound. */
export const MAX_PENDING = 500;

const pending = new Map(); // phone -> timer

const cleanPhone = (phone) => (typeof phone === 'string' ? phone.trim().slice(0, 32) : '');

function publishNow(phone) {
  pending.delete(phone);
  try {
    void publishChatEvent({ type: WHATSAPP_EVENT, phone }).catch(() => {});
  } catch { /* never break the write that caused it */ }
}

/** Tell open panel tabs that this chat changed. Collapses bursts per chat. */
export function chatChanged(phone) {
  try {
    const p = cleanPhone(phone);
    if (!p || pending.has(p)) return;
    if (pending.size >= MAX_PENDING) { publishNow(p); return; }
    const timer = setTimeout(() => publishNow(p), DEBOUNCE_MS);
    timer.unref?.();
    pending.set(p, timer);
  } catch { /* never break the write that caused it */ }
}

/**
 * What the stream should send for a raw event, or null.
 * @param {object} event
 * @param {boolean} maySeeChats whether this viewer may see WhatsApp chats at all
 */
export function whatsappEventFor(event, maySeeChats) {
  if (!maySeeChats || !event || event.type !== WHATSAPP_EVENT) return null;
  const phone = cleanPhone(event.phone);
  return phone ? { type: WHATSAPP_EVENT, phone } : null;
}

/** Tests: drop timers without publishing. */
export function _resetLiveChats() {
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
}

export default { chatChanged, whatsappEventFor, WHATSAPP_EVENT };
