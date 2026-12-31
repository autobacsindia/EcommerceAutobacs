import * as Sentry from '@sentry/node';
import * as queues from '../../queue/queues.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import { toE164India } from '../../utils/identity.js';
import { isWithinSupportHours } from '../../config/supportHours.js';
import { assistantConfig, FIRST_REPLY_CLOSED_WAIT_MS, MAX_INBOUND_CHARS } from '../../config/whatsappAssistant.js';
import { storeFacts } from '../../config/rexaPersona.js';
import { backText, teamDayLines } from '../../config/teamDays.js';
import { runLoop } from '../sprocket/claudeLoop.js';
import { budgetExhausted, recordUsage } from '../sprocket/limits.js';
import { sendText } from '../whatsapp/provider.js';
import { WhatsAppSendError } from '../whatsapp/whatsappClient.js';
import { isOptedOut } from '../whatsapp/optOutService.js';
import { checkReply, tidyReply } from './guard.js';
import { deliveryPlan, RetryLater } from './replyService.js';
import { isTeamMessage } from './handoverTiming.js';

/**
 * Sprocket's ONE welcome reply to a new WhatsApp chat (AI_REPLY_STYLE=first_reply,
 * the default; owner 2026-12-12: "one auto-reply when the team isn't available, no
 * double messages, no complications").
 *
 *   Waplify webhook → acceptInbound stores the message → scheduleFirstReply:
 *     a chat nobody has written to yet gets ONE booking (atomic, on the chat itself)
 *     and ONE delayed job on the existing notifications queue:
 *       office hours  → wait AI_FIRST_REPLY_WAIT_MINUTES (default 5) for a person
 *       closed        → ~30 seconds (nobody is coming; the pause folds "hi" + the question)
 *   job `first-reply-whatsapp` → processFirstReply:
 *     claim → skip if a person replied / paused the chat / the customer sent STOP
 *     → Sprocket writes one short message in the team's voice (no lookups, no prices,
 *       no links: the guard holds any back) — or the fixed welcome if it cannot
 *     → commit (atomic: still no team message, not paused) → send through Waplify
 *
 * What must hold:
 *   - at most ONE automatic message per chat, whatever arrives twice: every step is a
 *     compare-and-set on `firstReply.state`, and it is marked `sending` BEFORE the
 *     provider call — a crash can lose the welcome but can never send it twice.
 *   - a person who answers first (or pauses the chat) wins: nothing is sent.
 *   - nothing is sent unless AI_REPLY_MODE and the WhatsApp channel both say send
 *     (same gate as Rexa: off / shadow / allowlist / live). Shadow drafts only.
 *   - with AI_REPLY_STYLE=every_message this does nothing (Rexa answers instead).
 *
 * Never logs message text — only outcomes and the last four digits of the number.
 */

export const FIRST_REPLY_JOB = 'first-reply-whatsapp';
const JOB_ATTEMPTS = 4;
const JOB_BACKOFF_MS = 15_000;

/** What the customer gets when Sprocket cannot write (budget, AI down, held back). */
export const WELCOME_TEXT = Object.freeze({
  open: 'Hi, thanks for messaging Autobacs India! Our team will reply to you here shortly. To help us, please tell us your car model and what you are looking for.',
  // {when} is filled when it is sent.
  closed: 'Hi, thanks for messaging Autobacs India! Our team is away right now and will reply here when we are back ({when}). Meanwhile, please tell us your car model and what you are looking for.',
});

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);
const tail = (phone) => `…${String(phone).slice(-4)}`;

// ── webhook side ────────────────────────────────────────────────────────────

/**
 * Book the welcome reply for a chat that has none yet, and queue its job. Cheap (one
 * update, one queue add) and never throws: the webhook must answer Waplify in time.
 *
 * @returns {Promise<'scheduled'|'not_first'|'off'|'failed'>}
 */
export async function scheduleFirstReply(rawPhone, now = new Date()) {
  const config = assistantConfig(toE164India);
  if (config.mode === 'off' || config.style !== 'first_reply') return 'off';
  const phone = toE164India(rawPhone);
  if (!phone) return 'off';
  try {
    const waitMs = isWithinSupportHours(now) ? config.firstReplyWaitMs : FIRST_REPLY_CLOSED_WAIT_MS;
    const dueAt = new Date(now.getTime() + waitMs);
    if (!(await conversations.scheduleFirstReply(phone, dueAt, now))) return 'not_first';
    enqueueFirstReply(phone, waitMs);
    return 'scheduled';
  } catch (err) {
    console.error(`[Sprocket] Could not book the welcome reply for ${tail(phone)}:`, err.message);
    Sentry.captureException(err, { tags: { component: 'sprocket-first-reply', step: 'schedule' } });
    return 'failed';
  }
}

