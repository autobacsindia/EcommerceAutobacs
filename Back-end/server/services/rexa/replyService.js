import * as Sentry from '@sentry/node';
import * as queues from '../../queue/queues.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import leadSyncService from '../leadSyncService.js';
import { toE164India } from '../../utils/identity.js';
import { storefrontOrigin } from '../../utils/storefrontUrl.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { isWithinSupportHours } from '../../config/supportHours.js';
import {
  assistantConfig, deliveryFor,
  SOFT_HANDOFF_REASONS, MODEL_HANDOFF_REASONS, CUSTOMER_WINDOW_MS,
} from '../../config/whatsappAssistant.js';
import { isSmallTalk, isNudge, stillWaiting, waitingNote, WAITING_NOTE, WAITING_NOTE_GAP_MS } from './smallTalk.js';
import { personaFor, storeFacts, FIXED_REPLIES } from '../../config/rexaPersona.js';
import { backText, teamDayLines } from '../../config/teamDays.js';
import { runLoop, SprocketError } from '../sprocket/claudeLoop.js';
import { takeDailyMessage, budgetExhausted, recordUsage } from '../sprocket/limits.js';
import { sendText } from '../whatsapp/provider.js';
import { WhatsAppSendError } from '../whatsapp/whatsappClient.js';
import { isOptedOut } from '../whatsapp/optOutService.js';
import { REXA_TOOL_DEFS, runRexaTool, newToolContext } from './tools.js';
import { checkReply, tidyReply, dropRepeats, linksIn } from './guard.js';
import { isGreetingOnly, isFirstContact, dropOpeningGreeting } from './greeting.js';
import { baseWaitMs, aiReplyDue, pauseEndsAt, humanOnChat, splitByTeamReply } from './handoverTiming.js';
import { noReplyNeeded, modelMayStaySilent, NO_REPLY_NOTE, CHECK_REPLY_NOTE } from './noReplyNeeded.js';
import { inboundText } from './inboundText.js';
import { buildTurns, customerWords, isCallPermissionTap } from './chatHistory.js';

export { isCallPermissionTap };
export { baseWaitMs, aiReplyDue, pauseEndsAt, humanOnChat };

/**
 * Rexa — replies to customers on WhatsApp.
 *
 *   Waplify webhook (message.received)
 *     → acceptInbound: store the message ONCE (keyed by Waplify's message id), queue a job, 200
 *     → job `reply-customer-whatsapp` → processReply:
 *         take the per-number lease → gather every unanswered message → checks (STOP,
 *         paused, daily cap, monthly budget) → Sprocket's Claude loop with the customer
 *         tools → price/link check → send through the Waplify door (or only draft it)
 *
 * What must hold, whatever the customer types:
 *   - one reply per customer message, at most. The inbound id is claimed in one atomic
 *     write; the messages are marked answered BEFORE the send, so a crash or a retry
 *     can lose a reply but can never send it twice.
 *   - a price or link no lookup returned is never sent (guard.js) — a person takes over.
 *   - the assistant only reads, and only for the number that wrote in (tools.js).
 *   - shadow mode sends nothing and changes nothing outside this chat's own record.
 *
 * Never logs message text — only counts and outcomes.
 *
 * Instagram uses this same job (services/instagram/dmChannel.js). What differs between
 * the two is one `channel` object: where chats are stored, how a message is sent, the
 * lead, the prompt and the tools. `whatsappChannel` below is WhatsApp's.
 */

export const REPLY_JOB = 'reply-customer-whatsapp';
const JOB_ATTEMPTS = 5;
const JOB_BACKOFF_MS = 8000;

/** Thrown so BullMQ tries the job again shortly; nothing is wrong with the message. */
export class RetryLater extends Error {
  constructor(reason) {
    super(`Rexa will retry: ${reason}`);
    this.name = 'RetryLater';
    this.reason = reason;
  }
}

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);
const tail = (phone) => `…${String(phone).slice(-4)}`;

// ── webhook side ────────────────────────────────────────────────────────────

