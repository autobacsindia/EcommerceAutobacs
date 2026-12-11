/**
 * Sprocket Call mode and the business-facts sheet. The Claude API is a double
 * (no key, no network, no cost); Mongo is the in-memory server.
 *
 * What must hold:
 *   - Call mode runs on its own model / effort / per-round token cap (env-driven
 *     defaults: Haiku 5.5, low, 256) and keeps the SAME daily cap as any message
 *   - the call persona fixes the read-out format: one bold line, at most 3
 *     points, a source; no greeting or encouragement; "Not sure – ask <team>";
 *     stock as the coarse enum only — and it is byte-stable (cached)
 *   - the facts sheet rides in the cached system prompt while small, in a fixed
 *     order, and drops out (tool only) when it grows too big
 *   - business_facts is read-only, returns only active rows, filters by topic and
 *     query, flags old facts, and says "nothing" instead of inventing
 *   - in Call mode only the call tools run, even if the model asks for another
 *   - time to first token is measured and returned (counts only)
 */
import { jest } from '@jest/globals';

jest.setTimeout(120000);

// ── Claude API double ───────────────────────────────────────────────────────
class APIError extends Error { constructor(status, message = 'api error') { super(message); this.status = status; } }
class APIConnectionError extends APIError { constructor() { super(undefined, 'connection'); } }
class APIConnectionTimeoutError extends APIConnectionError {}
class AuthenticationError extends APIError { constructor() { super(401); } }
class PermissionDeniedError extends APIError { constructor() { super(403); } }
class RateLimitError extends APIError { constructor() { super(429); } }

const api = { calls: [], script: [] };
const message = (content, extra = {}) => ({
  model: 'claude-haiku-5-5',
  stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
  usage: { input_tokens: 300, output_tokens: 60, cache_read_input_tokens: 2000 },
  content,
  ...extra,
});
const text = (t) => message([{ type: 'text', text: t }]);
const stream = (params, options) => {
  api.calls.push({ params, options });
  const next = api.script.length ? api.script.shift() : text('**Yes.**\nSource: facts');
  const handlers = [];
  return {
    on(event, fn) { if (event === 'text') handlers.push(fn); return this; },
    async finalMessage() {
      if (next instanceof Error) throw next;
      for (const b of next.content) if (b.type === 'text') handlers.forEach((fn) => fn(b.text));
      return next;
    },
  };
};
class FakeAnthropic {
  constructor(opts) { this.opts = opts; this.messages = { stream }; this.beta = { messages: { stream } }; }
}
Object.assign(FakeAnthropic, {
  APIError, APIConnectionError, APIConnectionTimeoutError, AuthenticationError, PermissionDeniedError, RateLimitError,
});
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({ default: FakeAnthropic }));

const { default: User } = await import('../models/User.js');
const { default: SprocketFact } = await import('../models/SprocketFact.js');
const { default: SprocketConversation } = await import('../models/SprocketConversation.js');
const svc = await import('../services/sprocket/sprocketService.js');
const facts = await import('../services/sprocket/facts.js');
const {
  runTool, RefBook, TOOL_DEFS, CALL_TOOL_DEFS, toolsFor,
} = await import('../services/sprocket/tools.js');
const { CALL_PERSONA, PERSONA, systemBlocks } = await import('../services/sprocket/persona.js');
const limits = await import('../services/sprocket/limits.js');
const {
  sprocketConfig, callModeConfig, FACTS_IN_PROMPT_MAX_CHARS, MAX_FACTS,
} = await import('../config/sprocket.js');
const { runLoop, _resetClient } = await import('../services/sprocket/claudeLoop.js');

