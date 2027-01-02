/**
 * Rexa — the customer WhatsApp assistant (services/rexa/*). Answers product, fitment
 * and order questions that customers send to the business WhatsApp number.
 *
 * It rides on what already exists: the Waplify channel (config/whatsapp.js — the same
 * WAPLIFY_API_KEY and webhook) and Sprocket's Claude loop (ANTHROPIC_API_KEY). There
 * is no second sender and no second AI loop.
 *
 * AI_REPLY_MODE (default `off`) — rolled out like the order updates:
 *   off        nothing is stored, nothing is drafted, nothing is sent.
 *   shadow     every customer message gets a DRAFT reply that only staff see in the
 *              panel. Nothing is sent. This is how the answers are reviewed first.
 *   allowlist  replies are SENT only to the numbers in AI_REPLY_ALLOWLIST; everyone
 *              else stays in shadow.
 *   live       replies are sent to every customer who writes in.
 * Anything unrecognised → off (never live by accident).
 *
 * Every value is read per call, so a Railway variable change plus a restart is
 * enough — no redeploy.
 */

import { DEFAULT_SPROCKET_MODEL } from './sprocket.js';

export const AI_REPLY_MODES = Object.freeze(['off', 'shadow', 'allowlist', 'live']);

/**
 * AI_REPLY_STYLE — WHAT the automatic reply is (AI_REPLY_MODE above still decides
 * whether anything is sent at all):
 *   first_reply    (default, owner 2026-12-12) ONE welcome message per new chat,
 *                  written by Sprocket in the team's voice, and only if nobody from
 *                  the team answered first. Rexa's per-message replies are off.
 *                  See services/rexa/firstReplyService.js.
 *   every_message  the earlier behaviour: Rexa answers every customer message.
 *   salesman       (owner 2026-12-12) the 24-hour AI salesman: answers every customer
 *                  message AS THE TEAM, but only when the team does not. Owner
 *                  2026-12-16: "AI should only respond when the sales team is
 *                  unavailable or not actively handling the conversation ... If there
 *                  is no response within a specified time, AI can step in."
 *                  - It waits AI_SALES_WAIT_MINUTES (3) after the customer's newest
 *                    message in office hours, FIRST_REPLY_CLOSED_WAIT_MS (30 s) after.
 *                  - A team member who replied in the last AI_HUMAN_ACTIVE_MINUTES (30)
 *                    is on the chat: the AI waits AI_HUMAN_GRACE_MINUTES (10) instead.
 *                  - Any team reply in that time → no AI reply at all.
 *                  - "I'll handle this" (Pause) silences it; the chat goes back to the
 *                    AI after AI_PAUSE_RESUME_HOURS (2) with no team message.
 * Exactly one style runs, never two, so a customer never gets two automatic
 * replies to one message. Anything unrecognised → first_reply.
 */
export const AI_REPLY_STYLES = Object.freeze(['first_reply', 'every_message', 'salesman']);

/** salesman: a team reply this recent means a person is on the chat — the AI stays quiet. */
export const DEFAULT_HUMAN_ACTIVE_MS = 30 * 60 * 1000;

/** salesman, office hours: how long a customer message waits for a person before the AI answers. */
export const DEFAULT_SALES_WAIT_MS = 3 * 60 * 1000;

/**
 * salesman: a team member is on this chat (replied within the human window) but has not
 * answered the newest customer message within this long — they are away, so the AI answers.
 * Was one minute (2026-12-13); owner 2026-12-16: salespeople were being talked over.
 */
export const DEFAULT_HUMAN_GRACE_MS = 10 * 60 * 1000;

/** A chat a person paused ("I'll handle this"), or handed over for a discount, goes back to the AI after this long with no team message. */
export const DEFAULT_PAUSE_RESUME_MS = 2 * 60 * 60 * 1000;

/** WhatsApp lets a business reply freely only within 24 hours of the customer's message. */
export const CUSTOMER_WINDOW_MS = 24 * 60 * 60 * 1000;

/** salesman: Haiku unless AI_REPLY_MODEL says otherwise (owner: keep the cost down). */
export const SALESMAN_DEFAULT_MODEL = 'claude-haiku-5-5';

/** Inside office hours: wait this long for a person to answer before Sprocket does. */
export const DEFAULT_FIRST_REPLY_WAIT_MS = 5 * 60 * 1000;

/**
 * Outside office hours nobody is coming, so Sprocket answers almost at once — after a
 * short pause, so "hi" + "do you have mats for Thar" are read as one enquiry.
 */
export const FIRST_REPLY_CLOSED_WAIT_MS = 30 * 1000;

/** What the team panel calls the first-reply writer. */
export const FIRST_REPLY_NAME = 'Sprocket';

/** What customers call the assistant. */
export const DEFAULT_ASSISTANT_NAME = 'Rexa';

/** AI replies to one phone number per India day. A real shopper asks far fewer. */
export const DEFAULT_REPLIES_PER_NUMBER = 20;

