import * as Sentry from '@sentry/node';
import {
  rexaWebConfig, HISTORY_MESSAGES_IN_PROMPT, MAX_HISTORY_MESSAGE_CHARS, MAX_MESSAGE_CHARS,
} from '../../config/rexaWeb.js';
import { runLoop, SprocketError } from '../sprocket/claudeLoop.js';
import { takeDailyMessage, budgetExhausted, recordUsage } from '../sprocket/limits.js';
import { checkReply, amountsIn, numbersIn } from '../rexa/guard.js';
import { REXA_WEB_TOOL_DEFS, runRexaWebTool, newWebToolContext } from './tools.js';
import { webSystemBlocks, resolvePersona } from './persona.js';
import { resolvePublicFestivalTheme, isFestivalThemeLive, themeAt } from '../festivalThemeService.js';
import { isFeatureOn } from '../featureFlagService.js';

/**
 * Is the store's Christmas theme live right now? Mood only (Santa jokes), never
 * money. Never throws: a festival read failure just means the regular Rexa.
 */
export async function isChristmasLive(now = new Date()) {
  try {
    const theme = themeAt(await resolvePublicFestivalTheme(), now);
    return Boolean(theme && theme.themeKey === 'christmas' && isFestivalThemeLive({ ...theme, enabled: true }, now));
  } catch {
    return false;
  }
}

/**
 * One website chat turn: limits → Claude loop (streamed) → price/link check →
 * product cards from the catalogue read.
 *
 * Nothing is stored: the browser keeps the chat and sends the last few messages
 * back. That history is untrusted text like the question itself — it is cut,
 * typed as plain text, and can never carry a tool result. The price guard trusts
 * only tool results from THIS turn, so a forged "earlier answer" cannot sneak a
 * price past it.
 *
 * Events sent to the widget (all through `emit`):
 *   status  { phase: 'thinking' | 'looking', tool? }
 *   delta   { text }                 streamed answer text
 *   replace { text }                 the streamed text failed a check: show this instead
 *   cards   { products: [...] }      server-built product cards (catalogue prices)
 *   orders  { orders: [{ ref, href }] }
 *   actions { team: bool, signIn: bool }
 *   done    { mood: 'happy' | 'sorry' }
 *   error   { code, message }
 */

export const SAFE_REPLY = 'I could not double-check that answer, so I will not guess. The product cards below show the live price and stock, or tap "Talk to our team" and a person will help.';

/** Plain notices (not the model's voice), named after the character the shopper picked. */
const MESSAGES = {
  off: (name) => `${name} is resting right now. Our team is happy to help on WhatsApp.`,
  limit: () => 'You have asked a lot today! Our team can help with anything else on WhatsApp.',
  busy: (name) => `${name} is very busy right now. Please try again a little later, or talk to our team on WhatsApp.`,
  rate_limited: (name) => `${name} is very busy right now. Please try again in a minute.`,
  timeout: () => 'That took too long. Please ask again.',
  unavailable: (name) => `${name} could not answer just now. Please try again in a moment.`,
  config: (name) => `${name} is resting right now. Our team is happy to help on WhatsApp.`,
};
/**
 * Streams text to the browser one whole word at a time and stops the moment a rupee
 * amount appears that no tool returned this turn. So a made-up price is never shown,
 * not even for the second before the final check replaces the answer.
 */
export function priceSafeStream(emit, ctx) {
  let pending = '';
  let shown = '';
  let blocked = false;
  const allowed = () => {
    const set = new Set();
    for (const r of ctx.results) for (const n of numbersIn(r)) set.add(n);
    return set;
  };
  const flush = (upTo) => {
    const chunk = pending.slice(0, upTo);
    pending = pending.slice(upTo);
    if (!chunk) return;
    const ok = allowed();
    for (const n of amountsIn(shown + chunk)) if (!ok.has(n)) { blocked = true; return; }
    shown += chunk;
    emit('delta', { text: chunk });
  };
  return {
    push(delta) {
      if (blocked) return;
      pending += delta;
      const cut = Math.max(pending.lastIndexOf(' '), pending.lastIndexOf('\n'));
      if (cut >= 0) flush(cut + 1);
    },
    end() { if (!blocked) flush(pending.length); },
    get blocked() { return blocked; },
  };
}

export const friendlyMessage = (code, persona) => (MESSAGES[code] || MESSAGES.unavailable)(resolvePersona(persona).name);

const firstNameOf = (user) => String(user?.name || '').trim().split(/\s+/)[0].slice(0, 30) || null;

/** On/off and who is asking — what the widget needs before the first question. */
export function status(user) {
  const config = rexaWebConfig();
  return {
    enabled: config.enabled,
    signedIn: Boolean(user),
    ...(user ? { firstName: firstNameOf(user) } : {}),
  };
}

/**
 * The browser's copy of the chat → plain-text turns for the model. Untrusted:
 * only {role:'user'|'assistant', text:string}, each cut, the last few kept, and
 * arranged so it starts with the shopper and alternates.
 */
export function cleanHistory(history) {
  if (!Array.isArray(history)) return [];
  const rows = history
    .slice(-HISTORY_MESSAGES_IN_PROMPT * 2)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role, content: m.text.trim().slice(0, MAX_HISTORY_MESSAGE_CHARS) }));
  const out = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.role === r.role) last.content = `${last.content}\n${r.content}`.slice(0, MAX_HISTORY_MESSAGE_CHARS);
    else out.push({ ...r });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  // The new question follows, so the history must end with an answer.
  while (out.length && out[out.length - 1].role !== 'assistant') out.pop();
  return out.slice(-HISTORY_MESSAGES_IN_PROMPT);
}

