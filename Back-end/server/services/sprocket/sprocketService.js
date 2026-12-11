import { getRedisClient } from '../redisClient.js';
import {
  sprocketConfig, callModeConfig, MAX_MESSAGE_CHARS, HISTORY_TURNS_IN_PROMPT, CALL_HISTORY_TURNS_IN_PROMPT,
} from '../../config/sprocket.js';
import { staffRoleLabel, STAFF_TEAM_LABELS } from '../../config/staff.js';
import conversations from '../../repositories/sprocketConversationRepository.js';
import { runLoop, SprocketError } from './claudeLoop.js';
import { systemBlocks, firstName, greetingWord } from './persona.js';
import {
  toolsFor, CALL_TOOL_DEFS, RefBook, runTool, briefingReads,
} from './tools.js';
import { activeFacts, factsPromptBlock } from './facts.js';
import { takeDailyMessage, dailyUsage, budgetExhausted, recordUsage, istDay } from './limits.js';

/**
 * Sprocket for one signed-in staff member (or the admin): status, the daily
 * briefing, a chat turn, history and feedback. Read only — nothing here
 * changes a business record.
 */

export const OFF_MESSAGE = 'Sprocket is off right now. Your panel works as usual — ask the admin if you need it switched on.';
const BUSY_MESSAGES = {
  cap: (cap) => `You have used all ${cap} Sprocket messages for today. They reset at midnight. Great work today!`,
  budget: 'Sprocket has reached this month\'s limit and is resting until next month. Your panel works as usual.',
  timeout: 'That took too long. Please try again in a moment.',
  rate_limited: 'Sprocket is busy right now. Please try again in a minute.',
  unavailable: 'Sprocket could not answer just now. Please try again shortly.',
  config: OFF_MESSAGE,
  refused: 'Sprocket cannot help with that one. Try asking about your tasks, leads, orders or products.',
};

/** A short, safe reason for the panel. Never an internal error message. */
export const friendlyError = (reason, extra) => (typeof BUSY_MESSAGES[reason] === 'function'
  ? BUSY_MESSAGES[reason](extra)
  : BUSY_MESSAGES[reason] || BUSY_MESSAGES.unavailable);

const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;

export function roleLabelOf(user) {
  if (isAdmin(user)) return 'the company admin (sees every team)';
  const label = staffRoleLabel(user) || (user?.staff?.isHead ? 'Team head' : 'Team member');
  const team = STAFF_TEAM_LABELS[user?.staff?.team] || user?.staff?.team || '';
  if (!team || label.includes(team)) return label;
  return `${label} in the ${team} team`;
}

/** Old [[ref_n]] markers point into an earlier answer's refs; never resend them. */
const stripMarkers = (text) => String(text || '').replace(/\s*\[\[ref_\d+\]\]/g, '');

// ── status ──────────────────────────────────────────────────────────────────

export async function status(user) {
  const config = sprocketConfig();
  if (!config.enabled) return { enabled: false, message: OFF_MESSAGE };
  return { enabled: true, greeting: `${greetingWord()}, ${firstName(user)}!`, usage: await dailyUsage(user, config) };
}

// ── daily briefing ──────────────────────────────────────────────────────────

const BRIEF_TTL_SECONDS = 26 * 60 * 60;
const briefKey = (userId, day) => `sprocket:brief:${day}:${userId}`;
const memoryBriefs = new Map(); // fallback when Redis is unreachable; key → { value, day }
const inFlight = new Map(); // single-flight per person per day: two tabs → one generation

async function readBrief(key) {
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch { /* fall through to memory */ }
  }
  return memoryBriefs.get(key) ?? null;
}

async function writeBrief(key, value) {
  const redis = getRedisClient();
  if (redis) {
    try { await redis.set(key, JSON.stringify(value), 'EX', BRIEF_TTL_SECONDS); return; } catch { /* memory */ }
  }
  if (memoryBriefs.size > 2000) memoryBriefs.clear(); // bounded
  memoryBriefs.set(key, value);
}

/** Tests only. */
export function _resetBriefs() { memoryBriefs.clear(); inFlight.clear(); }

/** What the person's day looks like — the same reads the tools make, no model involved. */
async function gatherDay(user, refs, now) {
  const team = isActiveStaff(user) ? user.staff.team : null;
  const wantsLeads = isAdmin(user) || team === 'sales' || (team === 'marketing' && user.staff.isHead);
  const wantsTeam = isAdmin(user) || user?.staff?.isHead === true;
  const ctx = { refs, now };
  const safe = (p) => p.catch((err) => {
    console.error(`[Sprocket] briefing read failed: ${err.message}`);
    return { unavailable: true };
  });
  const [tasks, followUps, leads, teamIssues] = await Promise.all([
    safe(briefingReads.myTasks(user, {}, ctx)),
    safe(briefingReads.myFollowUps(user, {}, ctx)),
    wantsLeads ? safe(briefingReads.myLeads(user, { view: 'mine' }, ctx)) : null,
    wantsTeam ? safe(briefingReads.teamIssues(user, {}, ctx)) : null,
  ]);
  return { tasks, followUps, ...(leads ? { leads } : {}), ...(teamIssues ? { teamIssues } : {}) };
}