/** Whole-channel spend per calendar month (USD), separate from Sprocket's budget. */
export const DEFAULT_MONTHLY_BUDGET_USD = 30;

/** One reply, all tool rounds included. WhatsApp replies are short. */
export const DEFAULT_MAX_TOKENS = 1200;

/** Search → fitment → order is three; more is a model going in circles. */
export const DEFAULT_MAX_TOOL_ROUNDS = 4;

export const DEFAULT_TIMEOUT_MS = 45_000;

/** Wait this long after a message so "hi" + "do you have mats" + "for Thar" get ONE reply. */
export const DEFAULT_DEBOUNCE_MS = 4000;

/** Characters of one customer message given to the model. Longer is cut. */
export const MAX_INBOUND_CHARS = 1500;

/** A reply longer than this is cut at a sentence end (WhatsApp allows 4096). */
export const MAX_REPLY_CHARS = 1400;

/** Messages kept per phone number (older ones drop off). */
export const MAX_STORED_MESSAGES = 120;

/**
 * The AI reads the WHOLE stored chat with each new message (services/rexa/chatHistory.js).
 * This only stops a runaway one: about 7,500 tokens. The longest live chat on 2027-01-02
 * was 6,400 characters, so in practice nothing is cut. (It was the last 16 messages, and
 * customers were asked again for a car they had already named.)
 */
export const MAX_HISTORY_CHARS = 30_000;

/** A conversation is deleted this long after its last message. */
export const CONVERSATION_TTL_DAYS = 90;

/** While a reply is being written, no second job may reply to the same number. */
export const REPLY_LEASE_MS = 120_000;

/**
 * Why a chat was handed to a person. The first block is what the MODEL may choose
 * (services/rexa/tools.js `hand_to_team`); the second is set by the server only.
 */
export const MODEL_HANDOFF_REASONS = Object.freeze([
  'asked_for_human', 'discount', 'complaint', 'refund_or_return', 'bulk_order', 'payment_issue',
  'fitting_or_custom', 'not_sure', 'other', 'product_enquiry', 'business_offer',
]);
/**
 * Hand-overs that do NOT silence the assistant (owner 2026-12-13: the AI went quiet
 * after "not listed, our team will check" and left the customer's next question
 * unanswered). The team is told and the lead is made, but the assistant keeps
 * answering the customer's other product questions. Every other reason pauses it.
 */
export const SOFT_HANDOFF_REASONS = Object.freeze(['product_enquiry', 'media', 'business_offer']);
/**
 * Pauses that end by themselves after AI_PAUSE_RESUME_HOURS with no team message: a
 * person's "I'll handle this" and (owner 2026-12-21: "Yes, after 2 hours") a discount
 * request. Counted from the salesperson's last message, or from the hand-over when
 * nobody replied. Complaints, refunds, payment problems and the rest wait for a person.
 */
export const AUTO_RESUME_REASONS = Object.freeze(['staff', 'discount']);
export const HANDOFF_REASONS = Object.freeze([
  ...MODEL_HANDOFF_REASONS,
  'media', // a photo / voice note / document the assistant cannot read
  'limit', // this number used up its replies for the day
  'unverified_reply', // a drafted reply failed the price / link check and was not sent
  'no_answer', // the model declined or wrote nothing
  'staff', // paused by a person from the panel
  'order_help', // Instagram: an order question (we cannot know who is asking there)
  'opted_out', // Instagram: the customer wrote STOP
]);

/** Shown to staff beside a handed-over chat. */
export const HANDOFF_LABELS = Object.freeze({
  asked_for_human: 'Asked for a person',
  discount: 'Asked for a discount or a better price',
  complaint: 'Complaint',
  refund_or_return: 'Refund or return',
  bulk_order: 'Bulk / business order',
  payment_issue: 'Payment problem',
  fitting_or_custom: 'Fitting or custom job',
  not_sure: 'Assistant was not sure',
  other: 'Other',
  product_enquiry: 'Product not listed / fit to confirm',
  business_offer: 'Business offer (selling to us)',
  media: 'Sent a photo, voice note or file',
  limit: 'Daily reply limit reached',
  unverified_reply: 'Reply held back by the safety check',
  no_answer: 'Assistant could not answer',
  staff: 'Paused by staff',
  order_help: 'Question about an order',
  opted_out: 'Asked us to stop messages',
});

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const EFFORTS = ['low', 'medium', 'high'];

const warned = new Set();
const warnOnce = (key, msg) => {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(msg);
};

/** off | shadow | allowlist | live. */
export function getAiReplyMode() {
  const raw = String(process.env.AI_REPLY_MODE || '').trim().toLowerCase();
  if (!raw) return 'off';
  if (AI_REPLY_MODES.includes(raw)) return raw;
  warnOnce(`mode:${raw}`, `[Rexa] AI_REPLY_MODE="${raw}" not recognised — the assistant is OFF`);
  return 'off';
}

