/**
 * Runs the AI salesman over invented chats with the REAL model and prints what it would
 * say. Sends nothing and touches no database: the chat store, the catalogue and the
 * sender are all in memory here, and delivery is always "draft".
 *
 *   ANTHROPIC_API_KEY=… node scripts/rexa-eval/run.js [--runs 2] [--only 5,9] [--json out.json]
 *
 * About 1 to 2 US cents per chat per run. Run it before and after any change to
 * config/rexaPersona.js or services/rexa/. The pattern checks catch the known failures;
 * read the replies too.
 */
import fs from 'node:fs';
import { SCENARIOS, CATALOGUE, SITE } from './scenarios.js';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const RUNS = Math.max(1, Number(arg('runs', 1)) || 1);
const ONLY = String(arg('only', '')).split(',').filter(Boolean);

// Nothing here may reach a live service, whatever the shell's environment holds: keep
// only what Node needs and the model key, and use made-up values for the rest.
const KEEP = new Set(['PATH', 'HOME', 'TMPDIR', 'ANTHROPIC_API_KEY', 'AI_REPLY_MODEL']);
for (const k of Object.keys(process.env)) if (!KEEP.has(k)) delete process.env[k];
Object.assign(process.env, {
  NODE_ENV: 'test', RAZORPAY_KEY_ID: 'rzp_test_eval', RAZORPAY_KEY_SECRET: 'eval', RAZORPAY_WEBHOOK_SECRET: 'eval',
  AI_REPLY_MODE: 'shadow', AI_REPLY_STYLE: 'salesman', WHATSAPP_MODE: 'off', FRONTEND_URL: SITE,
  AI_REPLY_MODEL: process.env.AI_REPLY_MODEL || 'claude-sonnet-5-5',
});
if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(1); }

const rexa = await import('../../services/rexa/replyService.js');
const { REXA_TOOL_DEFS, runRexaTool } = await import('../../services/rexa/tools.js');
const { default: SearchService } = await import('../../services/searchService.js');
const { default: orderRepository } = await import('../../repositories/orderRepository.js');
const { isFirstContact } = await import('../../services/rexa/greeting.js');
const { assistantConfig, MODEL_HANDOFF_REASONS } = await import('../../config/whatsappAssistant.js');
const { toE164India } = await import('../../utils/identity.js');

const NEWEST = new Date('2027-01-04T06:00:00Z'); // a working Monday, 11:30 in India
const NOW = new Date(NEWEST.getTime() + 11 * 60_000); // past every wait

function chatOf({ chat, extra = {} }, phone) {
  const messages = chat.map(([min, who, text, opt = {}], i) => {
    const at = new Date(NEWEST.getTime() - min * 60_000 + i);
    const base = { _id: `m${i}`, text, at, type: opt.type || 'text' };
    if (who === 'c') return { ...base, dir: 'in', by: 'customer', waId: `in${i}`, state: opt.new ? 'pending' : 'answered' };
    if (who === 'ai') return { ...base, dir: 'out', by: 'assistant', state: 'sent', waId: `out${i}` };
    return { ...base, dir: 'out', by: 'staff', staffName: who, state: 'sent', waId: `out${i}` };
  });
  return {
    _id: phone, contactName: 'Test', paused: false, messages, ownerName: '',
    ...(extra.discountAskedAt ? { discountAskedAt: messages[0].at, handoff: { reason: 'discount', at: messages[1].at, summary: 'Asked for a discount' } } : {}),
  };
}

// The real tools run (services/rexa/tools.js); only the catalogue search under them is made up.
const squash = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
SearchService.searchProducts = async ({ q = '', vehicleModel = '' }) => {
  const words = String(q).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2).map((w) => w.replace(/s$/, ''));
  const products = CATALOGUE
    .filter(([name, , , , car]) => (!vehicleModel || car === squash(vehicleModel))
      && (words.length ? words.some((w) => squash(name).includes(w)) : !!vehicleModel))
    .map(([name, slug, price, stock]) => ({ name, slug, price, stock, isActive: true, brand: { name: 'Autobacs' } }));
  return { products, pagination: { total: products.length } };
};
// Orders: this made-up number has none.
orderRepository.findForDeliveryPhone = async () => [];

