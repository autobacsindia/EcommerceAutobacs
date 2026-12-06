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

/** Earlier messages sent back to the model with each new one. */
export const HISTORY_MESSAGES_IN_PROMPT = 16;

/** A conversation is deleted this long after its last message. */
export const CONVERSATION_TTL_DAYS = 90;

/** While a reply is being written, no second job may reply to the same number. */
export const REPLY_LEASE_MS = 120_000;

/**
 * Why a chat was handed to a person. The first block is what the MODEL may choose
 * (services/rexa/tools.js `hand_to_team`); the second is set by the server only.
 */
export const MODEL_HANDOFF_REASONS = Object.freeze([
  'asked_for_human', 'complaint', 'refund_or_return', 'bulk_order', 'payment_issue',
  'fitting_or_custom', 'not_sure', 'other',
]);
export const HANDOFF_REASONS = Object.freeze([
  ...MODEL_HANDOFF_REASONS,
  'media', // a photo / voice note / document the assistant cannot read
  'limit', // this number used up its replies for the day
  'unverified_reply', // a drafted reply failed the price / link check and was not sent
  'no_answer', // the model declined or wrote nothing
  'staff', // paused by a person from the panel
]);

/** Shown to staff beside a handed-over chat. */
export const HANDOFF_LABELS = Object.freeze({
  asked_for_human: 'Asked for a person',
  complaint: 'Complaint',
  refund_or_return: 'Refund or return',
  bulk_order: 'Bulk / business order',
  payment_issue: 'Payment problem',
  fitting_or_custom: 'Fitting or custom job',
  not_sure: 'Assistant was not sure',
  other: 'Other',
  media: 'Sent a photo, voice note or file',
  limit: 'Daily reply limit reached',
  unverified_reply: 'Reply held back by the safety check',
  no_answer: 'Assistant could not answer',
  staff: 'Paused by staff',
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
  return {
    mode,
    allowlist,
    assistantName: String(process.env.AI_REPLY_NAME || '').trim().slice(0, 30) || DEFAULT_ASSISTANT_NAME,
    model: String(process.env.AI_REPLY_MODEL || '').trim() || DEFAULT_SPROCKET_MODEL,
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