/** Fire-and-forget. Same chat → same job id → queued once. */
export function enqueueFirstReply(phone, delayMs = 0) {
  if (!queueConfigured()) return null;
  const jobId = `first-reply|${phone.replace(/[^A-Za-z0-9._=-]/g, '_')}`;
  try {
    return queues.getNotificationsQueue()
      .add(FIRST_REPLY_JOB, { phone }, {
        jobId,
        ...(delayMs > 0 ? { delay: delayMs } : {}),
        attempts: JOB_ATTEMPTS,
        backoff: { type: 'fixed', delay: JOB_BACKOFF_MS },
      })
      .catch((err) => console.error(`[Sprocket] Failed to queue the welcome reply for ${tail(phone)}:`, err.message));
  } catch (err) {
    console.error(`[Sprocket] Failed to queue the welcome reply for ${tail(phone)}:`, err.message);
    return null;
  }
}

// ── writing it ──────────────────────────────────────────────────────────────

/** Stable first (cached). No customer name in here: they choose it. */
export function firstReplySystem({ teamOpen, now = new Date() }) {
  return [
    {
      type: 'text',
      cache_control: { type: 'ephemeral' },
      text: `You write the first WhatsApp reply from the Autobacs India sales team (car accessories, Kerala, India; sells online across India and fits accessories) to a customer who has just messaged us.

Write as the team ("we"), warm and professional, in plain English (or the customer's language if they wrote in Malayalam or Hindi). No name, no signature, no emojis, no markdown.
- 2 to 3 short sentences, under 60 words.
- Thank them and show you read what they asked.
- Say a team member will reply here (when the team is closed, say we will reply when we are back and give the team hours).
- If they did not say their car model, or what they are looking for, ask for it.
- NEVER give a price, a discount, stock, a delivery date, a fitting slot or a link, and never promise anything. The team answers those.
- Never say you are an AI or a bot, and never give yourself a name.

${storeFacts(now)}`,
    },
    {
      type: 'text',
      text: teamDayLines(teamOpen, now).join('\n'),
    },
  ];
}

/** The customer's messages so far, as one user turn (photos noted, not described). */
export function firstReplyMessages(conv) {
  const lines = (conv.messages || [])
    .filter((m) => m.dir === 'in' && !String(m.type || '').startsWith('call_permission'))
    .slice(-6)
    .map((m) => (m.type === 'text' ? String(m.text || '').slice(0, MAX_INBOUND_CHARS) : '[sent a photo, voice note or file]'))
    .filter((t) => t.trim());
  return [{ role: 'user', content: lines.join('\n') || '[sent a message]' }];
}

/**
 * Sprocket's draft, or the fixed welcome. Never throws for an AI problem: one
 * message must go out either way.
 * @returns {Promise<{ text: string, by: 'assistant'|'system', note?: string }>}
 */
async function writeWelcome(conv, config, { teamOpen, now }) {
  const fixed = (note) => ({ text: teamOpen ? WELCOME_TEXT.open : WELCOME_TEXT.closed.replace('{when}', backText(now)), by: 'system', note });
  if (!process.env.ANTHROPIC_API_KEY) return fixed('Fixed welcome (no AI key).');
  try {
    if (await budgetExhausted(config, now)) return fixed('Fixed welcome (the AI budget is used up this month).');
    const out = await runLoop({
      system: firstReplySystem({ teamOpen, now }),
      messages: firstReplyMessages(conv),
      tools: [],
      runTool: async () => ({ content: 'No tools.', isError: true }),
      config: { ...config, model: config.firstReplyModel, maxTokens: 300, maxToolRounds: 0, effort: 'low' },
    });
    await recordUsage({ costUsd: out.costUsd, usage: out.usage, kind: 'whatsapp' }, config, now).catch(() => {});
    const draft = tidyReply(out.finalText);
    if (out.stopReason === 'refusal' || !draft) return fixed('Fixed welcome (Sprocket wrote nothing).');
    // No lookups ran, so ANY price or link in the draft is made up: send the fixed line.
    if (!checkReply(draft, {}).ok) return fixed('Fixed welcome (Sprocket\'s draft named a price or link).');
    return { text: draft, by: 'assistant' };
  } catch (err) {
    console.warn(`[Sprocket] Welcome draft failed, sending the fixed one: ${err.message}`);
    return fixed('Fixed welcome (the AI service did not answer).');
  }
}