/**
 * Called by the Waplify webhook for every inbound customer message that is not a bare
 * STOP / START. Cheap on purpose (one upsert, one queue add): the webhook must answer
 * inside Waplify's 5-second timeout.
 *
 * A webhook retry stores nothing new, but the job is queued again all the same — if the
 * first delivery stored the message and then failed to queue it, the retry is what gets
 * it answered. The job itself is the once-only gate.
 *
 * @param {object} msg - Waplify's `message` object
 * @returns {Promise<'ignored'|'new'|'duplicate'>}
 */
export async function acceptInbound(msg, now = new Date()) {
  const config = assistantConfig(toE164India);
  const phone = toE164India(msg?.contact_phone);
  const waId = String(msg?.message_id || '').slice(0, 200);
  if (!phone || !waId) return 'ignored';

  const outcome = await conversations.recordInbound(phone, {
    waId,
    // A location / contact card / button tap: something a person can read (inboundText.js).
    text: inboundText(msg),
    type: String(msg.message_type || 'text').slice(0, 20),
    name: typeof msg.contact_name === 'string' ? msg.contact_name : '',
    at: now,
    // Nobody automatic answers it: flag the chat as waiting for the team.
    awaitTeam: config.mode === 'off' || !ANSWERING_STYLES.has(config.style),
    // A photo / voice note / file: Waplify's link, so the panel can show it.
    media: typeof msg.media_url === 'string' && /^https:\/\//i.test(msg.media_url)
      ? { url: msg.media_url, mime: typeof msg.mime_type === 'string' ? msg.mime_type : '', filename: typeof msg.filename === 'string' ? msg.filename : '' }
      : null,
  });
  // Stored whatever the assistant's mode: the sales panel is where people read and
  // answer these chats. Only the automatic reply waits on AI_REPLY_MODE — and with
  // AI_REPLY_STYLE=first_reply (the default) the webhook books Sprocket's ONE welcome
  // reply instead (services/rexa/firstReplyService.js); Rexa stays quiet.
  if (config.mode !== 'off' && config.style === 'every_message') enqueueReply(phone, waId, config.debounceMs);
  // salesman: the job runs when the wait for a person is over (3 min in office hours,
  // 30 s after). answer() re-checks everything then, and waits longer if a salesperson
  // is on the chat. A burst of messages: each queues a job; the first job that finds
  // the wait over answers them all, the rest find nothing pending.
  if (config.mode !== 'off' && config.style === 'salesman') {
    enqueueReply(phone, waId, baseWaitMs(config, now) + config.debounceMs);
  }
  return outcome;
}

/**
 * A bare STOP / START (services/whatsapp/optOutService.js) shown on the chat, so staff
 * see why they can no longer reply (owner 2026-12-17: it was silently dropped). Never
 * answered, never "waiting for a reply". Once per message id, like every inbound.
 * @param {'opted-out'|'opted-in'} change
 */
export async function recordOptChange(msg, change, now = new Date()) {
  const phone = toE164India(msg?.contact_phone);
  const waId = String(msg?.message_id || '').slice(0, 200);
  if (!phone || !waId || (change !== 'opted-out' && change !== 'opted-in')) return 'ignored';
  return conversations.recordInbound(phone, {
    waId,
    text: typeof msg.content === 'string' ? msg.content : '',
    type: change === 'opted-out' ? 'opt_out' : 'opt_in',
    name: typeof msg.contact_name === 'string' ? msg.contact_name : '',
    at: now,
  });
}

/** Styles in which Rexa's per-message job answers (first_reply is Sprocket's job). */
const ANSWERING_STYLES = new Set(['every_message', 'salesman']);

/** Fire-and-forget: a queue outage must not fail the webhook (Waplify would retry forever). */
export function enqueueReply(phone, waId, delayMs = 0, suffix = '') {
  if (!queueConfigured()) return null;
  // BullMQ refuses ':' in a custom job id. Same message → same job → queued once.
  const jobId = `rexa|${waId.replace(/[^A-Za-z0-9._=-]/g, '_')}${suffix ? `|${suffix}` : ''}`;
  try {
    return queues.getNotificationsQueue()
      .add(REPLY_JOB, { phone, waId }, {
        jobId,
        ...(delayMs > 0 ? { delay: delayMs } : {}),
        attempts: JOB_ATTEMPTS,
        backoff: { type: 'fixed', delay: JOB_BACKOFF_MS },
      })
      .catch((err) => console.error(`[Rexa] Failed to queue a reply for ${tail(phone)}:`, err.message));
  } catch (err) {
    console.error(`[Rexa] Failed to queue a reply for ${tail(phone)}:`, err.message);
    return null;
  }
}

