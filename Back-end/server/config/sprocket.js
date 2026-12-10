/**
 * Sprocket — the staff AI assistant (services/sprocket/*).
 *
 * OFF until ANTHROPIC_API_KEY is set in Railway → Variables (the same key the
 * slip reader uses). It can be switched off without removing the key:
 * SPROCKET_ENABLED=false. Every value is read per call, so a variable change
 * plus a restart is enough — no redeploy.
 *
 * Sprocket only READS. Its tools call the same services the panel calls, with
 * the signed-in person's own permissions; it cannot change anything.
 */

/** The skill default. SPROCKET_MODEL=claude-haiku-5-5 is ~40x cheaper per token, weaker at reasoning. */
export const DEFAULT_SPROCKET_MODEL = 'claude-opus-5-5';

/** Messages per person per IST day. A busy seller asks a few dozen; a loop is not that. */
export const DEFAULT_DAILY_MESSAGES = 100;

/** Admins oversee everything and ask more. */
export const DEFAULT_ADMIN_DAILY_MESSAGES = 200;

/** One reply, all tool rounds included, never writes more than this. */
export const DEFAULT_MAX_TOKENS = 2000;

/** Tool rounds per message. "My day" needs ~4; more than this is a model going in circles. */
export const DEFAULT_MAX_TOOL_ROUNDS = 6;

/** Whole-company spend per calendar month (USD), estimated from token counts. */
export const DEFAULT_MONTHLY_BUDGET_USD = 50;

/** Alert once spend passes this share of the budget. */
export const BUDGET_ALERT_SHARE = 0.8;

/** Characters of one message from a person. Long pastes are not what this is for. */
export const MAX_MESSAGE_CHARS = 2000;

/** Earlier turns sent back with each message (user + assistant pairs). Older ones stay in history only. */
export const HISTORY_TURNS_IN_PROMPT = 8;

/** How long a conversation is kept after its last message. */
export const CONVERSATION_TTL_DAYS = 30;

/** Messages kept per conversation. A new one starts after this. */
export const MAX_MESSAGES_PER_CONVERSATION = 80;

/** Each staff reply waits at most this long for the API (per round). */
export const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * USD per million tokens, by model family — for the spend GUARD only (an
 * estimate; the Anthropic console bill is the truth). Unknown models are
 * priced as Opus so the guard errs on the side of stopping early.
 */
export const PRICE_PER_MTOK = Object.freeze({
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
});

// ── Call mode (a GTM executive on a live customer call) ─────────────────────
// Short read-out answers, so a fast model, low effort and a small reply. Every
// value has an env override (read per call) so it can be tuned from Railway
// without a deploy; the defaults below are what runs when nothing is set.

/** Anthropic's pick for speed-critical apps; ~40x cheaper than Opus per token. */
export const DEFAULT_CALL_MODEL = 'claude-haiku-5-5';

/** Output tokens per model round in Call mode — a bold line and three points fit in ~120. */
export const DEFAULT_CALL_MAX_TOKENS = 256;

/** One lookup, maybe a second; a call cannot wait for more. */
export const DEFAULT_CALL_MAX_TOOL_ROUNDS = 2;

/** Earlier turns sent with a Call-mode question: just enough for "and in black?". */
export const CALL_HISTORY_TURNS_IN_PROMPT = 2;

/** A Call-mode answer that has not finished in this long is no use to a person on the phone. */
export const DEFAULT_CALL_TIMEOUT_MS = 20_000;

// ── Business facts (models/SprocketFact.js) ─────────────────────────────────

/** Rows the admin can keep. A facts sheet, not a knowledge base. */
export const MAX_FACTS = 200;

/** Up to this many characters of facts go in the cached system prompt; above it, the tool looks them up. */
export const FACTS_IN_PROMPT_MAX_CHARS = 12_000;

/** A fact not re-checked in this many days is flagged "may be out of date". */
export const FACT_STALE_DAYS = 90;