// ── the job ─────────────────────────────────────────────────────────────────

/**
 * Send this chat's ONE welcome reply, unless a person got there first.
 *
 * @param {{ phone: string }} data
 * @param {{ finalAttempt?: boolean, now?: Date, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<{ status: string }>}
 * @throws {RetryLater} on a transient provider failure (the job tries again)
 */
export async function processFirstReply({ phone: rawPhone }, { finalAttempt = false, now = new Date(), fetchImpl } = {}) {
  const config = assistantConfig(toE164India);
  const phone = toE164India(rawPhone);
  if (!phone) return { status: 'nothing' };
  if (config.mode === 'off' || config.style !== 'first_reply') {
    // Switched off after booking: close the booking so it never fires later.
    await conversations.settleFirstReply(phone, ['scheduled', 'claimed'], 'skipped', 'The automatic reply is switched off.', now);
    return { status: 'off' };
  }

  const conv = await conversations.claimFirstReply(phone, now);
  if (!conv) return { status: 'nothing' }; // already handled, or another job holds it

  const skip = async (note, status) => {
    await conversations.settleFirstReply(phone, 'claimed', 'skipped', note, now);
    return { status };
  };
  if (conv.paused) return skip('A team member is handling this chat. No automatic reply.', 'paused');
  if ((conv.messages || []).some(isTeamMessage)) {
    return skip('A team member replied first. No automatic reply.', 'staff_replied');
  }
  if (await isOptedOut(phone)) return skip('This customer replied STOP. No automatic reply.', 'opted_out');

  const teamOpen = isWithinSupportHours(now);
  const welcome = await writeWelcome(conv, config, { teamOpen, now });
  const plan = deliveryPlan(config, phone);

  // The last gate, atomic: a person may have replied while Sprocket was writing.
  if (!(await conversations.commitFirstReply(phone, now))) {
    await conversations.settleFirstReply(phone, 'claimed', 'skipped', 'A team member replied first. No automatic reply.', now);
    return { status: 'staff_replied' };
  }

  if (!plan.send) {
    await conversations.appendOutbound(phone, { by: welcome.by, text: welcome.text, state: 'shadow', note: `Not sent: ${plan.why}` }, now);
    await conversations.settleFirstReply(phone, 'sending', 'shadow', plan.why, now);
    return { status: 'shadow' };
  }

  try {
    const { messageId } = await sendText({ to: phone, text: welcome.text, contactName: conv.contactName }, plan.channel, fetchImpl);
    await conversations.appendOutbound(phone, { by: welcome.by, text: welcome.text, state: 'sent', waId: messageId, note: welcome.note }, now);
    await conversations.settleFirstReply(phone, 'sending', 'sent', welcome.note || '', now);
    console.log(`[Sprocket] Welcome reply sent to ${tail(phone)}`);
    return { status: 'sent' };
  } catch (err) {
    if (!(err instanceof WhatsAppSendError)) throw err; // stays `sending`: never re-sent
    if (err.transient && !finalAttempt) {
      // The provider said "busy" and sent nothing: give the booking back and retry.
      await conversations.settleFirstReply(phone, 'sending', 'scheduled', '', now);
      throw new RetryLater('WhatsApp provider busy');
    }
    console.error(`[Sprocket] Welcome reply to ${tail(phone)} was not sent: ${err.message}`);
    await conversations.appendOutbound(phone, { by: welcome.by, text: welcome.text, state: 'failed', note: err.message }, now);
    await conversations.settleFirstReply(phone, 'sending', 'failed', err.message, now);
    await conversations.flagNeedsHuman(phone);
    return { status: 'send_failed' };
  }
}

export default { scheduleFirstReply, enqueueFirstReply, processFirstReply, FIRST_REPLY_JOB, WELCOME_TEXT };