let n = 0;
const person = (role, staff, name) => {
  n += 1;
  return User.create({
    name, email: `call${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  }).then((u) => u.toObject());
};

const collector = () => {
  const events = [];
  const emit = (event, data) => events.push({ event, data });
  return { events, emit, of: (e) => events.filter((x) => x.event === e).map((x) => x.data) };
};

const NOW = new Date('2026-12-09T06:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const fact = (over = {}) => ({
  topic: 'delivery',
  question: 'How long does delivery take?',
  answer: '2–4 working days in Kerala, 4–7 days elsewhere.',
  ownerTeam: 'operations',
  lastCheckedAt: new Date(NOW.getTime() - 5 * DAY),
  ...over,
});

const ENV = { ...process.env };
let admin; let seller; let accounts;

beforeEach(async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  for (const k of Object.keys(process.env)) if (k.startsWith('SPROCKET_')) delete process.env[k];
  api.calls.length = 0;
  api.script.length = 0;
  limits._resetMemoryCounters();
  facts._resetFactsCache();
  _resetClient();
  admin = await person('admin', null, 'Owner Boss');
  seller = await person('staff', { team: 'sales', subRole: 'lead' }, 'Nevin Thomas');
  accounts = await person('staff', { team: 'accounts' }, 'Asha K');
});
afterAll(() => { process.env = ENV; });

// ── config ──────────────────────────────────────────────────────────────────

describe('Call-mode config', () => {
  it('defaults to Haiku 5.5, low effort, a small per-round cap and two lookups', () => {
    const c = callModeConfig();
    expect(c).toMatchObject({
      mode: 'call', model: 'claude-haiku-5-5', effort: 'low', maxTokens: 256, budgetPerRound: true, maxToolRounds: 2,
    });
    // The chat model is untouched.
    expect(sprocketConfig().model).toBe('claude-opus-5-5');
  });

  it('every value has an env override; bad values fall back to the default', () => {
    process.env.SPROCKET_CALL_MODEL = 'claude-sonnet-5-5';
    process.env.SPROCKET_CALL_EFFORT = 'medium';
    process.env.SPROCKET_CALL_MAX_TOKENS = '180';
    process.env.SPROCKET_CALL_MAX_TOOL_ROUNDS = 'lots';
    expect(callModeConfig()).toMatchObject({
      model: 'claude-sonnet-5-5', effort: 'medium', maxTokens: 180, maxToolRounds: 2,
    });
    process.env.SPROCKET_CALL_EFFORT = 'ludicrous';
    expect(callModeConfig().effort).toBe('low');
  });

  it('keeps the daily cap and the monthly budget of the base config', () => {
    process.env.SPROCKET_DAILY_MESSAGES = '7';
    const c = callModeConfig();
    expect(c.dailyMessages).toBe(7);
    expect(c.monthlyBudgetUsd).toBe(sprocketConfig().monthlyBudgetUsd);
  });
});

// ── persona ─────────────────────────────────────────────────────────────────

describe('the call persona', () => {
  it('fixes the read-out format: one bold line, at most 3 points, a source', () => {
    expect(CALL_PERSONA).toContain('**<one line the executive can read out');
    expect(CALL_PERSONA).toMatch(/at most 3 very short supporting points/);
    expect(CALL_PERSONA).toMatch(/^Source: /m);
  });

  it('bans greetings and encouragement, and says "Not sure – ask <team>" instead of guessing', () => {
    expect(CALL_PERSONA).toMatch(/No greeting, no thanks, no encouragement/);
    expect(CALL_PERSONA).toContain('**Not sure – ask <team>**');
    expect(CALL_PERSONA).toMatch(/Never guess/);
    // The chat coach voice does not leak in.
    expect(CALL_PERSONA).not.toMatch(/well-wisher|encouraging|motivat/i);
  });

  it('allows stock only as the coarse enum — never a quantity or a restock date', () => {
    expect(CALL_PERSONA).toMatch(/in stock, low stock, out of stock, or backorder/);
    expect(CALL_PERSONA).toMatch(/Never say a number of pieces/);
    expect(CALL_PERSONA).toMatch(/never invent a restock date/);
  });

  it('is byte-stable: no date, name or per-request text (it sits in the cached prefix)', () => {
    const a = systemBlocks(seller, 'GTM', NOW, { mode: 'call' });
    const b = systemBlocks(admin, 'the admin', new Date(NOW.getTime() + 3 * DAY), { mode: 'call' });
    expect(a[0]).toEqual(b[0]);
    expect(a[0].text).toBe(CALL_PERSONA);
    expect(a[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(CALL_PERSONA).not.toMatch(/Nevin|2026/);
    // Chat mode is unchanged.
    expect(systemBlocks(seller, 'GTM', NOW)[0].text).toBe(PERSONA);
  });

  it('the facts block gets its own cache breakpoint, before the per-person block', () => {
    const blocks = systemBlocks(seller, 'GTM', NOW, { mode: 'call', facts: 'FACTS' });
    expect(blocks.map((b) => Boolean(b.cache_control))).toEqual([true, true, false]);
    expect(blocks[1].text).toBe('FACTS');
    expect(blocks[2].text).toMatch(/Nevin/);
  });
});

// ── facts sheet ─────────────────────────────────────────────────────────────

describe('the facts sheet in the prompt', () => {
  it('is in a fixed order, quotes each answer with its owner team and date, and flags old facts', () => {
    const rows = [
      { ...fact(), _id: 'a' },
      { ...fact({ topic: 'warranty', question: 'Warranty?', answer: '1 year on electronics.', ownerTeam: 'procurement', lastCheckedAt: new Date(NOW.getTime() - 120 * DAY) }), _id: 'b' },
    ];
    const block = facts.factsPromptBlock(rows, NOW);
    expect(block).toContain('[Delivery time & charges] Q: How long does delivery take? A: 2–4 working days in Kerala, 4–7 days elsewhere. (owner: Operations; checked 2026-12-04)');
    expect(block).toContain('(owner: Procurement; checked 2026-08-11; may be out of date)');
    expect(facts.factsPromptBlock(rows, NOW)).toBe(block); // same sheet → same bytes
  });

  it('is left out when empty or too big for the prompt (the tool still covers it)', () => {
    expect(facts.factsPromptBlock([], NOW)).toBeNull();
    const big = Array.from({ length: 60 }, (_, i) => ({ ...fact({ answer: 'x'.repeat(250) }), _id: String(i) }));
    expect(big.map((r) => r.answer).join('').length).toBeGreaterThan(FACTS_IN_PROMPT_MAX_CHARS);
    expect(facts.factsPromptBlock(big, NOW)).toBeNull();
  });
});

describe('business_facts tool', () => {
  beforeEach(async () => {
    await SprocketFact.create([
      fact(),
      fact({ topic: 'cod', question: 'Is cash on delivery available?', answer: 'Yes, up to ₹5,000.', ownerTeam: 'operations' }),
      fact({ topic: 'warranty', question: 'Is there a warranty?', answer: '1 year on electronics.', ownerTeam: 'procurement', lastCheckedAt: new Date(Date.now() - 200 * DAY) }),
      fact({ topic: 'gst', question: 'Do you give a GST bill?', answer: 'Old rule.', ownerTeam: 'accounts', active: false }),
    ]);
  });
  const call = (user, input) => runTool('business_facts', input, { user, refs: new RefBook(), now: new Date() })
    .then((r) => ({ ...r, body: JSON.parse(r.content) }));

  it('any staff member can read it; only active facts are returned', async () => {
    const { body } = await call(accounts, {});
    expect(body.facts.map((f) => f.topic).sort()).toEqual(['Cash on delivery', 'Delivery time & charges', 'Warranty']);
    expect(JSON.stringify(body)).not.toContain('Old rule');
    expect(JSON.stringify(body)).not.toMatch(/_id|updatedBy/);
  });

  it('filters by topic, ranks by query words, and flags old facts', async () => {
    expect((await call(seller, { topic: 'cod' })).body.facts).toEqual([
      expect.objectContaining({ answer: 'Yes, up to ₹5,000.', ownerTeam: 'Operations' }),
    ]);
    const byWords = (await call(seller, { query: 'warranty on electronics' })).body.facts;
    expect(byWords[0]).toMatchObject({ topic: 'Warranty', mayBeOutOfDate: true });
  });

  it('nothing on the sheet → says so and tells the model not to guess', async () => {
    const { body } = await call(seller, { query: 'drone flights to mars' });
    expect(body).toMatchObject({ facts: [], none: true, message: expect.stringMatching(/Do not guess.*Not sure – ask/) });
  });

  it('rejects an unknown topic before running', async () => {
    const r = await call(seller, { topic: 'pizza' });
    expect(r.isError).toBe(true);
  });

  it('is the last tool, and Call mode offers only the call tools', () => {
    expect(TOOL_DEFS[TOOL_DEFS.length - 1].name).toBe('business_facts');
    expect(CALL_TOOL_DEFS.map((t) => t.name)).toEqual(['find_order', 'search_products', 'vehicle_fitment', 'business_facts']);
  });
});

describe('facts admin', () => {
  it('validates input, stamps lastCheckedAt on create and on a new answer, not on a toggle', async () => {
    expect(() => facts.cleanFact({ topic: 'cod', question: 'q', answer: '', ownerTeam: 'sales' })).toThrow(/answer is empty/);
    expect(() => facts.cleanFact({ topic: 'cod', question: 'q', answer: 'a', ownerTeam: 'nobody' })).toThrow(/team/);
    expect(() => facts.cleanFact({ topic: 'cod', question: 'q', answer: 'a'.repeat(301), ownerTeam: 'sales' })).toThrow(/under 300/);

    const t0 = new Date('2026-12-01T05:00:00Z');
    const made = await facts.createFact(admin, { topic: 'cod', question: ' Is  COD ok? ', answer: 'Yes.', ownerTeam: 'operations' }, t0);
    expect(made).toMatchObject({ question: 'Is COD ok?', lastCheckedAt: t0, active: true });

    const off = await facts.updateFact(admin, made.id, { active: false }, new Date('2026-12-05T05:00:00Z'));
    expect(off.lastCheckedAt).toEqual(t0);
    const t2 = new Date('2026-12-06T05:00:00Z');
    expect((await facts.updateFact(admin, made.id, { answer: 'Yes, up to ₹5,000.' }, t2)).lastCheckedAt).toEqual(t2);
    const t3 = new Date('2026-12-08T05:00:00Z');
    expect((await facts.markFactChecked(admin, made.id, t3)).lastCheckedAt).toEqual(t3);
    await expect(facts.updateFact(admin, made.id, {})).rejects.toThrow(/Nothing to change/);
    await expect(facts.deleteFact('0'.repeat(24))).rejects.toMatchObject({ statusCode: 404 });
  });

  it('a write clears the cached sheet at once', async () => {
    expect(await facts.activeFacts()).toHaveLength(0);
    await facts.createFact(admin, { topic: 'store', question: 'Store hours?', answer: '10 am – 7 pm, Mon–Sat.', ownerTeam: 'sales' });
    expect(await facts.activeFacts()).toHaveLength(1);
  });

  it('the sheet is bounded', async () => {
    await SprocketFact.insertMany(Array.from({ length: MAX_FACTS }, () => fact()));
    await expect(facts.createFact(admin, { topic: 'cod', question: 'q', answer: 'a', ownerTeam: 'sales' }))
      .rejects.toMatchObject({ statusCode: 409 });
  });
});

// ── a call turn ─────────────────────────────────────────────────────────────

describe('a Call-mode turn', () => {
  it('uses the call model, effort, cap, persona, facts and tools; saves the answer as a call', async () => {
    await SprocketFact.create(fact({ topic: 'cod', question: 'COD?', answer: 'Yes, up to ₹5,000.' }));
    api.script.push(text('**Yes, cash on delivery is available up to ₹5,000.**\nSource: Cash on delivery'));

    const c = collector();
    const info = await svc.chat(seller, { message: 'cod?', mode: 'call' }, c.emit);

    const { params } = api.calls[0];
    expect(params).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 256, output_config: { effort: 'low' } });
    expect(params.system[0].text).toBe(CALL_PERSONA);
    expect(params.system[1].text).toContain('A: Yes, up to ₹5,000.');
    expect(params.tools.map((t) => t.name)).toEqual(CALL_TOOL_DEFS.map((t) => t.name));
    // No server-side fallback on Haiku (the API has none for it).
    expect(params.fallbacks).toBeUndefined();

    const [done] = c.of('done');
    expect(done.mode).toBe('call');
    expect(info).toMatchObject({ mode: 'call', rounds: 1, firstTokenMs: expect.any(Number) });
    const saved = await SprocketConversation.findById(done.conversationId).lean();
    expect(saved.messages[1].mode).toBe('call');
    expect((await svc.latestConversation(seller)).messages[1].mode).toBe('call');
  });

  it('chat mode also gets the facts sheet, with the chat persona and the seller\'s tools', async () => {
    await SprocketFact.create(fact());
    await svc.chat(seller, { message: 'delivery time?' }, collector().emit);
    const { params } = api.calls[0];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.system[0].text).toBe(PERSONA);
    expect(params.system[1].text).toContain('2–4 working days in Kerala');
    expect(params.tools.map((t) => t.name)).toEqual(toolsFor(seller).map((t) => t.name));
    expect(params.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['my_leads', 'my_attendance']));
  });

  it('runs only the call tools, even if the model asks for another one', async () => {
    api.script.push(message([{ type: 'tool_use', id: 'toolu_1', name: 'my_leads', input: {} }]));
    api.script.push(text('**Not sure – ask GTM**'));
    await svc.chat(seller, { message: 'leads?', mode: 'call' }, collector().emit);
    const result = api.calls[1].params.messages.at(-1).content[0];
    expect(result).toMatchObject({ type: 'tool_result', is_error: true });
    expect(result.content).toContain('unknown tool');
  });

  it('a lookup round does not shrink the answer round (the cap is per round), and lookups are bounded', async () => {
    for (let i = 0; i < 5; i += 1) {
      api.script.push(message([{ type: 'tool_use', id: `toolu_${i}`, name: 'business_facts', input: {} }], { usage: { output_tokens: 200 } }));
    }
    await svc.chat(seller, { message: 'loop', mode: 'call' }, collector().emit);
    expect(api.calls.map((x) => x.params.max_tokens)).toEqual([256, 256, 256]);
    expect(api.calls).toHaveLength(callModeConfig().maxToolRounds + 1);
  });

  it('sends only the last 2 turns of history', async () => {
    const c = collector();
    for (let i = 0; i < 4; i += 1) {
      await svc.chat(seller, { message: `q${i}`, conversationId: c.of('done').at(-1)?.conversationId, mode: 'chat' }, c.emit);
    }
    api.calls.length = 0;
    await svc.chat(seller, { message: 'now on a call', conversationId: c.of('done').at(-1).conversationId, mode: 'call' }, c.emit);
    const sent = api.calls[0].params.messages;
    expect(sent).toHaveLength(2 * 2 + 1);
    expect(sent[0].content).toBe('q2');
  });

  it('counts against the same daily cap: no separate allowance for calls', async () => {
    process.env.SPROCKET_DAILY_MESSAGES = '1';
    await svc.chat(seller, { message: 'one', mode: 'call' }, collector().emit);
    const c = collector();
    await svc.chat(seller, { message: 'two', mode: 'call' }, c.emit);
    expect(c.of('error')[0]).toMatchObject({ cap: true });
    expect(api.calls).toHaveLength(1);
  });

  it('a failed facts read does not block the answer', async () => {
    const spy = jest.spyOn(SprocketFact, 'find').mockImplementation(() => { throw new Error('db down'); });
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const c = collector();
      await svc.chat(seller, { message: 'cod?', mode: 'call' }, c.emit);
      expect(c.of('done')).toHaveLength(1);
      expect(api.calls[0].params.system).toHaveLength(2); // persona + who/when, no facts block
    } finally {
      spy.mockRestore();
      err.mockRestore();
    }
  });
});

describe('time to first token', () => {
  it('is measured from the start of the turn to the first text, across tool rounds', async () => {
    let t = 1000;
    const clock = () => t;
    api.script.push(message([{ type: 'tool_use', id: 'toolu_1', name: 'business_facts', input: {} }]));
    api.script.push(text('**Yes.**'));
    const out = await runLoop({
      system: [], messages: [{ role: 'user', content: 'x' }], tools: CALL_TOOL_DEFS,
      runTool: async () => { t += 700; return { content: '{}' }; },
      config: { ...callModeConfig(), timeoutMs: 1000 },
      clock,
    });
    expect(out.firstTokenMs).toBe(700);
    expect(out.rounds).toBe(2);
  });

  it('is null when nothing was written', async () => {
    api.script.push(message([]));
    const out = await runLoop({
      system: [], messages: [{ role: 'user', content: 'x' }], tools: [], runTool: async () => ({ content: '{}' }),
      config: callModeConfig(),
    });
    expect(out.firstTokenMs).toBeNull();
  });
});
