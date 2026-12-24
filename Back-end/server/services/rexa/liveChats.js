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
/** The same for an Instagram chat; the event carries Instagram's own id of the customer. */
export const INSTAGRAM_EVENT = 'instagram_chat';
export const DEBOUNCE_MS = Number.parseInt(process.env.WHATSAPP_LIVE_DEBOUNCE_MS, 10) || 300;
/** A burst across many chats (a bulk import) must not grow this without bound. */
export const MAX_PENDING = 500;

const pending = new Map(); // `type|chat` -> timer

const cleanPhone = (phone) => (typeof phone === 'string' ? phone.trim().slice(0, 32) : '');

function publishNow(key, event) {
  pending.delete(key);
  try {
    void publishChatEvent(event).catch(() => {});
  } catch { /* never break the write that caused it */ }
}

function changed(event, id) {
  try {
    const key = `${event.type}|${id}`;
    if (!id || pending.has(key)) return;
    if (pending.size >= MAX_PENDING) { publishNow(key, event); return; }
    const timer = setTimeout(() => publishNow(key, event), DEBOUNCE_MS);
    timer.unref?.();
    pending.set(key, timer);
  } catch { /* never break the write that caused it */ }
}

/** Tell open panel tabs that this chat changed. Collapses bursts per chat. */
export function chatChanged(phone) {
  const p = cleanPhone(phone);
  changed({ type: WHATSAPP_EVENT, phone: p }, p);
}

/** The same for an Instagram chat (`ig:<id>`). */
export function instagramChatChanged(chatId) {
  const id = cleanPhone(String(chatId ?? '').replace(/^ig:/, ''));
  changed({ type: INSTAGRAM_EVENT, id }, id);
}

/**
 * What the stream should send for a raw event, or null.
 * @param {object} event
 * @param {boolean} maySeeChats whether this viewer may see WhatsApp chats at all
 */
export function whatsappEventFor(event, maySeeChats) {
  if (!maySeeChats || !event) return null;
  if (event.type === INSTAGRAM_EVENT) {
    const id = cleanPhone(event.id);
    return id ? { type: INSTAGRAM_EVENT, id } : null;
  }
  if (event.type !== WHATSAPP_EVENT) return null;
  const phone = cleanPhone(event.phone);
  return phone ? { type: WHATSAPP_EVENT, phone } : null;
}

/** Tests: drop timers without publishing. */
export function _resetLiveChats() {
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
}

export default { chatChanged, whatsappEventFor, WHATSAPP_EVENT };
