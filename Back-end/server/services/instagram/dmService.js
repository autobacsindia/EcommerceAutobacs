/**
 * Instagram direct messages: receive and store.
 *
 *   webhook (middleware/instagramWebhook.js) verifies the signature
 *     → handleDmEvents
 *         message  stored ONCE on the person's chat (keyed by Meta's message id), then
 *                  a follow-up job reads their name and makes / refreshes the lead
 *         echo     something our account sent. A person's reply is stored as a team
 *                  message, so the AI salesman stays quiet. Automatic messages are stored
 *                  as automatic and never count as a person
 *         deleted  the customer unsent it: the text is removed here too
 *
 * With INSTAGRAM_AI_MODE off nothing is read or stored. Message text is never logged.
 */
import conversations from '../../repositories/instagramConversationRepository.js';
import autoDmRepo from '../../repositories/instagramAutoDmRepository.js';
import { readsInstagramDms, greetingTexts } from '../../config/instagramAssistant.js';
import { isWithinSupportHours } from '../../config/supportHours.js';
import { extractDms, chatIdFor } from './dmEvents.js';
import { dmText } from './instagramGraphClient.js';
import { followUpNewDm } from './dmFollowUp.js';

/** Stored on Instagram's own greeting, and how the reply job recognises it. */
export const GREETING_NOTE = 'Instagram automatic greeting';
export const AUTO_REPLY_NOTE = 'Instagram automatic reply';
export const COMMENT_DM_NOTE = 'Automatic reply to their comment';
export const APP_REPLY_NOTE = 'Sent from the Instagram app';
export const APP_MEDIA_TEXT = '[Photo, post or file sent from the Instagram app]';

/** An instant answer to a first message, or one out of hours, is Instagram's automation. */
export const AUTO_REPLY_WINDOW_MS = 15_000;

const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const isGreetingText = (text) => {
  const t = plain(text);
  return !!t && greetingTexts().some((g) => t.startsWith(plain(g)));
};

/**
 * Whose message is this echo?
 * @returns {Promise<{ person: boolean, note: string }>}
 */
async function whoSent(echo, conv) {
  if (isGreetingText(echo.text)) return { person: false, note: GREETING_NOTE };
  if (echo.text) {
    const mine = plain(echo.text);
    const rules = await autoDmRepo.activeRules();
    if (rules.some((r) => plain(dmText(r.message, r.link)) === mine)) return { person: false, note: COMMENT_DM_NOTE };
  }
  // The same rule as the Waplify inbox (services/rexa/inboxSendService.js): a very fast
  // answer mid-conversation in office hours is still a person.
  const before = (conv?.messages || []).filter((m) => m.dir === 'in' && new Date(m.at) <= echo.at);
  const lastIn = before.reduce((max, m) => Math.max(max, new Date(m.at).getTime()), 0);
  const instant = !!lastIn && echo.at.getTime() - lastIn <= AUTO_REPLY_WINDOW_MS;
  if (instant && (before.length <= 1 || !isWithinSupportHours(new Date(lastIn)))) {
    return { person: false, note: AUTO_REPLY_NOTE };
  }
  return { person: true, note: APP_REPLY_NOTE };
}

/** Something our account sent. @returns {Promise<'ours'|'person'|'automatic'|'duplicate'>} */
export async function acceptEcho(echo) {
  const id = chatIdFor(echo.customerId);
  const conv = await conversations.get(id);
  if (conv?.messages?.some((m) => m.dir === 'out' && m.waId === echo.messageId)) return 'ours';
  const { person, note } = await whoSent(echo, conv);
  // A commenter who never wrote to us does not become an open chat.
  if (note === COMMENT_DM_NOTE && !conv) return 'automatic';
  const stored = await conversations.recordInboxSend(id, {
    waId: echo.messageId,
    staffName: person ? 'Team' : 'Instagram',
    text: echo.text || APP_MEDIA_TEXT,
    note,
    personOnChat: person,
    createChat: true,
  }, echo.at);
  if (stored === 'duplicate') return 'duplicate';
  return person ? 'person' : 'automatic';
}

/** A customer's message. @returns {Promise<'new'|'duplicate'>} */
export async function acceptMessage(msg) {
  const id = chatIdFor(msg.customerId);
  const stored = await conversations.recordInbound(id, {
    waId: msg.messageId, text: msg.text, type: msg.type, at: msg.at,
    // Until the AI reply lands, every chat waits for the team.
    awaitTeam: true,
  });
  // Queued again on a duplicate too: if the first delivery was stored but could not be
  // queued, Meta's retry is what gets the lead made. The job is safe to repeat.
  await followUpNewDm(id, msg.messageId);
  return stored;
}

/**
 * Apply every direct-message event in one verified payload, in order. Throws when the
 * database or queue is down: the webhook answers 500 and Meta sends it again, which is
 * safe (each message id is stored once).
 * @returns {Promise<{ messages: number, echoes: number }>}
 */
export async function handleDmEvents(payload, now = new Date()) {
  const done = { messages: 0, echoes: 0 };
  if (!readsInstagramDms()) return done;
  for (const event of extractDms(payload, now)) {
    if (event.kind === 'message') {
      if (await acceptMessage(event) === 'new') done.messages += 1;
    } else if (event.kind === 'echo') {
      await acceptEcho(event);
      done.echoes += 1;
    } else {
      await conversations.removeInbound(chatIdFor(event.customerId), event.messageId);
    }
  }
  return done;
}

export default { handleDmEvents, acceptMessage, acceptEcho };