/** Topics of the facts sheet (models/SprocketFact.js), with the label staff read. */
export const FACT_TOPICS = Object.freeze({
  delivery: 'Delivery time & charges',
  cod: 'Cash on delivery',
  returns: 'Returns & refunds',
  warranty: 'Warranty',
  fitting: 'Fitting service',
  store: 'Store address & hours',
  payment: 'Payment options',
  gst: 'GST bill',
  other: 'Other',
});
export const FACT_TOPIC_VALUES = Object.freeze(Object.keys(FACT_TOPICS));

export const FACT_LIMITS = Object.freeze({ question: 160, answer: 300 });

export const SPROCKET_MODES = Object.freeze(['chat', 'call']);

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const EFFORTS = ['low', 'medium', 'high'];

export const sprocketConfig = () => {
  const hasKey = Boolean(process.env.ANTHROPIC_API_KEY);
  const switchedOn = process.env.SPROCKET_ENABLED !== 'false';
  return {
    enabled: hasKey && switchedOn,
    // Why it is off, for the friendly message (never the key itself).
    offReason: !switchedOn ? 'disabled' : !hasKey ? 'no_key' : null,
    model: String(process.env.SPROCKET_MODEL || DEFAULT_SPROCKET_MODEL).trim(),
    // Chat is routine work: low effort is quick and cheap; raise per measurement.
    effort: EFFORTS.includes(process.env.SPROCKET_EFFORT) ? process.env.SPROCKET_EFFORT : 'low',
    dailyMessages: Math.floor(num(process.env.SPROCKET_DAILY_MESSAGES, DEFAULT_DAILY_MESSAGES)),
    adminDailyMessages: Math.floor(num(process.env.SPROCKET_ADMIN_DAILY_MESSAGES, DEFAULT_ADMIN_DAILY_MESSAGES)),
    maxTokens: Math.floor(num(process.env.SPROCKET_MAX_TOKENS, DEFAULT_MAX_TOKENS)),
    maxToolRounds: Math.floor(num(process.env.SPROCKET_MAX_TOOL_ROUNDS, DEFAULT_MAX_TOOL_ROUNDS)),
    monthlyBudgetUsd: num(process.env.SPROCKET_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD),
    timeoutMs: num(process.env.SPROCKET_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  };
};

/**
 * The same config with the Call-mode overrides applied. Limits (daily cap,
 * monthly budget) are deliberately NOT overridden: a call question is one of
 * the day's messages like any other.
 */
export const callModeConfig = (base = sprocketConfig()) => ({
  ...base,
  mode: 'call',
  model: String(process.env.SPROCKET_CALL_MODEL || DEFAULT_CALL_MODEL).trim(),
  effort: EFFORTS.includes(process.env.SPROCKET_CALL_EFFORT) ? process.env.SPROCKET_CALL_EFFORT : 'low',
  maxTokens: Math.floor(num(process.env.SPROCKET_CALL_MAX_TOKENS, DEFAULT_CALL_MAX_TOKENS)),
  // The cap is per round, so a lookup round does not starve the answer.
  budgetPerRound: true,
  maxToolRounds: Math.floor(num(process.env.SPROCKET_CALL_MAX_TOOL_ROUNDS, DEFAULT_CALL_MAX_TOOL_ROUNDS)),
  timeoutMs: num(process.env.SPROCKET_CALL_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS),
});

/** Estimated USD for one API response's usage. */
export function estimateCostUsd(model, usage = {}) {
  const key = Object.keys(PRICE_PER_MTOK).find((m) => String(model || '').startsWith(m));
  const p = PRICE_PER_MTOK[key] || PRICE_PER_MTOK['claude-opus-5-5'];
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return (
    n(usage.input_tokens) * p.input
    + n(usage.output_tokens) * p.output
    + n(usage.cache_read_input_tokens) * p.cacheRead
    + n(usage.cache_creation_input_tokens) * p.cacheWrite
  ) / 1_000_000;
}

export default sprocketConfig;