/** Who the daily cap counts: the account when signed in, else the visitor's real IP. */
export const capIdentity = (user, ip) => (user ? `u:${user._id}` : `ip:${ip || 'unknown'}`);

/**
 * @param {object|null} user  req.user (optionalAuth) or null for a guest
 * @param {string} ip         getClientIp(req) — cf-connecting-ip / the trusted proxy header
 * @param {{ message: string, history?: Array, persona?: string }} input  persona: 'rexa' | 'brian' (missing → Rexa)
 * @param {(event: string, data: object) => void} emit
 * @param {{ signal?: AbortSignal, now?: Date }} [opts]
 */
export async function chat(user, ip, { message, history, persona: personaId }, emit, { signal, now = new Date() } = {}) {
  const config = rexaWebConfig();
  // Same engine, tools, guards and budget for every character: only the voice differs.
  const persona = resolvePersona(personaId).id;
  // Off by configuration, or by the Developer head's "Rexa chat bot" switch (/team/features):
  // the same answer either way, and no model call, no spend.
  if (!config.enabled || !(await isFeatureOn('storefront', 'rexa-chat'))) {
    emit('error', { code: 'off', message: friendlyMessage('off', persona) });
    return { outcome: 'off', persona };
  }
  const text = String(message ?? '').trim().slice(0, MAX_MESSAGE_CHARS);
  if (!text) {
    emit('error', { code: 'empty', message: `Type a question for ${resolvePersona(persona).name}.` });
    return { outcome: 'empty' };
  }

  // The cost guards, before any model call. The count is taken first, so a burst
  // of parallel requests cannot all slip under the cap.
  const cap = user ? config.customerDailyMessages : config.guestDailyMessages;
  const take = await takeDailyMessage(
    { _id: capIdentity(user, ip) },
    { ...config, dailyMessages: cap, adminDailyMessages: cap },
    now,
  );
  if (!take.allowed) {
    emit('error', { code: 'limit', message: friendlyMessage('limit', persona) });
    emit('actions', { team: true, signIn: !user });
    return { outcome: 'limit' };
  }
  if (await budgetExhausted(config, now)) {
    emit('error', { code: 'busy', message: friendlyMessage('busy', persona) });
    emit('actions', { team: true, signIn: false });
    return { outcome: 'budget' };
  }

  const ctx = newWebToolContext({ userId: user?._id, now });
  const out = priceSafeStream(emit, ctx);
  const christmas = await isChristmasLive(now);
  let result;
  try {
    result = await runLoop({
      system: webSystemBlocks({ persona, signedIn: Boolean(user), firstName: firstNameOf(user), christmas }),
      messages: [...cleanHistory(history), { role: 'user', content: text }],
      tools: REXA_WEB_TOOL_DEFS,
      runTool: (name, input) => runRexaWebTool(name, input, ctx),
      onText: (delta) => out.push(delta),
      onTool: (name) => emit('status', { phase: 'looking', tool: name }),
      config,
      signal,
    });
  } catch (err) {
    const code = err instanceof SprocketError ? err.reason : 'unavailable';
    if (!(err instanceof SprocketError)) {
      console.error(`[Rexa web] chat failed: ${err.message}`);
      Sentry.captureException(err, { tags: { component: 'rexa-web' } });
    }
    emit('error', { code, message: friendlyMessage(code, persona) });
    emit('actions', { team: true, signIn: false });
    return { outcome: 'error' };
  }

  try {
    await recordUsage({ costUsd: result.costUsd, usage: result.usage, kind: 'chat' }, config, now);
  } catch (err) {
    console.warn(`[Rexa web] usage not recorded: ${err.message}`);
  }
  if (result.stopReason === 'aborted') return { outcome: 'aborted', rounds: result.rounds };
  out.end();

  // The last check: every rupee amount and link must come from THIS turn's tools.
  const check = checkReply(result.text, { toolResults: ctx.results, toolLinks: [], earlierReplies: [] });
  const empty = !result.text || result.stopReason === 'refusal';
  let mood = 'happy';
  if (!check.ok || out.blocked || empty) {
    emit('replace', { text: empty ? 'Sorry, I cannot help with that one. Ask me about car accessories, fitment or your order, or talk to our team.' : SAFE_REPLY });
    mood = 'sorry';
    if (!check.ok || out.blocked) console.warn(`[Rexa web] reply replaced: ${check.problem || 'price'}`);
  }

  if (ctx.cards.length) emit('cards', { products: ctx.cards, ...(ctx.more ? { more: ctx.more } : {}) });
  if (ctx.orders.length) emit('orders', { orders: ctx.orders.map(({ ref, href }) => ({ ref, href })) });
  const team = Boolean(ctx.handoff) || mood === 'sorry';
  if (team || ctx.signInSuggested) emit('actions', { team, signIn: ctx.signInSuggested && !user });
  emit('done', { mood, remaining: take.remaining, persona });
  return { outcome: 'done', persona, rounds: result.rounds, firstTokenMs: result.firstTokenMs, tools: ctx.used.length };
}

export default { status, chat, cleanHistory, friendlyMessage };