// ── prompt ──────────────────────────────────────────────────────────────────

const IST_DATE = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});

/**
 * Stable block first (cached): persona + store facts. Then what changes per reply.
 * The customer's WhatsApp display name is deliberately NOT here: they choose it, and
 * the system prompt is no place for text a stranger controls.
 */
export function systemBlocks(config, { teamOpen, now = new Date(), firstContact = false, salesperson = '', discountAsked = false }, { persona = personaFor(config.assistantName, config.style, now), firstContactNote = FIRST_CONTACT_NOTE } = {}) {
  const origin = storefrontOrigin();
  return [
    { type: 'text', text: `${persona}\n\n${storeFacts(now)}`, cache_control: { type: 'ephemeral' } },
    {
      type: 'text',
      text: [
        `Today is ${IST_DATE.format(now)} (India time).`,
        ...teamDayLines(teamOpen, now),
        origin ? `The website is ${origin}` : 'The website address is unavailable right now. Do not write any link.',
        ...(firstContact ? [firstContactNote] : []),
        ...(salesperson ? [salespersonNote(salesperson)] : []),
        ...(discountAsked ? [DISCOUNT_ASKED_NOTE] : []),
      ].join('\n'),
    },
  ];
}

/**
 * The customer's salesperson, by first name (staff data, never customer text). Live
 * 2026-12-15: "Hi Abhineet" got "I'm not Abhineet. This is the team's assistant".
 */
