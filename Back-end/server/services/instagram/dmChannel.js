/**
 * The AI salesman on Instagram: WhatsApp's reply job (services/rexa/replyService.js) with
 * Instagram's own storage, sending, lead, prompt and tools. There is no second AI loop,
 * and the waits, "a person got there first" gate, price / link check and daily cap are
 * the shared ones.
 *
 * What is different here:
 *   - nobody is verified. Instagram gives a username, never a phone number, so the order
 *     tool does not exist on this channel and order questions go to the team;
 *   - a message holds 1000 bytes, so a long reply is split (never through a link);
 *   - Instagram does not stop a second copy, so only a clear refusal is retried;
 *   - the shop's automatic greeting is not a reply and does not make a chat "started".
 */
import * as Sentry from '@sentry/node';
import * as queues from '../../queue/queues.js';
import conversations from '../../repositories/instagramConversationRepository.js';
import leadSyncService from '../leadSyncService.js';
import { runReply, systemBlocks } from '../rexa/replyService.js';
import { REXA_TOOL_DEFS, runRexaTool } from '../rexa/tools.js';
import { isFirstContact } from '../rexa/greeting.js';
import { instagramPersona } from '../../config/rexaPersona.js';
import { MODEL_HANDOFF_REASONS } from '../../config/whatsappAssistant.js';
import { INSTAGRAM_JOB_PRIORITY, instagramConfig } from '../../config/instagramAutoDm.js';
import {
  instagramAssistantConfig, normHandle, DM_MAX_BYTES, DM_MAX_PARTS, DM_REPLY_JOB,
} from '../../config/instagramAssistant.js';
import { trackOrderUrl } from '../../utils/storefrontUrl.js';
import { igUserIdOf, messageKey } from './dmEvents.js';
import { isAutomaticNote } from './dmNotes.js';
import { sendDirectMessage, InstagramSendError } from './instagramGraphClient.js';
import { jobKey } from './dmFollowUp.js';

const JOB_ATTEMPTS = 5;
const JOB_BACKOFF_MS = 15_000;
/** Problems a person has to fix in Meta or Railway. */
const ALERT_KINDS = new Set(['token', 'permission', 'config']);
/** An echo of our own send arrives within seconds; Meta retries for longer. */
export const INFLIGHT_MATCH_MS = 60 * 60 * 1000;

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);
const bytes = (s) => Buffer.byteLength(s, 'utf8');

// ── sending ─────────────────────────────────────────────────────────────────

/** The longest start of `text` that fits in `max` bytes, cut at the best place there is. */
function cutAt(text, max) {
  let end = 0;
  let size = 0;
  for (const ch of text) {
    size += bytes(ch);
    if (size > max) break;
    end += ch.length;
  }
  const head = text.slice(0, end);
  // A blank line, a line, a sentence, then a word: never inside a word or a link.
  for (const mark of ['\n\n', '\n', '. ', '? ', '! ', '। ', ' ']) {
    const i = head.lastIndexOf(mark);
    if (i > head.length * 0.4) return i + (mark.trim() ? 1 : 0);
  }
  const space = Math.max(head.lastIndexOf(' '), head.lastIndexOf('\n'));
  return space > 0 ? space : end;
}