const BRIEF_INSTRUCTION = `Write today's greeting briefing for this person from the data below, as their CEO and well-wisher.
- Start with "${'{greeting}'}, {name}!" then the key numbers in one or two short lines (tasks due today, overdue, late follow-ups).
- If there are leads, name the top two or three to call first (first names only, with their markers) and the main reason from "why".
- If there is a team section, add one line on what needs attention in the team.
- Finish with one short, genuine motivating line that fits their role (for sales: about closing and helping customers).
- 90 words at most. Plain text with markers, no headings, no bullet symbols other than "•".
- Use only the numbers and names in the data. If a section says unavailable or notAllowed, skip it.`;

/**
 * The day's briefing, generated once per person per IST day and cached;
 * `refresh` makes a new one (and counts as a message against the cap).
 */
export async function briefing(user, { refresh = false } = {}, now = new Date()) {
  const config = sprocketConfig();
  if (!config.enabled) return { enabled: false, message: OFF_MESSAGE };
  const key = briefKey(String(user._id), istDay(now));
  if (!refresh) {
    const cached = await readBrief(key);
    if (cached) return { enabled: true, ...cached, cached: true };
  }
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    const slot = await takeDailyMessage(user, config, now);
    if (!slot.allowed) return { enabled: true, error: friendlyError('cap', slot.cap) };
    if (await budgetExhausted(config, now)) return { enabled: true, error: friendlyError('budget') };

    const refs = new RefBook();
    const day = await gatherDay(user, refs, now);
    const instruction = BRIEF_INSTRUCTION.replace('{greeting}', greetingWord(now)).replace('{name}', firstName(user));
    try {
      const out = await runLoop({
        system: systemBlocks(user, roleLabelOf(user), now),
        messages: [{ role: 'user', content: `${instruction}\n\n<data>\n${JSON.stringify(day)}\n</data>` }],
        tools: [],
        runTool: async () => ({ content: '{}', isError: true }),
        config: { ...config, maxToolRounds: 0 },
      });
      await recordUsage({ costUsd: out.costUsd, usage: out.usage, kind: 'briefing' }, config, now);
      const value = { text: out.text, refs: refs.list(), generatedAt: now.toISOString() };
      if (out.text && out.stopReason !== 'refusal') await writeBrief(key, value);
      return { enabled: true, ...value, cached: false };
    } catch (err) {
      if (err instanceof SprocketError) return { enabled: true, error: friendlyError(err.reason) };
      throw err;
    }
  })();
  inFlight.set(key, job);
  try { return await job; } finally { inFlight.delete(key); }
}

// ── chat ────────────────────────────────────────────────────────────────────

const TOOL_LABELS = {
  my_tasks: 'Checking your tasks',
  my_follow_ups: 'Checking your follow-ups',
  my_leads: 'Ranking your leads',
  find_order: 'Looking up the order',
  search_products: 'Searching the catalogue',
  vehicle_fitment: 'Checking what fits',
  team_issues: 'Checking the team',
  orders_summary: 'Counting the orders',
  payments_summary: 'Adding up the payments',
  my_approvals: 'Checking payment requests',
  business_facts: 'Checking the facts sheet',
  team_work: 'Opening the work list',
  my_attendance: 'Checking your attendance',
  team_attendance: 'Checking attendance records',
};

/** The facts sheet for the cached prompt; a failed read never blocks an answer (the tool still works). */
async function factsBlock(now) {
  try {
    return factsPromptBlock(await activeFacts(), now);
  } catch (err) {
    console.error(`[Sprocket] facts sheet read failed: ${err.message}`);
    return null;
  }
}

/** Clean a typed message: text only, bounded, never empty. */
export function cleanMessage(raw) {
  const text = String(raw ?? '').split(String.fromCharCode(0)).join('').trim();
  if (!text) return null;
  return text.slice(0, MAX_MESSAGE_CHARS);
}

/**
 * One chat turn, streamed through `emit(event, data)`:
 *   status → { phase }, delta → { text }, tool → { label },
 *   done → { conversationId, messageId, refs, usage, mode }, error → { message }
 * Throws nothing for expected failures — they become an `error` event.
 *
 * mode 'call': the executive is on a live customer call — the Call-mode model,
 * effort and token cap, the read-out persona, the call tool set and a short
 * history. Same daily cap and monthly budget as any message.
 *
 * Resolves to counts for the route's log line: { mode, firstTokenMs, rounds }.
 */
