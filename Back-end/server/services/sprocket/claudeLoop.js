import Anthropic from '@anthropic-ai/sdk';
import { estimateCostUsd } from '../../config/sprocket.js';

/**
 * The one place Sprocket talks to the Claude API: a manual, streamed tool-use
 * loop. Our backend hosts the loop and the tools; the model only ever sees
 * what a tool returned for the signed-in person.
 *
 *   - streamed (`messages.stream` + `finalMessage()`), text deltas go to `onText`
 *   - tools use eager input streaming, so every tool input is validated by the
 *     caller's `validate` before it runs; a bad input goes back as an error result
 *   - stops on refusal and on max_tokens (a cut-off tool input is never run)
 *   - the history inside one turn is append-only (preserved thinking)
 *   - server-side fallback on a refusal, on models that support it
 *
 * Never logs prompts, tool results or replies — only counts.
 */

export class SprocketError extends Error {
  constructor(reason, message) {
    super(message || reason);
    this.name = 'SprocketError';
    // 'config' | 'unavailable' | 'rate_limited' | 'timeout' | 'refused'
    this.reason = reason;
  }
}

let client = null;
let clientKey = '';
const getClient = () => {
  const key = process.env.ANTHROPIC_API_KEY || '';
  if (!client || clientKey !== key) {
    client = new Anthropic({ apiKey: key, maxRetries: 2 });
    clientKey = key;
  }
  return client;
};

// Server-side fallback (a declined turn re-runs on a sibling model) exists on these.
const SUPPORTS_FALLBACK = /^claude-(opus-5|sonnet-5-5|fable-5)/;

const sumUsage = (a, b = {}) => ({
  input_tokens: (a.input_tokens || 0) + (b.input_tokens || 0),
  output_tokens: (a.output_tokens || 0) + (b.output_tokens || 0),
  cache_read_input_tokens: (a.cache_read_input_tokens || 0) + (b.cache_read_input_tokens || 0),
  cache_creation_input_tokens: (a.cache_creation_input_tokens || 0) + (b.cache_creation_input_tokens || 0),
});

function mapApiError(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new SprocketError('timeout');
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error('[Sprocket] the API key was refused — check ANTHROPIC_API_KEY in Railway');
    return new SprocketError('config');
  }
  if (err instanceof Anthropic.RateLimitError) return new SprocketError('rate_limited');
  if (err instanceof Anthropic.APIError) {
    console.error(`[Sprocket] API error ${err.status ?? 'network'}`);
    return new SprocketError('unavailable');
  }
  return null;
}

/**
 * @param {object} args
 * @param {Array} args.system       system blocks (stable one first, with cache_control)
 * @param {Array} args.messages     earlier turns + the new user message (copied, never mutated)
 * @param {Array} args.tools        tool definitions (fixed order — part of the cached prefix)
 * @param {(name: string, input: unknown) => Promise<{ content: string, isError?: boolean }>} args.runTool
 * @param {(text: string) => void} [args.onText]
 * @param {(name: string) => void} [args.onTool]
 * @param {{ model: string, effort: string, maxTokens: number, maxToolRounds: number, timeoutMs: number, budgetPerRound?: boolean }} args.config
 *   budgetPerRound: maxTokens caps each round instead of the whole reply (Call mode:
 *   a small cap, and a lookup round must not starve the answer round)
 * @param {AbortSignal} [args.signal]  the browser went away: stop spending
 * @param {() => number} [args.clock]  tests only
 * @returns {Promise<{ text: string, usage: object, costUsd: number, stopReason: string, model: string, rounds: number, firstTokenMs: number|null }>}
 */
export async function runLoop({
  system, messages, tools, runTool, onText = () => {}, onTool = () => {}, config, signal, clock = Date.now,
}) {
  const convo = [...messages];
  const startedAt = clock();
  // Time to the first visible word, the number a person on a call feels. Counts only.
  let firstTokenMs = null;
  const perRound = config.budgetPerRound === true;
  // Never below what a tool call needs; a small per-round cap is used as is.
  const floor = perRound ? 1 : 256;
  const fallback = SUPPORTS_FALLBACK.test(config.model);
  let usage = {};
  let costUsd = 0;
  let text = '';
  // The text of the LAST round only — what a channel that sends one message (WhatsApp)
  // uses, so "let me check…" written before a tool call is never part of the reply.
  let finalText = '';
  let model = config.model;
  let stopReason = 'end_turn';
  let outputLeft = config.maxTokens;
  let rounds = 0;
  let jsonRetries = 0;

  while (rounds <= config.maxToolRounds) {
    if (signal?.aborted) { stopReason = 'aborted'; break; }
    const params = {
      model: config.model,
      // The whole reply shares one output budget across tool rounds.
      max_tokens: perRound ? config.maxTokens : Math.max(256, outputLeft),
      output_config: { effort: config.effort },
      // Auto-caches the last cacheable block, so tool rounds reuse the turn so far.
      cache_control: { type: 'ephemeral' },
      system,
      ...(tools?.length ? { tools } : {}),
      messages: convo,
    };
    const options = { timeout: config.timeoutMs, signal };
    let message;
    let roundText = '';
    try {
      const stream = fallback
        ? getClient().beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, options)
        : getClient().messages.stream(params, options);
      stream.on('text', (delta) => {
        if (firstTokenMs === null && delta) firstTokenMs = clock() - startedAt;
        text += delta; roundText += delta; onText(delta);
      });
      message = await stream.finalMessage();
      jsonRetries = 0;
      finalText = roundText;
    } catch (err) {
      if (signal?.aborted) { stopReason = 'aborted'; break; }
      const mapped = mapApiError(err);
      if (mapped) throw mapped;
      // A tool input the SDK could not parse at all, or a dropped connection: re-issue the round.
      if (jsonRetries++ >= 2) throw new SprocketError('unavailable');
      console.warn('[Sprocket] round re-issued (unparseable tool input or dropped stream)');
      continue;
    }

    rounds += 1;
    model = message.model || model;
    usage = sumUsage(usage, message.usage);
    costUsd += estimateCostUsd(model, message.usage);
    if (!perRound) outputLeft -= message.usage?.output_tokens || 0;
    stopReason = message.stop_reason;

    if (message.stop_reason === 'refusal') break;
    const toolUses = (message.content || []).filter((b) => b.type === 'tool_use');
    if (message.stop_reason !== 'tool_use' || toolUses.length === 0) break; // end_turn, max_tokens on text, pause…
    if (rounds > config.maxToolRounds || outputLeft < floor) { stopReason = 'max_rounds'; break; }

    convo.push({ role: 'assistant', content: message.content });
    onText('\n\n');
    text += '\n\n';
    // Parallel tool calls: run together, answer all in ONE user message.
    const results = await Promise.all(toolUses.map(async (block) => {
      onTool(block.name);
      try {
        const out = await runTool(block.name, block.input);
        return { type: 'tool_result', tool_use_id: block.id, content: out.content, ...(out.isError ? { is_error: true } : {}) };
      } catch (err) {
        console.error(`[Sprocket] tool ${block.name} failed: ${err.message}`);
        return { type: 'tool_result', tool_use_id: block.id, is_error: true, content: 'This lookup failed. Tell the person it is unavailable right now.' };
      }
    }));
    convo.push({ role: 'user', content: results });
  }

  return { text: text.trim(), finalText: finalText.trim(), usage, costUsd, stopReason, model, rounds, firstTokenMs };
}

/** Tests only. */
export function _resetClient() { client = null; clientKey = ''; }
