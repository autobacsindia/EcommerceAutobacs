/**
 * The AI salesman on Instagram direct messages (owner, 2026-12-24: "create the same for
 * Instagram as well").
 *
 * Same rules, waits, persona and Claude loop as WhatsApp (config/whatsappAssistant.js,
 * AI_REPLY_STYLE=salesman), but its own switch, its own test list and its own monthly
 * budget, so nothing here can change or use up WhatsApp's.
 *
 * INSTAGRAM_AI_MODE (default `off`, read per call):
 *   off        direct messages are not read, stored or answered.
 *   shadow     messages are stored for the sales inbox and staff can answer them there.
 *              The AI only writes drafts that staff see. It sends nothing.
 *   allowlist  the AI's replies are SENT only to INSTAGRAM_AI_ALLOWLIST (usernames or
 *              Instagram user ids); everyone else stays in shadow.
 *   live       the AI replies to every customer the team has not answered in time.
 * Anything unrecognised → off (never live by accident).
 *
 * Owner-side setup: docs/instagram-dm-ai-setup.md.
 */
import { AI_REPLY_MODES, assistantConfig, SALESMAN_DEFAULT_MODEL } from './whatsappAssistant.js';
import { toE164India } from '../utils/identity.js';

/** Instagram's own spend cap per calendar month (USD), apart from WhatsApp's. */
export const DEFAULT_INSTAGRAM_BUDGET_USD = 15;

/** Meta: one message is at most 1000 BYTES of UTF-8 (about 330 Malayalam letters). */
export const DM_MAX_BYTES = 1000;

/**
 * Our Instagram account's own automatic greeting. Not a person, so it must not keep the
 * AI quiet. A message that STARTS with one of these is the greeting. Set
 * INSTAGRAM_GREETING_TEXT (several separated by |) if the greeting is reworded.
 */
export const DEFAULT_GREETINGS = Object.freeze([
  'Thanks for contacting Autobacs',
  'Thank you for contacting Autobacs',
]);

/** A long reply is split into at most this many messages. */
export const DM_MAX_PARTS = 10;

/** Queue jobs. */
export const DM_REPLY_JOB = 'reply-customer-instagram';
export const DM_FOLLOW_UP_JOB = 'instagram-new-message';

const clean = (v) => String(v ?? '').trim();
let warned = '';

/** off | shadow | allowlist | live. */
export function getInstagramAiMode() {
  const raw = clean(process.env.INSTAGRAM_AI_MODE).toLowerCase();
  if (!raw) return 'off';
  if (AI_REPLY_MODES.includes(raw)) return raw;
  if (warned !== raw) {
    warned = raw;
    console.warn(`[InstagramDM] INSTAGRAM_AI_MODE="${raw}" not recognised — Instagram messages are OFF`);
  }
  return 'off';
}

/** Are direct messages read and stored at all? */
export const readsInstagramDms = () => getInstagramAiMode() !== 'off';

/** "@Car_Fan" → "car_fan"; an Instagram user id stays as it is. */
export const normHandle = (v) => clean(v).replace(/^@/, '').toLowerCase();

/**
 * What the reply job runs with: WhatsApp's waits and limits, Instagram's own switch and
 * budget. `mode: 'off'` when no reply may even be drafted (switched off, or no AI key;
 * without a key messages are still stored and the team answers them).
 */
export function instagramAssistantConfig() {
  const base = assistantConfig(toE164India);
  const budget = Number(process.env.INSTAGRAM_AI_MONTHLY_BUDGET_USD);
  return {
    ...base,
    mode: process.env.ANTHROPIC_API_KEY ? getInstagramAiMode() : 'off',
    style: 'salesman',
    assistantName: clean(process.env.AI_REPLY_NAME).slice(0, 30) || 'Rexa',
    model: clean(process.env.AI_REPLY_MODEL) || SALESMAN_DEFAULT_MODEL,
    allowlist: new Set(clean(process.env.INSTAGRAM_AI_ALLOWLIST).split(',').map(normHandle).filter(Boolean)),
    monthlyBudgetUsd: Number.isFinite(budget) && budget > 0 ? budget : DEFAULT_INSTAGRAM_BUDGET_USD,
    budgetScope: 'rexa-instagram',
    budgetLabel: 'Instagram AI replies',
  };
}

export const greetingTexts = () => {
  const own = clean(process.env.INSTAGRAM_GREETING_TEXT).split('|').map(clean).filter(Boolean);
  return own.length ? own : [...DEFAULT_GREETINGS];
};

export default instagramAssistantConfig;
