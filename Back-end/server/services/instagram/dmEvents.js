import crypto from 'crypto';

/**
 * Pure: the direct-message events in one Instagram webhook payload, as plain data.
 *
 * Meta sends DMs under entry[].messaging[] (comments come under entry[].changes[] and
 * are read by autoDmService.extractComments). Only three things matter here:
 *   message  a customer wrote to us
 *   echo     our account wrote to a customer: a person in the Instagram app, Instagram's
 *            automatic greeting, or our own API send coming back
 *   deleted  the customer unsent a message
 * Read receipts, reactions, tests sent to ourselves and malformed items are dropped.
 */
const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');

/** Instagram user ids are plain digits. Anything else is not used as a key. */
const userId = (v) => (/^\d{1,40}$/.test(str(v, 41)) ? str(v, 41) : '');

/** The chat (and sales lead) key for one Instagram user. */
export const chatIdFor = (igUserId) => `ig:${igUserId}`;
export const igUserIdOf = (chatId) => (/^ig:\d{1,40}$/.test(String(chatId)) ? String(chatId).slice(3) : '');

/**
 * Instagram message ids are long and share a long beginning, so cutting one to fit the
 * 200-character field could make two different messages look the same. A long id is
 * hashed instead.
 */
export function messageKey(mid) {
  const id = typeof mid === 'string' ? mid : '';
  if (!id) return '';
  return id.length <= 190 ? id : `sha256.${crypto.createHash('sha256').update(id).digest('hex')}`;
}

/** Meta sends milliseconds; seconds are tolerated. Unreadable or in the future → now. */
export function eventTime(raw, now = new Date()) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return now;
  const ms = n > 1e12 ? n : n * 1000;
  return ms > now.getTime() ? now : new Date(ms);
}

const ATTACHMENT_TYPES = {
  image: 'image', video: 'video', audio: 'audio', file: 'document', story_mention: 'story_mention',
  share: 'share', ig_reel: 'share', reel: 'share', ig_post: 'share', ig_story: 'share', story: 'share',
};
export const STORY_REPLY_MARK = '[Replying to our Instagram story]';
export const SHARED_MARK = '[Also shared a photo, post or reel]';

/** What the customer sent, as a stored type + text. */
function contentOf(message) {
  const text = str(message.text, 4096).trim();
  const attachment = Array.isArray(message.attachments) ? message.attachments[0] : null;
  if (text) {
    const toStory = !!message.reply_to?.story;
    // A bare emoji on our story is a reaction, not a question.
    if (toStory && !/[\p{L}\p{N}]/u.test(text)) return { type: 'reaction', text };
    return {
      type: 'text',
      text: [toStory ? STORY_REPLY_MARK : '', text, attachment ? SHARED_MARK : ''].filter(Boolean).join('\n'),
    };
  }
  if (attachment) return { type: ATTACHMENT_TYPES[attachment.type] || 'document', text: '' };
  return message.is_unsupported ? { type: 'unsupported', text: '' } : null;
}

/**
 * @returns {{ kind: 'message'|'echo'|'deleted', customerId: string, messageId: string,
 *   type?: string, text?: string, at: Date }[]}
 */
export function extractDms(payload, now = new Date()) {
  const out = [];
  if (payload?.object !== 'instagram') return out;
  for (const entry of Array.isArray(payload.entry) ? payload.entry : []) {
    for (const item of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      const message = item?.message;
      if (!message || typeof message !== 'object' || message.is_self) continue;
      const sender = userId(item.sender?.id);
      const recipient = userId(item.recipient?.id);
      const messageId = messageKey(message.mid);
      if (!sender || !recipient || !messageId || sender === recipient) continue;
      const at = eventTime(item.timestamp, now);
      const isEcho = message.is_echo === true || sender === String(entry.id ?? '');
      if (isEcho) {
        if (message.is_deleted) continue;
        const content = contentOf(message);
        if (content) out.push({ kind: 'echo', customerId: recipient, messageId, ...content, at });
        continue;
      }
      if (message.is_deleted) {
        out.push({ kind: 'deleted', customerId: sender, messageId, at });
        continue;
      }
      const content = contentOf(message);
      if (content) out.push({ kind: 'message', customerId: sender, messageId, ...content, at });
    }
  }
  return out;
}

export default extractDms;