export async function chat(user, { message, conversationId, mode = 'chat' }, emit, { signal, now = new Date() } = {}) {
  const onCall = mode === 'call';
  const base = sprocketConfig();
  const info = { mode: onCall ? 'call' : 'chat', firstTokenMs: null, rounds: 0 };
  if (!base.enabled) { emit('error', { message: OFF_MESSAGE, off: true }); return info; }
  const config = onCall ? callModeConfig(base) : base;
  const text = cleanMessage(message);
  if (!text) { emit('error', { message: 'Type a question for Sprocket.' }); return info; }

  const slot = await takeDailyMessage(user, config, now);
  if (!slot.allowed) { emit('error', { message: friendlyError('cap', slot.cap), cap: true }); return info; }
  if (await budgetExhausted(config, now)) { emit('error', { message: friendlyError('budget') }); return info; }

  let convo = conversationId ? await conversations.findOwned(conversationId, user._id) : null;
  if (!convo) convo = await conversations.create(user._id, now);
  const history = (convo.messages || []).slice(-(onCall ? CALL_HISTORY_TURNS_IN_PROMPT : HISTORY_TURNS_IN_PROMPT) * 2);
  // The window must start on a user turn.
  while (history.length && history[0].role !== 'user') history.shift();

  const refs = new RefBook();
  const facts = await factsBlock(now);
  const offered = onCall ? CALL_TOOL_DEFS : toolsFor(user);
  let out;
  try {
    out = await runLoop({
      system: systemBlocks(user, roleLabelOf(user), now, { mode: info.mode, facts }),
      messages: [
        ...history.map((m) => ({ role: m.role, content: stripMarkers(m.text) || '…' })),
        { role: 'user', content: text },
      ],
      tools: offered,
      // The offered tool set is also enforced here, not only by what the model was shown.
      runTool: (name, input) => (!offered.some((t) => t.name === name)
        ? { content: JSON.stringify({ error: 'unknown tool' }), isError: true }
        : runTool(name, input, { user, refs, now })),
      onText: (delta) => emit('delta', { text: delta }),
      onTool: (name) => emit('tool', { label: TOOL_LABELS[name] || 'Looking that up' }),
      config,
      signal,
    });
  } catch (err) {
    if (err instanceof SprocketError) { emit('error', { message: friendlyError(err.reason) }); return info; }
    throw err;
  }
  info.firstTokenMs = out.firstTokenMs;
  info.rounds = out.rounds;
  await recordUsage({ costUsd: out.costUsd, usage: out.usage, kind: info.mode }, config, now);
  if (out.stopReason === 'aborted') return info;

  const answer = out.stopReason === 'refusal' && !out.text
    ? friendlyError('refused')
    : out.text || 'Sorry, I could not find an answer to that.';
  const pair = [
    { role: 'user', text, at: now },
    { role: 'assistant', text: answer.slice(0, 12000), refs: refs.list(), ...(onCall ? { mode: 'call' } : {}), at: new Date() },
  ];
  let saved = await conversations.append(convo._id, user._id, pair, now);
  if (!saved) { // full: carry on in a fresh conversation
    convo = await conversations.create(user._id, now);
    saved = await conversations.append(convo._id, user._id, pair, now);
  }
  const assistantMsg = saved?.messages?.[saved.messages.length - 1];
  emit('done', {
    conversationId: String(convo._id),
    messageId: assistantMsg?._id ? String(assistantMsg._id) : null,
    refs: refs.list(),
    ...(out.stopReason === 'refusal' ? { replaceText: answer } : {}),
    usage: { used: slot.used, cap: slot.cap, remaining: slot.remaining },
    mode: info.mode,
  });
  return info;
}

// ── history & feedback ──────────────────────────────────────────────────────

const HISTORY_SHOWN = 40;

export async function latestConversation(user) {
  const convo = await conversations.latestFor(user._id);
  if (!convo) return { conversationId: null, messages: [] };
  return {
    conversationId: String(convo._id),
    messages: (convo.messages || []).slice(-HISTORY_SHOWN).map((m) => ({
      id: String(m._id), role: m.role, text: m.text, refs: m.refs || [], feedback: m.feedback || null, at: m.at,
      ...(m.mode === 'call' ? { mode: 'call' } : {}),
    })),
  };
}

export async function giveFeedback(user, { conversationId, messageId, feedback }) {
  const value = feedback === 'up' || feedback === 'down' ? feedback : null;
  return conversations.setFeedback(conversationId, user._id, messageId, value);
}