/** first_reply | every_message | salesman. */
export function getAiReplyStyle() {
  const raw = String(process.env.AI_REPLY_STYLE || '').trim().toLowerCase();
  if (!raw) return 'first_reply';
  if (AI_REPLY_STYLES.includes(raw)) return raw;
  warnOnce(`style:${raw}`, `[Rexa] AI_REPLY_STYLE="${raw}" not recognised — using first_reply`);
  return 'first_reply';
}

/**
 * @param {(phone: string) => string|null} toE164
 * @returns {object} config; `mode: 'off'` when the assistant must do nothing.
 */
export function assistantConfig(toE164) {
  let mode = getAiReplyMode();
  // No key → the model cannot be called at all, whatever the mode says.
  if (mode !== 'off' && !process.env.ANTHROPIC_API_KEY) {
    warnOnce('key', '[Rexa] AI_REPLY_MODE is on but ANTHROPIC_API_KEY is not set — the assistant is OFF');
    mode = 'off';
  }
  const allowlist = new Set(
    String(process.env.AI_REPLY_ALLOWLIST || '')
      .split(',')
      .map((s) => (toE164 ? toE164(s.trim()) : s.trim()))
      .filter(Boolean),
  );
  const style = getAiReplyStyle();
  return {
    mode,
    style,
    allowlist,
    // first_reply: the panel says "Sprocket" (it writes as the team, never by name).
    assistantName: style === 'first_reply'
      ? FIRST_REPLY_NAME
      : String(process.env.AI_REPLY_NAME || '').trim().slice(0, 30) || DEFAULT_ASSISTANT_NAME,
    model: String(process.env.AI_REPLY_MODEL || '').trim()
      || (style === 'salesman' ? SALESMAN_DEFAULT_MODEL : DEFAULT_SPROCKET_MODEL),
    // The first reply is Sprocket's: it follows SPROCKET_MODEL (Haiku on Railway).
    firstReplyModel: String(process.env.SPROCKET_MODEL || '').trim()
      || String(process.env.AI_REPLY_MODEL || '').trim() || DEFAULT_SPROCKET_MODEL,
    // In office hours: how long the automatic reply waits for a person (both styles).
    firstReplyWaitMs: Math.floor(num(Number(process.env.AI_FIRST_REPLY_WAIT_MINUTES) * 60_000, DEFAULT_FIRST_REPLY_WAIT_MS)),
    // salesman: a team reply this recent means a person is on the chat.
    humanActiveMs: Math.floor(num(Number(process.env.AI_HUMAN_ACTIVE_MINUTES) * 60_000, DEFAULT_HUMAN_ACTIVE_MS)),
    // salesman: how long a customer message waits for a person (office hours / closed).
    salesWaitMs: Math.floor(num(Number(process.env.AI_SALES_WAIT_MINUTES) * 60_000, DEFAULT_SALES_WAIT_MS)),
    salesWaitClosedMs: FIRST_REPLY_CLOSED_WAIT_MS,
    // salesman: how long a salesperson on the chat gets before the AI steps in.
    humanGraceMs: Math.floor(num(Number(process.env.AI_HUMAN_GRACE_MINUTES) * 60_000, DEFAULT_HUMAN_GRACE_MS)),
    // A person's pause ends by itself after this long with no team message.
    pauseResumeMs: Math.floor(num(Number(process.env.AI_PAUSE_RESUME_HOURS) * 3_600_000, DEFAULT_PAUSE_RESUME_MS)),
    effort: EFFORTS.includes(process.env.AI_REPLY_EFFORT) ? process.env.AI_REPLY_EFFORT : 'low',
    maxTokens: Math.floor(num(process.env.AI_REPLY_MAX_TOKENS, DEFAULT_MAX_TOKENS)),
    maxToolRounds: Math.floor(num(process.env.AI_REPLY_MAX_TOOL_ROUNDS, DEFAULT_MAX_TOOL_ROUNDS)),
    timeoutMs: num(process.env.AI_REPLY_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    debounceMs: Math.floor(num(process.env.AI_REPLY_DEBOUNCE_MS, DEFAULT_DEBOUNCE_MS)),
    // services/sprocket/limits.js reads these three.
    dailyMessages: Math.floor(num(process.env.AI_REPLY_DAILY_PER_NUMBER, DEFAULT_REPLIES_PER_NUMBER)),
    monthlyBudgetUsd: num(process.env.AI_REPLY_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD),
    budgetScope: 'rexa',
    budgetLabel: 'Rexa (customer WhatsApp assistant)',
  };
}

/**
 * Is a reply to this number really SENT, or only drafted for staff?
 * @returns {'send'|'shadow'}
 */
export function deliveryFor(config, phone) {
  if (config.mode === 'live') return 'send';
  if (config.mode === 'allowlist' && config.allowlist.has(phone)) return 'send';
  return 'shadow';
}

/** Tests only. */
export function _resetAssistantWarnings() { warned.clear(); }

export default assistantConfig;