async function runOne(scenario, n) {
  // Its own made-up number each time: the daily cap is counted per number.
  const phone = `+9198765${String(10000 + n)}`;
  const conv = chatOf(scenario, phone);
  const sent = [];
  const calls = [];
  const noop = async () => true;
  const store = {
    acquireLease: async () => conv, get: async () => conv, releaseLease: noop, markInbound: async (_p, _ids, state, note) => { calls.push({ state, note }); },
    flagNeedsHuman: noop, flagForTeam: noop, pause: noop, autoResume: noop, commitAiReply: noop, commitWaitingNote: noop,
    appendOutbound: async (_p, m) => { sent.push(m); },
  };
  const channel = {
    name: 'Eval', conversations: store, config: () => assistantConfig(toE164India),
    deliveryPlan: () => ({ send: false, why: 'eval' }),
    send: async () => { throw new Error('the eval must never send'); }, SendError: class extends Error {},
    createLead: async () => null, enqueue: async () => { throw new Error('the eval must not queue'); },
    isOptedOut: async () => false, isFirstContact, systemBlocks: rexa.systemBlocks,
    tools: REXA_TOOL_DEFS, runTool: runRexaTool, toolLinks: () => [], checkDraft: () => null,
    waitingReasons: MODEL_HANDOFF_REASONS, usageKind: 'eval', notes: { window: '', greetingOnly: '' },
  };
  const res = await rexa.runReply(channel, phone, { now: NOW, finalAttempt: true });
  const last = sent.filter((m) => m.state !== 'blocked').at(-1);
  const reply = last?.text || '';
  const blocked = sent.filter((m) => m.state === 'blocked').map((m) => m.note);
  const problems = [
    ...(scenario.silent ? (reply ? ['spoke when nothing was needed'] : []) : reply ? [] : [`no reply (${res.status}${calls.at(-1)?.note ? `: ${calls.at(-1).note}` : ''})`]),
    ...blocked.map((b) => `held back: ${b}`),
    ...scenario.must.filter((re) => !re.test(reply)).map((re) => `missing ${re}`),
    ...scenario.mustNot.filter((re) => re.test(reply)).map((re) => `has ${re}`),
  ];
  return { id: scenario.id, ok: !problems.length, problems, reply, tools: last?.tools || [], handoff: res.handoff || null };
}

const picked = SCENARIOS.filter((s) => !ONLY.length || ONLY.some((o) => s.id.split('-')[0] === o));
const jobs = picked.flatMap((s) => Array.from({ length: RUNS }, () => s));
const results = new Array(jobs.length);
let next = 0;
await Promise.all(Array.from({ length: 13 }, async () => {
  while (next < jobs.length) { const i = next; next += 1; const t = Date.now(); results[i] = await runOne(jobs[i], i).catch((e) => ({ id: jobs[i].id, ok: false, problems: [e.message], reply: '' })); console.error(`${jobs[i].id} ${Math.round((Date.now() - t) / 1000)}s`); }
}));

const { monthSpendUsd } = await import('../../services/sprocket/limits.js');
for (const s of picked) {
  const mine = results.filter((r) => r.id === s.id);
  console.log(`\n## ${s.id}: ${mine.filter((r) => r.ok).length}/${mine.length} good. ${s.about}`);
  for (const r of mine) console.log(`${r.ok ? 'OK  ' : 'FAIL'} [${r.tools.join(',')}${r.handoff ? ` → ${r.handoff}` : ''}] ${r.problems.join(' | ')}\n     ${r.reply.replace(/\n+/g, '\n     ')}`);
}
const good = results.filter((r) => r.ok).length;
console.log(`\n${good}/${results.length} good. Cost about $${(await monthSpendUsd(NOW, assistantConfig(toE164India))).toFixed(3)}`);
if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(results, null, 2));
process.exit(0);