export const salespersonNote = (name) => `This customer's salesperson is ${name}. If the customer greets or asks for ${name} by name (any spelling), do not say you are not ${name}, do not correct the spelling and do not bring up that you are an assistant. Say ${name} will reply here soon, then help with what they asked.`;
const firstNameOf = (name) => {
  const w = String(name || '').trim().split(/\s+/)[0] || '';
  return /^[A-Za-z][A-Za-z.'-]{1,30}$/.test(w) ? w[0].toUpperCase() + w.slice(1) : '';
};

/** The customer asked for a discount earlier in this chat; the AI is back on it (owner 2026-12-21). */
export const DISCOUNT_ASKED_NOTE = 'This customer asked for a discount earlier and our sales team has that request. Do not bring it up, and never repeat, confirm, explain or comment on any price, discount or offer the team wrote in this chat: prices come only from the product tool. If the newest message is about a discount, a better price, the team\'s offer, or how much the product they wanted the discount on costs, hand over again with reason discount and do not state its price, so you never contradict the salesperson. If a message since then shows a complaint, a refund, a return, a cancellation or a payment problem, hand over with that reason. If they no longer want it or bought it elsewhere, take it kindly in one line and do not hand over. Otherwise help as usual.';
export const TEAM_HANDLED_MARK = '[Everything above is already answered or is with our sales team. Answer only what the customer wrote below.]';

/** salesman: Waplify's welcome already greeted this customer — no second greeting. */
export const FIRST_CONTACT_NOTE = 'This is the customer\'s first message. Our WhatsApp welcome message has already greeted them, so do not greet, welcome or introduce yourself. Start straight with the answer.';
export const GREETING_ONLY_NOTE = 'Waplify\'s welcome covers this. No AI reply.';

/** An "allow calls" tap stays on the chat for the panel; the assistant never answers it. */
export const CALL_PERMISSION_NOTE = 'Customer allowed WhatsApp calls. No reply needed.';

const MEDIA_NOTE = `[The customer also sent a photo, voice note or file. You cannot see it and must not ask for another. Answer their text. If the file seems to matter, say: "${FIXED_REPLIES.mediaOpen}"]`;

/** Stored chat → API messages (services/rexa/chatHistory.js). */
export const buildMessages = (history, pending, { teamHandled = false } = {}) => buildTurns(history, pending, {
  handledMark: teamHandled ? TEAM_HANDLED_MARK : '', mediaNote: MEDIA_NOTE,
});

// ── delivery ────────────────────────────────────────────────────────────────

/**
 * Is this reply really sent? Only when the assistant's own mode says so AND the
 * WhatsApp channel itself is live on Waplify (and, while WHATSAPP_TEST_RECIPIENTS is
 * set, only to those numbers). Anything else is a draft for staff.
 */
export function deliveryPlan(config, phone) {
  if (deliveryFor(config, phone) !== 'send') return { send: false, why: 'draft only (shadow)' };
  const channel = getWhatsAppConfig(toE164India);
  if (!channel || channel.mode !== 'live' || channel.provider !== 'waplify' || !channel.apiKey) {
    return { send: false, why: 'draft only: the WhatsApp channel is not live on Waplify' };
  }
  if (channel.testRecipients && !channel.testRecipients.has(phone)) {
    return { send: false, why: 'draft only: number not in WHATSAPP_TEST_RECIPIENTS' };
  }
  return { send: true, channel };
}

/**
 * Put the customer on the leads sheet and tell the team. A soft hand-over (a product
 * check) leaves the assistant on; every other reason pauses it on this chat.
 */
async function handOver(channel, phone, conv, { reason, summary }) {
  const { conversations } = channel;
  let lead = null;
  try {
    lead = await channel.createLead(phone, conv, { reason, summary });
  } catch (err) {
    // The pause matters more than the lead: staff still see the chat in the panel.
    console.error(`[Rexa] Could not create the lead for ${tail(phone)}:`, err.message);
    Sentry.captureException(err, { tags: { component: 'rexa', step: 'lead' } });
  }
  if (SOFT_HANDOFF_REASONS.includes(reason)) {
    await conversations.flagForTeam(phone, { reason, summary, lead: lead?._id || null });
    return;
  }
  await conversations.pause(phone, { reason, summary, lead: lead?._id || null });
}

/**
 * Deliver one reply (or draft it), then hand over if asked.
 * The inbound messages are marked answered BEFORE the send — see the header.
 */
async function deliver(channel, phone, conv, ids, { text, by, handoff, tools }, plan, { finalAttempt, fetchImpl, since }) {
  const { conversations } = channel;
  if (!plan.send) {
    await conversations.markInbound(phone, ids, 'answered', plan.why);
    await conversations.appendOutbound(phone, {
      by, text, state: 'shadow', tools,
      note: handoff ? `Not sent. Would hand over to the team: ${handoff.reason.replace(/_/g, ' ')}` : 'Not sent (draft)',
    });
    return { status: 'shadow', handoff: handoff?.reason || null };
  }

  // A person may have replied from the panel (or paused the chat) while the model was
  // writing: the assistant never talks over them. One atomic check-and-mark.
  if (!(await conversations.commitAiReply(phone, ids, since))) {
    await conversations.markInbound(phone, ids, 'skipped', 'A person replied from the panel. No automatic reply.');
    return { status: 'paused' };
  }
  try {
    const { messageId, note } = await channel.send(phone, conv, text, plan, fetchImpl);
    await conversations.appendOutbound(phone, { by, text, state: 'sent', waId: messageId, note, tools });
  } catch (err) {
    if (!(err instanceof channel.SendError)) throw err;
    if (err.transient && !finalAttempt) {
      await conversations.markInbound(phone, ids, 'pending');
      throw new RetryLater(`${channel.name} provider busy`);
    }
    console.error(`[Rexa] Reply to ${tail(phone)} was not sent: ${err.message}`);
    await conversations.appendOutbound(phone, { by, text, state: 'failed', note: err.message, tools });
    await conversations.flagNeedsHuman(phone);
    if (handoff) await handOver(channel, phone, conv, handoff);
    return { status: 'send_failed', handoff: handoff?.reason || null };
  }
  if (handoff) await handOver(channel, phone, conv, handoff);
  return { status: 'sent', handoff: handoff?.reason || null };
}

// ── the job ─────────────────────────────────────────────────────────────────

/**
 * Answer every unanswered message from one number. Idempotent: a second run for the
 * same message finds nothing pending and does nothing.
 *
 * @param {{ phone: string }} data
 * @param {{ finalAttempt?: boolean, now?: Date, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<{ status: string, handoff?: string|null }>}
 * @throws {RetryLater} when another job is replying to this number, or a transient failure
 */
export const processReply = ({ phone }, opts = {}) => runReply(whatsappChannel, phone, opts);

/** WhatsApp, through Waplify. services/instagram/dmChannel.js is the other channel. */
const whatsappChannel = Object.freeze({
  name: 'WhatsApp',
  conversations,
  config: () => assistantConfig(toE164India),
  deliveryPlan,
  /** @returns {Promise<{ messageId: string, note?: string }>} throws SendError ({ transient, message }). */
  send: (phone, conv, text, plan, fetchImpl) => sendText({ to: phone, text, contactName: conv.contactName }, plan.channel, fetchImpl),
  SendError: WhatsAppSendError,
  createLead: (phone, conv, { reason, summary }) => leadSyncService.upsertFromWhatsAppChat({ phone, name: conv.contactName, reason, summary }),
  enqueue: enqueueReply,
  isOptedOut,
  isFirstContact,
  systemBlocks,
  tools: REXA_TOOL_DEFS,
  runTool: runRexaTool,
  toolLinks: () => [],
  checkDraft: () => null,
  waitingReasons: MODEL_HANDOFF_REASONS,
  usageKind: 'whatsapp',
  notes: Object.freeze({
    window: 'Too late for an automatic reply (WhatsApp 24-hour window). Please answer this customer.',
    greetingOnly: GREETING_ONLY_NOTE,
  }),
});

/** The reply job for one chat on one channel. `phone` is the chat's id. */
export async function runReply(channel, phone, { finalAttempt = false, now = new Date(), fetchImpl } = {}) {
  const { conversations } = channel;
  const config = channel.config();
  if (config.mode === 'off') return { status: 'off' };
  // first_reply: a Rexa job queued before the switch must not reply on top of Sprocket.
  if (!ANSWERING_STYLES.has(config.style)) return { status: 'off' };

  const conv = await conversations.acquireLease(phone, now);
  if (!conv) {
    const existing = await conversations.get(phone);
    const waiting = existing?.messages?.some((m) => m.dir === 'in' && m.state === 'pending');
    if (!waiting) return { status: 'nothing' };
    if (finalAttempt) return { status: 'busy' }; // the job holding the lease answers it
    throw new RetryLater('another reply to this number is being written');
  }

  const pending = conv.messages.filter((m) => m.dir === 'in' && m.state === 'pending');
  const ids = pending.map((m) => m.waId).filter(Boolean);
  try {
    if (pending.length === 0) return { status: 'nothing' };
    return await answer(channel, phone, conv, pending, ids, config, { finalAttempt, now, fetchImpl });
  } catch (err) {
    if (!finalAttempt) throw err; // BullMQ tries again; the messages are still pending
    // Out of attempts: say so on the chat, so a person sees an unanswered customer.
    console.error(`[Rexa] Gave up on a reply to ${tail(phone)}: ${err.message}`);
    if (!(err instanceof RetryLater)) Sentry.captureException(err, { tags: { component: 'rexa', step: 'reply' } });
    await conversations.markInbound(phone, ids, 'failed', 'The assistant could not reply. Please answer this customer.');
    await conversations.flagNeedsHuman(phone);
    return { status: 'failed' };
  } finally {
    await conversations.releaseLease(phone).catch(() => {});
  }
}


/**
 * Did the salesperson have this chat before the customer wrote? Waplify gives a reopened
 * chat to whoever is next, often for a few minutes only: that name is not promised.
 */
const OWNER_SETTLED_MS = 60 * 1000;
function ownerSettled(conv, pending) {
  if (!conv.ownerAssignedAt) return true;
  const first = Math.min(...pending.map((m) => new Date(m.at).getTime()));
  return new Date(conv.ownerAssignedAt).getTime() <= first - OWNER_SETTLED_MS;
}

/**
 * A chat the AI handed to the team, still waiting for them: "Bro?", "Bruh!!", "any
 * update" get one short fixed line (services/rexa/smallTalk.js), not silence.
 * Only after the AI's OWN hand-over, only before any team reply, only when every new
 * message is small talk, and at most one note per WAITING_NOTE_GAP_MS.
 * @returns {Promise<object|null>} null: not for us, fall through to the normal skip.
 */
async function smallTalkWhileWaiting(channel, phone, conv, pending, ids, config, { now, fetchImpl }) {
  const { conversations } = channel;
  const handoff = conv.handoff || {};
  if (!channel.waitingReasons.includes(handoff.reason) || !handoff.at) return null;
  if (!pending.every((m) => m.type === 'text' && isSmallTalk(m.text))) return null;
  // Closed since, or nobody is asking where we are: nothing to say.
  if (!stillWaiting(conv, handoff.at) || !pending.some((m) => isNudge(m.text))) return null;
  const plan = channel.deliveryPlan(config, phone, conv);
  if (!plan.send) return null;
  if (!(await conversations.commitWaitingNote(phone, ids, { handoffAt: handoff.at, gapMs: WAITING_NOTE_GAP_MS, note: WAITING_NOTE }, now))) return null;

  const text = waitingNote({
    name: ownerSettled(conv, pending) ? firstNameOf(conv.ownerName || conv.waplifyOwnerName) : '',
    teamOpen: isWithinSupportHours(now),
    hours: backText(now),
  });
  try {
    const { messageId } = await channel.send(phone, conv, text, plan, fetchImpl);
    await conversations.appendOutbound(phone, { by: 'system', text, state: 'sent', waId: messageId, note: WAITING_NOTE }, now);
    return { status: 'waiting_note' };
  } catch (err) {
    if (!(err instanceof channel.SendError)) throw err;
    // Not worth a retry: the team is already flagged for this chat.
    await conversations.appendOutbound(phone, { by: 'system', text, state: 'failed', note: `${WAITING_NOTE}: ${err.message}` }, now);
    return { status: 'send_failed' };
  }
}

/** The chat without the messages still to answer. */
const before = (conv) => conv.messages.filter((m) => !(m.dir === 'in' && m.state === 'pending'));

async function answer(channel, phone, conv, pending, ids, config, { finalAttempt, now, fetchImpl }) {
  const { conversations } = channel;
  // "Allowed calls" taps get no reply. Mixed with real messages, only the real ones go on.
  const taps = pending.filter(isCallPermissionTap);
  if (taps.length) {
    const tapIds = taps.map((m) => m.waId).filter(Boolean);
    await conversations.markInbound(phone, tapIds, 'skipped', CALL_PERMISSION_NOTE);
    pending = pending.filter((m) => !isCallPermissionTap(m));
    ids = pending.map((m) => m.waId).filter(Boolean);
    if (pending.length === 0) return { status: 'call_permission' };
  }
  // STOP is respected: an opted-out number gets nothing from us, the assistant included.
  if (await channel.isOptedOut(phone)) {
    await conversations.markInbound(phone, ids, 'skipped', 'This customer replied STOP. No automatic reply.');
    await conversations.flagNeedsHuman(phone);
    return { status: 'opted_out' };
  }
  // A person's pause has run out (no team message for AI_PAUSE_RESUME_HOURS): the chat
  // is the AI's again. One atomic write, so two jobs cannot both resume it.
  if (conv.paused && config.style === 'salesman') {
    const ends = pauseEndsAt(conv, config);
    if (ends !== null && now.getTime() >= ends && await conversations.autoResume(phone, conv.handoff.at, conv.handoff.reason)) {
      conv = { ...conv, paused: false };
    }
  }
  // A person is handling this chat.
  if (conv.paused) {
    const note = await smallTalkWhileWaiting(channel, phone, conv, pending, ids, config, { now, fetchImpl });
    if (note) return note;
    // "Ok" to what we last said: nobody is waiting because of it. The "waiting" flag stays
    // as it is, so a hand-over the team still owes an answer to keeps showing.
    if (noReplyNeeded(before(conv), pending) === 'closed') {
      await conversations.markInbound(phone, ids, 'skipped', NO_REPLY_NOTE);
      return { status: 'no_reply' };
    }
    await conversations.markInbound(phone, ids, 'skipped', 'Assistant paused. A person is handling this chat.');
    await conversations.flagNeedsHuman(phone);
    return { status: 'paused' };
  }

  // salesman: a salesperson on this chat wins.
  if (config.style === 'salesman') {
    // Their reply answers what came before it; a later customer message is still open.
    const { answered, open } = splitByTeamReply(conv, pending);
    if (answered.length) {
      const { name } = humanOnChat(conv, new Date(answered[0].at), config, now);
      const answeredIds = answered.map((m) => m.waId).filter(Boolean);
      await conversations.markInbound(phone, answeredIds, 'skipped', `${name} replied. No automatic reply.`);
      if (!open.length) return { status: 'staff_replied' };
      const done = new Set(answered);
      conv = { ...conv, messages: conv.messages.map((m) => (done.has(m) ? { ...m, state: 'skipped' } : m)) };
      pending = open;
      ids = pending.map((m) => m.waId).filter(Boolean);
    }
  }
  // The customer only acknowledged: silence (noReplyNeeded.js). The chat is stored and the
  // lead was refreshed on arrival; the "waiting" flag stays as it is. If the team wrote
  // last in an app that hides the words, only they can tell, so the chat is flagged.
  const quiet = noReplyNeeded(before(conv), pending);
  if (quiet) {
    await conversations.markInbound(phone, ids, 'skipped', quiet === 'closed' ? NO_REPLY_NOTE : CHECK_REPLY_NOTE);
    if (quiet === 'unknown') await conversations.flagNeedsHuman(phone);
    return { status: 'no_reply' };
  }
  const since = new Date(Math.min(...pending.map((m) => new Date(m.at).getTime())));
  if (config.style === 'salesman') {
    const newest = pending[pending.length - 1];
    // WhatsApp's 24-hour rule: too late for a free-form reply (e.g. after a queue outage).
    if (now.getTime() - new Date(newest.at).getTime() > CUSTOMER_WINDOW_MS) {
      await conversations.markInbound(phone, ids, 'skipped', channel.notes.window);
      await conversations.flagNeedsHuman(phone);
      return { status: 'window_closed' };
    }
    // Give the team time to answer first: the wait, or the longer grace when a
    // salesperson is on the chat. Too early → come back when it is over.
    const due = aiReplyDue(conv, pending, config, now);
    if (due && now.getTime() < due.due) {
      await channel.enqueue(phone, newest.waId, due.due - now.getTime() + 1000, `w${due.due}`);
      return { status: due.why === 'grace' ? 'human_active' : 'waiting', dueAt: new Date(due.due) };
    }
  }

  // salesman: Waplify's welcome answers a chat's first message. A bare "Hi" gets nothing
  // more from us; a real question is answered, without a second greeting.
  const firstContact = config.style === 'salesman' && channel.isFirstContact(conv, ids);
  if (firstContact && pending.every((m) => m.type === 'text' && isGreetingOnly(m.text))) {
    await conversations.markInbound(phone, ids, 'skipped', channel.notes.greetingOnly);
    return { status: 'greeting_only' };
  }

  const plan = channel.deliveryPlan(config, phone, conv);
  const teamOpen = isWithinSupportHours(now);
  const opts = { finalAttempt, fetchImpl, since };
  const fixed = (key, reason, summary) => deliver(channel, phone, conv, ids, {
    by: 'system',
    text: FIXED_REPLIES[`${key}${teamOpen ? 'Open' : 'Closed'}`].replace('{when}', backText(now)),
    handoff: { reason, summary },
  }, plan, opts);

  // Only photos / voice notes / files with no words on them: nothing for the model to read.
  if (!pending.some(customerWords)) {
    return fixed('media', 'media', 'Sent a photo, voice note or file with no text.');
  }

  // The cost guards, before any model call.
  const slot = await takeDailyMessage({ _id: phone }, config, now);
  if (!slot.allowed) {
    return fixed('handover', 'limit', `Reached ${slot.cap} assistant replies today.`);
  }
  if (await budgetExhausted(config, now)) {
    await conversations.markInbound(phone, ids, 'skipped', 'The assistant\'s monthly budget is used up. Please answer this customer.');
    await conversations.flagNeedsHuman(phone);
    return { status: 'budget' };
  }

  const history = before(conv);
  // Everything already sent to this customer (assistant, team, welcome): never again.
  const sentTexts = history.filter((m) => m.dir === 'out' && (m.state === 'sent' || m.state === 'shadow')).map((m) => m.text);
  const discountAsked = config.style === 'salesman' && (!!conv.discountAskedAt || conv.handoff?.reason === 'discount');
  const ctx = newToolContext({ phone, teamOpen, now, sentLinks: sentTexts.flatMap((t) => [...linksIn(t)]) });
  ctx.mayStaySilent = modelMayStaySilent(history, pending);
  for (const link of channel.toolLinks()) ctx.links.add(link);
  let out;
  try {
    out = await runLoop({
      system: channel.systemBlocks(config, { teamOpen, now, firstContact, salesperson: firstNameOf(conv.ownerName || conv.waplifyOwnerName), discountAsked }),
      messages: buildMessages(history, pending, { teamHandled: discountAsked }),
      tools: channel.tools,
      runTool: (name, input) => channel.runTool(name, input, ctx),
      config,
    });
  } catch (err) {
    if (err instanceof SprocketError) throw new RetryLater(`the AI service was ${err.reason}`);
    throw err;
  }
  await recordUsage({ costUsd: out.costUsd, usage: out.usage, kind: channel.usageKind }, config, now);

  // The model read a goodbye ("will ask my wife and come back"). A hand-over always speaks.
  if (ctx.noReply && !ctx.handoff && out.stopReason !== 'refusal') {
    await conversations.markInbound(phone, ids, 'skipped', NO_REPLY_NOTE);
    return { status: 'no_reply' };
  }
  const tidy = tidyReply(out.finalText);
  const draft = firstContact && tidy ? dropOpeningGreeting(tidy) : tidy;
  if (out.stopReason === 'refusal' || !draft) {
    return fixed('handover', 'no_answer', 'The assistant could not write a reply.');
  }

  // After a discount request, a price only a salesperson wrote is not one the AI may quote.
  const earlierReplies = history
    .filter((m) => m.dir === 'out' && (m.state === 'sent' || m.state === 'shadow') && !(discountAsked && m.by === 'staff'))
    .map((m) => m.text);
  const verdict = channel.checkDraft(draft) || checkReply(draft, { toolResults: ctx.results, toolLinks: ctx.links, earlierReplies });
  if (!verdict.ok) {
    // Keep the draft for staff to see WHY it was held back; the customer never gets it.
    console.warn(`[Rexa] A reply to ${tail(phone)} was held back (${verdict.problem})`);
    await conversations.appendOutbound(phone, {
      text: draft, state: 'blocked', tools: ctx.used, note: `Not sent: ${verdict.detail}.`,
    });
    return fixed('handover', 'unverified_reply', `Held back: ${verdict.detail}.`);
  }

  // Never the same product twice (owner 2026-12-16).
  const customerText = pending.map(customerWords).filter(Boolean).join('\n');
  const once = dropRepeats(draft, { earlierReplies: sentTexts, customerText });
  if (once.skipped && ctx.handoff && !SOFT_HANDOFF_REASONS.includes(ctx.handoff.reason)) {
    // Asked for a person again (a second discount question): the hand-over line may be the
    // same as last time. Silence would lose the request, so it is sent and handed over.
    if (once.removed) return fixed('handover', ctx.handoff.reason, ctx.handoff.summary);
    return deliver(channel, phone, conv, ids, { by: 'assistant', text: draft, handoff: ctx.handoff, tools: ctx.used }, plan, opts);
  }
  if (once.skipped) {
    await conversations.markInbound(phone, ids, 'skipped', REPEAT_NOTE);
    if (ctx.handoff) await conversations.flagNeedsHuman(phone);
    return { status: 'repeat' };
  }
  return deliver(channel, phone, conv, ids, { by: 'assistant', text: once.text, handoff: ctx.handoff, tools: ctx.used }, plan, opts);
}

export const REPEAT_NOTE = 'The AI would only have repeated what was already sent. No reply.';

export default { acceptInbound, enqueueReply, processReply, humanOnChat, aiReplyDue, pauseEndsAt, REPLY_JOB };
