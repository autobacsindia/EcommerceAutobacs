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

/**
 * Earlier turns sent back with each message (user + assistant pairs). Older ones
 * stay in the saved history only. Staff questions are mostly self-contained
 * ("my day", "find order X"); a follow-up needs the last turn or two, not eight.
 * Every replayed token is billed again on each message — at the full write price
 * when the person's last message was more than 5 minutes ago (the cache expired).
 */
export const HISTORY_TURNS_IN_PROMPT = 4;

/** A replayed earlier message is cut to this many characters (the full text stays saved). */
export const HISTORY_CHARS_PER_MESSAGE = 1500;

/** Earlier turns older than this are not sent: a question hours later is a new topic. */
export const HISTORY_MAX_AGE_MINUTES = 120;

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
 * Cache writes: 1.25x input for the 5-minute cache, 2x for the 1-hour one. The
 * response breaks the total down by TTL when it can; without the breakdown,
 * every write is priced at the 1-hour rate so the guard errs on the high side.
 */
function cacheWriteUsd(usage, p, n) {
  const total = n(usage.cache_creation_input_tokens);
  const split = usage.cache_creation;
  if (!split) return total * p.input * 2;
  const oneHour = n(split.ephemeral_1h_input_tokens);
  const fiveMin = n(split.ephemeral_5m_input_tokens);
  const unknown = Math.max(0, total - oneHour - fiveMin);
  return fiveMin * p.cacheWrite + (oneHour + unknown) * p.input * 2;
}

/** Estimated USD for one API response's usage. */
export function estimateCostUsd(model, usage = {}) {
  const key = Object.keys(PRICE_PER_MTOK).find((m) => String(model || '').startsWith(m));
  const p = PRICE_PER_MTOK[key] || PRICE_PER_MTOK['claude-opus-5-5'];
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return (
    n(usage.input_tokens) * p.input
    + n(usage.output_tokens) * p.output
    + n(usage.cache_read_input_tokens) * p.cacheRead
    + cacheWriteUsd(usage, p, n)
  ) / 1_000_000;
}

export default sprocketConfig;
