/**
 * Rexa on the website — the customer chat bubble on the storefront
 * (services/rexaWeb/*, routes/rexaWeb.js). Not the WhatsApp Rexa
 * (config/whatsappAssistant.js), which is separate and stays off on its own switch.
 *
 * OFF until BOTH are set in Railway → Variables:
 *   ANTHROPIC_API_KEY   (already there for Sprocket)
 *   REXA_WEB_ENABLED=true
 * Every value is read per call, so a variable change plus a restart is enough.
 *
 * It rides on Sprocket's Claude loop and Sprocket's Redis counters, with its own
 * budget scope ('rexa-web'): it cannot use up Sprocket's or the WhatsApp budget.
 *
 * Cost: Haiku 5.5 by default (~40x cheaper per token than Opus), short replies, at
 * most 3 lookups per question, and only the last few messages go back to the model.
 */

/** The cheap, fast model. REXA_WEB_MODEL overrides it (not needed to run). */
export const DEFAULT_REXA_WEB_MODEL = 'claude-haiku-5-5';

/** Questions per visitor per IST day. A shopper asks a handful; a script asks hundreds. */
export const DEFAULT_GUEST_DAILY_MESSAGES = 15;
export const DEFAULT_CUSTOMER_DAILY_MESSAGES = 30;

/** Whole-website spend per calendar month (USD), separate from Sprocket's. */
export const DEFAULT_MONTHLY_BUDGET_USD = 20;

/** One reply, all tool rounds included. Answers are short; the product cards carry the detail. */
export const DEFAULT_MAX_TOKENS = 700;

/** Search → fitment → answer. More is a model going in circles. */
export const DEFAULT_MAX_TOOL_ROUNDS = 3;

export const DEFAULT_TIMEOUT_MS = 30_000;

/** Characters of one question. Long pastes are not shopping questions. */
export const MAX_MESSAGE_CHARS = 500;

/** Earlier messages (user + assistant) sent back with a new question. */
export const HISTORY_MESSAGES_IN_PROMPT = 6;

/** Characters of one earlier message sent back (the browser holds the chat, so it is cut here). */
export const MAX_HISTORY_MESSAGE_CHARS = 800;

/** Product cards shown under one answer. */
export const MAX_CARDS = 6;

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const rexaWebConfig = () => {
  const hasKey = Boolean(process.env.ANTHROPIC_API_KEY);
  const switchedOn = process.env.REXA_WEB_ENABLED === 'true';
  return {
    enabled: hasKey && switchedOn,
    model: String(process.env.REXA_WEB_MODEL || DEFAULT_REXA_WEB_MODEL).trim(),
    effort: 'low',
    guestDailyMessages: Math.floor(num(process.env.REXA_WEB_GUEST_DAILY_MESSAGES, DEFAULT_GUEST_DAILY_MESSAGES)),
    customerDailyMessages: Math.floor(num(process.env.REXA_WEB_CUSTOMER_DAILY_MESSAGES, DEFAULT_CUSTOMER_DAILY_MESSAGES)),
    monthlyBudgetUsd: num(process.env.REXA_WEB_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD),
    maxTokens: DEFAULT_MAX_TOKENS,
    maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    // services/sprocket/limits.js namespaces every counter by this.
    budgetScope: 'rexa-web',
    budgetLabel: 'Rexa (website chat)',
  };
};

export default rexaWebConfig;