/** Pure: a reply as the messages Instagram accepts, at most `maxParts` of them. */
export function splitForInstagram(text, { max = DM_MAX_BYTES, maxParts = DM_MAX_PARTS } = {}) {
  const parts = [];
  let rest = String(text ?? '').trim();
  while (rest && parts.length < maxParts) {
    if (bytes(rest) <= max) { parts.push(rest); return parts; }
    const at = cutAt(rest, max);
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return parts;
}

export class InstagramDmError extends Error {
  constructor(message, { transient = false, kind = '' } = {}) {
    super(message);
    this.name = 'InstagramDmError';
    this.transient = transient;
    this.kind = kind;
  }
}

/**
 * Send a reply, in parts when it is long. The text is noted first and the ids after, so
 * Instagram's echo of it is never taken for a person's reply.
 * @returns {Promise<{ messageId: string, note?: string }>}
 * @throws {InstagramDmError} when nothing went out for sure (`transient` = safe to retry)
 */
export async function sendDm(chatId, text, fetchImpl) {
  const parts = splitForInstagram(text);
  await conversations.noteInflight(chatId, parts);
  const ids = [];
  try {
    for (const part of parts) {
      const { messageId } = await sendDirectMessage(
        { igUserId: igUserIdOf(chatId), text: part },
        { ...(fetchImpl ? { fetchImpl } : {}) },
      );
      ids.push(messageKey(messageId));
    }
  } catch (err) {
    if (!(err instanceof InstagramSendError)) throw err;
    if (ALERT_KINDS.has(err.kind)) Sentry.captureException(err, { tags: { component: 'instagram-dm', step: 'send', kind: err.kind } });
    if (!ids.length) throw new InstagramDmError(err.reason, { transient: err.retryable, kind: err.kind });
    // Part of it is with the customer: never start again from the top.
    await remember(chatId, ids);
    await conversations.flagNeedsHuman(chatId);
    return { messageId: ids[ids.length - 1], note: `Only the first ${ids.length} of ${parts.length} parts went out. ${err.reason}` };
  }
  await remember(chatId, ids);
  return { messageId: ids[ids.length - 1] };
}

/** The message is already with the customer: a database hiccup must not look like a failed send. */
async function remember(chatId, ids) {
  await conversations.rememberSent(chatId, ids.filter(Boolean))
    .catch((err) => console.error('[InstagramDM] Sent, but the message id could not be saved:', err.message));
}

// ── what the AI may look up ─────────────────────────────────────────────────

/** Catalogue and hand-over only: no order tool, whatever the customer claims. */
export const INSTAGRAM_TOOL_DEFS = Object.freeze(
  REXA_TOOL_DEFS.filter((t) => t.name !== 'my_orders').map((t) => (t.name !== 'hand_to_team' ? t : {
    ...t,
    description: `${t.description} For any question about an order (where it is, tracking, changes), use reason order_help.`,
    input_schema: {
      ...t.input_schema,
      properties: { ...t.input_schema.properties, reason: { type: 'string', enum: [...MODEL_HANDOFF_REASONS, 'order_help'] } },
    },
  })),
);

// "Your order has been shipped" said as a fact. "Once your order is dispatched, …" is fine.
const ORDER_CLAIM = /(?<!\b(?:once|when|after|if|until|before)\s)\byour (?:order|parcel|package|shipment)\b[^.?!\n]{0,40}?\b(?:has|have|is|was|got)\s+(?:been |now |already |just )*(?:shipped|dispatched|delivered|packed|confirmed|cancelled|canceled|returned|out for delivery|on (?:its|the) way)\b/i;

/** The AI sees no order here, so any order status it states is made up. */
export function checkOrderClaim(draft) {
  return ORDER_CLAIM.test(String(draft ?? '')) ? { ok: false, problem: 'order', detail: 'says something about an order, which cannot be checked on Instagram' } : null;
}

// ── the channel ─────────────────────────────────────────────────────────────

/** Is this reply really sent, or only drafted for staff? */
export function dmDeliveryPlan(config, chatId, conv) {
  const listed = config.allowlist.has(igUserIdOf(chatId)) || (!!conv?.username && config.allowlist.has(normHandle(conv.username)));
  if (config.mode !== 'live' && !(config.mode === 'allowlist' && listed)) return { send: false, why: 'draft only (shadow)' };
  if (!instagramConfig().accessToken) return { send: false, why: 'draft only: Instagram is not connected (no access token)' };
  return { send: true };
}

/** The persona, with the real Track Order page in the approved order reply. */
function persona(now) {
  const link = trackOrderUrl();
  const line = 'If you have the courier tracking number, you can also track it on our website: [track order link]';
  return link ? instagramPersona(now).replace('[track order link]', link) : instagramPersona(now).replace(` ${line}`, '');
}

const FIRST_CONTACT_NOTE = 'This is the customer\'s first message. Our automatic Instagram greeting has already greeted them, so do not greet, welcome or introduce yourself. Start straight with the answer.';

/** Book the reply job. THROWS when the queue refuses, so Meta delivers the event again. */
export async function enqueueDmReply(chatId, messageId, delayMs = 0, suffix = '') {
  if (!queueConfigured()) return;
  await queues.getNotificationsQueue().add(DM_REPLY_JOB, { chatId }, {
    jobId: `ig-reply|${jobKey(messageId)}${suffix ? `|${suffix}` : ''}`,
    priority: INSTAGRAM_JOB_PRIORITY,
    ...(delayMs > 0 ? { delay: delayMs } : {}),
    attempts: JOB_ATTEMPTS,
    backoff: { type: 'fixed', delay: JOB_BACKOFF_MS },
  });
}

export const instagramChannel = Object.freeze({
  name: 'Instagram',
  conversations,
  config: instagramAssistantConfig,
  deliveryPlan: dmDeliveryPlan,
  send: (chatId, _conv, text, _plan, fetchImpl) => sendDm(chatId, text, fetchImpl),
  SendError: InstagramDmError,
  createLead: async (chatId, conv, { reason, summary }) => (await leadSyncService.upsertFromInstagramDm({
    igUserId: igUserIdOf(chatId), username: conv.username, name: conv.contactName, reason, summary,
  })).lead,
  enqueue: enqueueDmReply,
  isOptedOut: async () => false, // STOP pauses the chat instead (dmService.acceptMessage)
  isFirstContact: (conv, ids) => isFirstContact({ messages: (conv.messages || []).filter((m) => !isAutomaticNote(m)) }, ids),
  systemBlocks: (config, about) => systemBlocks(config, about, { persona: persona(about.now), firstContactNote: FIRST_CONTACT_NOTE }),
  tools: INSTAGRAM_TOOL_DEFS,
  runTool: (name, input, ctx) => runRexaTool(name, input, ctx, INSTAGRAM_TOOL_DEFS),
  toolLinks: () => [trackOrderUrl()].filter(Boolean),
  checkDraft: checkOrderClaim,
  waitingReasons: [...MODEL_HANDOFF_REASONS, 'order_help'],
  usageKind: 'instagram',
  notes: Object.freeze({
    window: 'Too late for an automatic reply (Instagram 24-hour rule). Please answer this customer in the Instagram app.',
    greetingOnly: 'Instagram\'s automatic greeting covers this. No AI reply.',
  }),
});

/** The worker: answer every unanswered message on one Instagram chat. */
export const processDmReply = ({ chatId }, opts = {}) => runReply(instagramChannel, chatId, opts);

export default { processDmReply, enqueueDmReply, sendDm, splitForInstagram };
