/**
 * AI_REPLY_STYLE=salesman — the 24-hour AI salesman (services/rexa/replyService.js).
 * Claude and Waplify are doubles: no key, no network, NO WhatsApp message to anyone.
 * Mongo is the real in-memory server.
 *
 * What must hold:
 *   - a salesperson on the chat wins: a recent panel reply keeps the AI quiet, and it
 *     answers once that person has been quiet AI_HUMAN_ACTIVE_MINUTES
 *   - a person replying while the AI writes → the AI sends nothing (one atomic gate)
 *   - a webhook retry → one stored message, one reply
 *   - prices and stock only from the catalogue tools; a made-up price is never sent
 *   - a discount or a complaint goes to a person (paused, "needs a person", a lead)
 *   - AI_REPLY_MODE=off sends nothing
 *   - it writes as the team, on Haiku by default
 */
import { jest } from '@jest/globals';

jest.setTimeout(120000);

class APIError extends Error { constructor(status, message = 'api error') { super(message); this.status = status; } }
class APIConnectionError extends APIError { constructor() { super(undefined, 'connection'); } }
class APIConnectionTimeoutError extends APIConnectionError {}
class AuthenticationError extends APIError { constructor() { super(401); } }
class PermissionDeniedError extends APIError { constructor() { super(403); } }
class RateLimitError extends APIError { constructor() { super(429); } }

const api = { calls: [], script: [] };
const message = (content, extra = {}) => ({
  model: 'claude-opus-5-5',
  stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
  usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 800 },
  content,
  ...extra,
});
const text = (t) => message([{ type: 'text', text: t }]);
let toolN = 0;
const useTool = (name, input = {}, lead = '') => {
  toolN += 1;
  return message([...(lead ? [{ type: 'text', text: lead }] : []), { type: 'tool_use', id: `toolu_${toolN}`, name, input }]);
};
const stream = (params, options) => {
  api.calls.push({ params: JSON.parse(JSON.stringify(params)), options });
  const next = api.script.length ? api.script.shift() : text('Hello! How can I help you today?');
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

const { default: Lead } = await import('../models/Lead.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: SearchService } = await import('../services/searchService.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const rexa = await import('../services/rexa/replyService.js');
const limits = await import('../services/sprocket/limits.js');
const { assistantConfig, _resetAssistantWarnings } = await import('../config/whatsappAssistant.js');
const { _resetClient } = await import('../services/sprocket/claudeLoop.js');
const { toE164India } = await import('../utils/identity.js');


const SITE = 'https://shop.autobacs.test';
const RAVI = '+919876543210';
const MEENA = '+919812345678';
const NOW = new Date('2026-12-07T06:00:00Z'); // Monday 11:30 IST

const ENV = { ...process.env };
const ENV_KEYS = [
  'AI_REPLY_MODE', 'AI_REPLY_ALLOWLIST', 'AI_REPLY_NAME', 'AI_REPLY_MODEL', 'AI_REPLY_DAILY_PER_NUMBER',
  'AI_REPLY_MONTHLY_BUDGET_USD', 'AI_REPLY_DEBOUNCE_MS', 'WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WAPLIFY_API_KEY',
  'WHATSAPP_TEST_RECIPIENTS', 'REDIS_URL', 'QUEUE_REDIS_URL', 'FRONTEND_URL', 'ANTHROPIC_API_KEY', 'AI_REPLY_STYLE',
];

// ── Waplify double ──────────────────────────────────────────────────────────
const waplify = { sent: [], next: [] };
const fetchImpl = async (url, init) => {
  waplify.sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
  const r = waplify.next.length ? waplify.next.shift() : { status: 200, json: { status: 'success', message_id: `wamid.out${waplify.sent.length}` } };
  if (r instanceof Error) throw r;
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json };
};

// ── catalogue double: what Atlas Search would return ────────────────────────
const CATALOGUE = [
  { name: 'Thar 7D Floor Mats', slug: 'thar-7d-floor-mats', price: 4499, originalPrice: 5999, stock: 'in', brand: { name: 'Autobacs' }, isActive: true },
  { name: 'Thar Seat Covers Nappa', slug: 'thar-seat-covers-nappa', price: 12499, stock: 'out', brand: { name: 'Autobacs' }, isActive: true },
  { name: 'Unpublished Draft Mat', slug: 'draft-mat', price: 99, stock: 'in', isActive: false },
];

let msgN = 0;
const inbound = (phone, content, extra = {}) => {
  msgN += 1;
  return {
    message_id: `wamid.in${msgN}`, contact_phone: phone.replace('+', ''), contact_name: 'Ravi K',
    content, message_type: 'text', ...extra,
  };
};
const say = (phone, content, extra) => rexa.acceptInbound(inbound(phone, content, extra), NOW);
// The AI waits 3 minutes (office hours) for a person before it answers; by default the
// job runs just after that, as BullMQ would.
const READY_MS = 3 * 60_000 + 5000;
const reply = (phone, opts = {}) => rexa.processReply({ phone }, { now: new Date(NOW.getTime() + READY_MS), fetchImpl, ...opts });
const chat = (phone) => WhatsAppConversation.findById(phone).lean();
const out = (c) => c.messages.filter((m) => m.dir === 'out');

const liveEnv = () => {
  process.env.AI_REPLY_MODE = 'live';
  process.env.WHATSAPP_MODE = 'live';
  process.env.WHATSAPP_PROVIDER = 'waplify';
  process.env.WAPLIFY_API_KEY = 'wk-test-not-real';
};

const MIN = 60_000;
const at = (ms) => new Date(NOW.getTime() + ms);
const staffSays = (phone, when, name = 'Akash') => conversations.claimStaffSend(
  phone, `k${Math.random().toString(36).slice(2, 10)}`, { text: 'Hi, which car is it for?', staffName: name, pause: false }, when,
);

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  delete process.env.AI_HUMAN_ACTIVE_MINUTES;
  process.env.AI_REPLY_STYLE = 'salesman';
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  process.env.FRONTEND_URL = SITE;
  api.calls.length = 0;
  api.script.length = 0;
  waplify.sent.length = 0;
  waplify.next.length = 0;
  limits._resetMemoryCounters();
  _resetClient();
  _resetAssistantWarnings();
  jest.spyOn(SearchService, 'searchProducts').mockImplementation(async (params) => {
    const q = String(params.q || '').toLowerCase();
    const products = CATALOGUE.filter((p) => !q || q.split(/\s+/).some((w) => p.name.toLowerCase().includes(w)));
    return { products, pagination: { total: products.length } };
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => { process.env = ENV; });

describe('switches and defaults', () => {
  it('AI_REPLY_MODE=off: the message is stored for the panel, but no model call and nothing sent', async () => {
    expect(await say(RAVI, 'Thar mats?')).toBe('new');
    expect(await reply(RAVI)).toEqual({ status: 'off' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    expect((await chat(RAVI)).messages[0].state).toBe('pending');
  });

  it('runs on Haiku unless AI_REPLY_MODEL says otherwise; 30 minutes is the human window', () => {
    liveEnv();
    const c = assistantConfig(toE164India);
    expect(c.style).toBe('salesman');
    expect(c.model).toBe('claude-haiku-5-5');
    expect(c.humanActiveMs).toBe(30 * MIN);
    process.env.AI_REPLY_MODEL = 'claude-sonnet-5-5';
    process.env.AI_HUMAN_ACTIVE_MINUTES = '45';
    expect(assistantConfig(toE164India)).toMatchObject({ model: 'claude-sonnet-5-5', humanActiveMs: 45 * MIN });
  });

  it('writes as the team, with the salesman instructions, on Haiku', async () => {
    liveEnv();
    api.script.push(text('Which car is it for, and what are you looking for?'));
    await say(RAVI, 'Need floor mats');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    const call = api.calls[0].params;
    expect(call.model).toBe('claude-haiku-5-5');
    expect(call.system[0].text).toMatch(/You reply on WhatsApp for the sales team/);
    expect(call.system[0].text).toMatch(/Never give yourself a personal name/);
    expect(call.system[0].text).not.toMatch(/\{name\}/);
    expect(waplify.sent).toHaveLength(1);
  });
});

describe('the salesperson wins', () => {
  beforeEach(liveEnv);

  it('a salesperson replied 10 minutes ago: no AI reply now, the message waits', async () => {
    await say(RAVI, 'Hi');
    expect(await staffSays(RAVI, at(-10 * MIN))).toBe('new');
    await say(RAVI, 'Do you have Thar mats?');
    expect(await reply(RAVI)).toMatchObject({ status: 'human_active' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    const c = await chat(RAVI);
    expect(c.messages.filter((m) => m.dir === 'in').at(-1).state).toBe('pending');
    expect(c.paused).toBe(false);
    expect(c.needsHuman).toBe(false);
  });

  it('the salesperson is away: after TEN minutes with no answer from them, the AI answers', async () => {
    // Owner 2026-12-16: one minute talked over salespeople who were checking stock.
    await say(RAVI, 'Hi'); // a chat must exist before anyone can reply to it
    await staffSays(RAVI, at(-10 * MIN));
    await say(RAVI, 'Do you have Thar mats?');
    expect(await reply(RAVI, { now: at(61 * 1000) })).toMatchObject({ status: 'human_active' });
    expect(await reply(RAVI, { now: at(9 * MIN) })).toMatchObject({ status: 'human_active', dueAt: at(10 * MIN) });
    expect(api.calls).toHaveLength(0);
    api.script.push(text('Yes, we have Thar mats. Which year is your Thar?'));
    expect(await reply(RAVI, { now: at(10 * MIN + 1000) })).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('the salesperson replied 40 minutes ago (away): the AI answers', async () => {
    await say(RAVI, 'Hi');
    expect(await staffSays(RAVI, at(-40 * MIN))).toBe('new');
    await say(RAVI, 'Hello?');
    api.script.push(text('Hi! How can we help you today? Which car do you drive?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(1);
    expect(out(await chat(RAVI)).at(-1)).toMatchObject({ by: 'assistant', state: 'sent' });
  });

  it('nobody from the team ever replied: the AI answers', async () => {
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Need seat covers');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
  });

  it('the salesperson answered the message before the AI job ran: the AI sends nothing', async () => {
    await say(RAVI, 'Hi');
    await staffSays(RAVI, at(1000));
    expect(await reply(RAVI, { now: at(5 * MIN) })).toEqual({ status: 'staff_replied' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    expect((await chat(RAVI)).messages.find((m) => m.dir === 'in').state).toBe('skipped');
  });

  // Found 2026-12-21 before switching the AI back on: a team reply to an EARLIER message
  // also counted as the answer to the customer's next one, so nobody answered it.
  it('the customer writes again after the salesperson replied, and gets no answer: the AI answers that message', async () => {
    await say(RAVI, 'Hi, seat covers?');
    await conversations.claimStaffSend(RAVI, 'k-between', { text: 'Hi, which car is it for?', staffName: 'Akash', pause: false }, at(MIN));
    await conversations.settleStaffSend(RAVI, 'k-between', { state: 'sent' });
    await rexa.acceptInbound(inbound(RAVI, 'For my Thar. Price?'), at(2 * MIN));
    // The first job runs: the salesperson is on the chat, so the new message waits 10 minutes.
    expect(await reply(RAVI, { now: at(3 * MIN + 5000) })).toMatchObject({ status: 'human_active', dueAt: at(12 * MIN) });
    expect((await chat(RAVI)).messages.filter((m) => m.dir === 'in').map((m) => m.state)).toEqual(['skipped', 'pending']);
    api.script.push(text('Our team will share the best covers for your Thar. Which year is it?'));
    expect(await reply(RAVI, { now: at(12 * MIN + 1000) })).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(1);
    // The model still sees the earlier question and the salesperson's reply.
    expect(JSON.stringify(api.calls[0].params.messages)).toMatch(/seat covers\?.*which car is it for.*For my Thar/i);
  });

  it('messages left from when the AI was off, answered by the team since, do not silence a new one', async () => {
    process.env.AI_REPLY_MODE = 'off';
    await rexa.acceptInbound(inbound(RAVI, 'Do you have mats?'), at(-3 * 24 * 60 * MIN));
    await staffSays(RAVI, at(-3 * 24 * 60 * MIN + 5 * MIN));
    process.env.AI_REPLY_MODE = 'live';
    await say(RAVI, 'Can you help me with seat covers?');
    api.script.push(text('Happy to help. Which car do you drive?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(1);
  });

  it("the salesperson's reply FAILED to send: the AI still answers, so the customer is not left with nobody", async () => {
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Need seat covers');
    const key = 'k-failed-reply';
    await conversations.claimStaffSend(RAVI, key, { text: 'Hi!', staffName: 'Akash', pause: false }, at(1000));
    await conversations.settleStaffSend(RAVI, key, { state: 'failed', note: 'Not sent: window closed' });
    expect(await reply(RAVI, { now: at(5 * MIN) })).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('a failed reply in commitAiReply does not count as a person on the chat', async () => {
    await say(RAVI, 'Need seat covers');
    const c0 = await chat(RAVI);
    const waIds = c0.messages.filter((m) => m.dir === 'in').map((m) => m.waId);
    const key = 'k-failed-2';
    await conversations.claimStaffSend(RAVI, key, { text: 'Hi', staffName: 'Akash', pause: false }, at(1000));
    await conversations.settleStaffSend(RAVI, key, { state: 'failed', note: 'x' });
    expect(await conversations.commitAiReply(RAVI, waIds, NOW)).toBe(true);
  });

  it('the salesperson types while the AI is writing: the AI stops, nothing sent, chat not paused', async () => {
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Need seat covers');
    const realCommit = conversations.commitAiReply;
    const spy = jest.spyOn(conversations, 'commitAiReply').mockImplementationOnce(async (p, ids, since) => {
      await staffSays(p, NOW);
      return realCommit.call(conversations, p, ids, since);
    });
    expect(await reply(RAVI)).toEqual({ status: 'paused' });
    spy.mockRestore();
    expect(waplify.sent).toHaveLength(0);
    const c = await chat(RAVI);
    expect(c.paused).toBe(false);
    expect(c.messages.find((m) => m.dir === 'in').state).toBe('skipped');
    expect(out(c).map((m) => m.by)).toEqual(['staff']);
  });

  it('humanOnChat reads only team replies, and only the latest one', () => {
    const config = { humanActiveMs: 30 * MIN };
    const since = NOW;
    const conv = (msgs) => ({ messages: msgs });
    expect(rexa.humanOnChat(conv([{ dir: 'out', by: 'assistant', at: at(-MIN) }]), since, config, NOW)).toEqual({});
    expect(rexa.humanOnChat(conv([
      { dir: 'out', by: 'staff', staffName: 'Akash', at: at(-50 * MIN) },
      { dir: 'out', by: 'staff', staffName: 'Abhijith', at: at(-5 * MIN) },
    ]), since, config, NOW)).toMatchObject({ name: 'Abhijith', activeUntil: at(25 * MIN).getTime() });
    expect(rexa.humanOnChat(conv([{ dir: 'out', by: 'staff', at: at(MIN) }]), since, config, NOW)).toMatchObject({ answered: true, name: 'A team member' });
    // A reply that failed to send is not a person on the chat.
    expect(rexa.humanOnChat(conv([{ dir: 'out', by: 'staff', state: 'failed', at: at(MIN) }]), since, config, NOW)).toEqual({});
  });
});

describe('one reply per customer message', () => {
  beforeEach(liveEnv);

  it('the same webhook delivered twice: one stored message, one model call, one reply', async () => {
    const msg = inbound(RAVI, 'Need seat covers');
    expect(await rexa.acceptInbound(msg, NOW)).toBe('new');
    expect(await rexa.acceptInbound(msg, NOW)).toBe('duplicate');
    api.script.push(text('Hi! Which car is it for?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(await reply(RAVI)).toEqual({ status: 'nothing' });
    expect(api.calls).toHaveLength(1);
    expect(waplify.sent).toHaveLength(1);
    expect((await chat(RAVI)).messages.filter((m) => m.dir === 'in')).toHaveLength(1);
  });
});

describe('"allow calls" taps get no reply', () => {
  beforeEach(liveEnv);
  const tap = (phone) => say(phone, 'Allowed calls for 7 days', { message_type: 'call_permission_reply' });

  it('a tap on its own: stored for the panel, no model call, nothing sent, chat not paused', async () => {
    expect(await tap(RAVI)).toBe('new');
    expect(await reply(RAVI)).toEqual({ status: 'call_permission' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    const c = await chat(RAVI);
    expect(c.paused).toBeFalsy();
    const [m] = c.messages.filter((x) => x.dir === 'in');
    expect(m).toMatchObject({ text: 'Allowed calls for 7 days', state: 'skipped' });
  });

  it('a tap next to a real question: only the question reaches the model, one reply', async () => {
    await say(RAVI, 'Need seat covers');
    await tap(RAVI);
    api.script.push(text('Hi! Which car is it for?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(api.calls).toHaveLength(1);
    expect(JSON.stringify(api.calls[0].params.messages)).not.toMatch(/Allowed calls|photo, voice note/);
    expect(waplify.sent).toHaveLength(1);
  });
});

describe('prices and stock come only from the catalogue', () => {
  beforeEach(liveEnv);

  it('quotes the catalogue price and stock it looked up', async () => {
    api.script.push(useTool('find_products', { query: 'Thar floor mats' }));
    api.script.push(text(`The Thar 7D Floor Mats are ₹4,499 and in stock.\n${SITE}/products/thar-7d-floor-mats\nShall I check seat covers too?`));
    await say(RAVI, 'Thar mats price?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(waplify.sent[0].body.message).toMatch(/₹4,499/);
  });

  it('a price no lookup returned is held back; the customer gets the hand-over line and a person is told', async () => {
    api.script.push(text('The Thar mats are ₹3,999 today.'));
    await say(RAVI, 'Thar mats price?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent', handoff: 'unverified_reply' });
    expect(waplify.sent[0].body.message).not.toMatch(/3,999/);
    const c = await chat(RAVI);
    expect(out(c).find((m) => m.state === 'blocked').text).toMatch(/3,999/);
    expect(c.paused).toBe(true);
    expect(c.needsHuman).toBe(true);
  });
});

describe('each product only once per chat (owner 2026-12-16)', () => {
  beforeEach(liveEnv);
  const MATS = `${SITE}/products/thar-7d-floor-mats`;
  const firstAnswer = async () => {
    api.script.push(useTool('find_products', { query: 'Thar floor mats' }));
    api.script.push(text(`Thar 7D Floor Mats ₹4,499, in stock.\n${MATS}`));
    await say(RAVI, 'Thar mats price?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
  };

  it('the search tells the AI the product was already sent, without its link', async () => {
    await firstAnswer();
    api.script.push(useTool('find_products', { query: 'Thar floor mats' }));
    api.script.push(text('Glad to help. The one I sent above is in stock.'));
    await say(RAVI, 'is it good quality?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    const toolResult = JSON.stringify(api.calls.at(-1).params.messages.at(-1));
    expect(toolResult).toMatch(/alreadySentInThisChat/);
    expect(toolResult).not.toMatch(/thar-7d-floor-mats/); // the tool result carries no link to repeat
  });

  it('a reply that would repeat the same product (name, price, link) is cut down to the new part', async () => {
    await firstAnswer();
    api.script.push(text(`Sure! Thar 7D Floor Mats ₹4,499\n${MATS}\nThey are waterproof and fit all Thar models.`));
    await say(RAVI, 'are they waterproof?');
    await reply(RAVI);
    const sent = waplify.sent.at(-1).body.message;
    expect(sent).toMatch(/waterproof and fit/);
    expect(sent).not.toMatch(/thar-7d-floor-mats/);
    expect(sent).not.toMatch(/4,499/);
  });

  it('a reply that is ONLY the same product again sends nothing', async () => {
    await firstAnswer();
    api.script.push(text(`Thar 7D Floor Mats ₹4,499\n${MATS}`));
    await say(RAVI, 'hello');
    expect(await reply(RAVI)).toMatchObject({ status: 'repeat' });
    expect(waplify.sent).toHaveLength(1);
    const c = await chat(RAVI);
    expect(c.messages.filter((m) => m.dir === 'in').at(-1)).toMatchObject({ state: 'skipped', note: rexa.REPEAT_NOTE });
  });

  it('the exact same message twice: the second is not sent', async () => {
    await firstAnswer();
    api.script.push(text(`Thar 7D Floor Mats ₹4,499, in stock.\n${MATS}`));
    await say(RAVI, 'hello');
    expect(await reply(RAVI)).toMatchObject({ status: 'repeat' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('the customer asks for the link again: then it is sent', async () => {
    await firstAnswer();
    api.script.push(text(`Here it is again:\n${MATS}`));
    await say(RAVI, 'send the link again please');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(waplify.sent.at(-1).body.message).toMatch(/thar-7d-floor-mats/);
  });

  it('a NEW product is still sent normally', async () => {
    await firstAnswer();
    api.script.push(useTool('find_products', { query: 'Thar seat covers' }));
    api.script.push(text(`Thar Seat Covers Nappa ₹12,499, out of stock right now.\n${SITE}/products/thar-seat-covers-nappa`));
    await say(RAVI, 'seat covers?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(waplify.sent.at(-1).body.message).toMatch(/seat-covers-nappa/);
  });
});

describe('a person takes over', () => {
  beforeEach(liveEnv);

  it('a discount request goes to a person: paused, needs a person, a sales lead', async () => {
    api.script.push(useTool('hand_to_team', { reason: 'discount', summary: 'Wants a discount on Thar 7D mats' }));
    api.script.push(text('Let me check that with our team. A team member will reply to you here shortly.'));
    await say(RAVI, 'Any discount on the Thar mats?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent', handoff: 'discount' });
    const c = await chat(RAVI);
    expect(c).toMatchObject({ paused: true, needsHuman: true });
    expect(c.handoff.reason).toBe('discount');
    expect(await Lead.countDocuments({})).toBe(1);
  });

  it('a complaint goes to a person, and the AI says nothing more on that chat', async () => {
    api.script.push(useTool('hand_to_team', { reason: 'complaint', summary: 'Mats arrived damaged' }));
    api.script.push(text('Sorry about that. A team member will reply to you here shortly.'));
    await say(RAVI, 'My mats arrived torn!');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent', handoff: 'complaint' });
    await say(RAVI, 'Hello??');
    expect(await reply(RAVI)).toEqual({ status: 'waiting_note' }); // one fixed "sorry for the wait" line
    await say(RAVI, 'They are torn on the left side and the box was open');
    expect(await reply(RAVI)).toEqual({ status: 'paused' }); // real content waits for the person
    expect(waplify.sent).toHaveLength(2);
    expect(api.calls).toHaveLength(2); // the note never calls the model
  });
});

describe('small talk while the chat waits for the team', () => {
  // Live 2026-12-15: after a custom-build hand-over, "Sweet, thanks bro", "Bro?" and
  // "Bruh!!" went unanswered while the customer waited.
  beforeEach(liveEnv);
  const handOverSwift = async () => {
    api.script.push(useTool('hand_to_team', { reason: 'fitting_or_custom', summary: 'Wants the fastest Swift' }));
    api.script.push(text('That is a big project. A team member will reply to you here shortly.'));
    await say(RAVI, 'I need to build fastest swift in the world');
    await reply(RAVI);
    // The hand-over is stamped with the real clock; line it up with the test clock.
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { ownerName: 'Nevin P Vinu', 'handoff.at': NOW } });
  };
  const later = async (ms, content) => {
    await rexa.acceptInbound(inbound(RAVI, content), at(ms));
    return reply(RAVI, { now: at(ms) });
  };

  it('"thanks bro" after the hand-over line gets nothing, and the team still sees the chat waiting', async () => {
    await handOverSwift();
    expect(await later(20_000, 'Sweet, thanks bro')).toEqual({ status: 'no_reply' });
    expect(await later(30_000, 'ok bro')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(1);
    expect(api.calls).toHaveLength(2);
    expect(await chat(RAVI)).toMatchObject({ paused: true, needsHuman: true });
  });

  it('a nudge gets "sorry for the wait" naming the salesperson, one per 10 minutes, with no model call', async () => {
    await handOverSwift();
    expect(await later(30_000, 'Bro?')).toEqual({ status: 'waiting_note' });
    expect(waplify.sent.at(-1).body.message).toBe('Sorry for the wait! Nevin from our team has your message and will reply here shortly 🙏');
    expect(await later(2 * MIN, 'Bruh!!')).toEqual({ status: 'paused' });
    expect(await later(12 * MIN, 'Bruh!!')).toEqual({ status: 'waiting_note' });
    expect(waplify.sent).toHaveLength(3);
    expect(api.calls).toHaveLength(2);
  });

  it('once a person has replied, small talk is theirs to answer', async () => {
    await handOverSwift();
    await conversations.appendOutbound(RAVI, { by: 'staff', text: 'Hi, Nevin here', state: 'sent' }, at(MIN));
    expect(await later(2 * MIN, 'ok bro')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('a chat a person paused from the panel gets nothing', async () => {
    await say(RAVI, 'hello');
    await conversations.pause(RAVI, { reason: 'staff', summary: 'Nevin took over' }, NOW);
    expect(await later(MIN, 'thanks bro')).toEqual({ status: 'paused' });
    expect(waplify.sent).toHaveLength(0);
  });

  it('outside team hours the note says when the team is back', async () => {
    await handOverSwift();
    const night = 9 * 60 * MIN; // 20:30 IST
    expect(await later(night, 'any update')).toEqual({ status: 'waiting_note' });
    expect(waplify.sent.at(-1).body.message).toMatch(/^Sorry for the wait! Nevin from our team has your message and will reply here when the team is back \(Monday to Saturday/);
  });
});

describe('no waiting line when nobody is waiting (live 2026-12-31)', () => {
  // A customer sent 👍 to "your order has shipped" on a closed chat, six days after a
  // hand-over, and was told "Sachin from our team will reply here shortly". The chat was
  // Nevin's; Waplify had given it to Sachin when the 👍 reopened it.
  beforeEach(liveEnv);
  const DAY = 24 * 60 * MIN;
  const handOver = async (set = {}) => {
    api.script.push(useTool('hand_to_team', { reason: 'fitting_or_custom', summary: 'Shock fit' }));
    api.script.push(text('A team member will reply to you here shortly.'));
    await say(RAVI, 'Will these shocks fit my Bolero?');
    await reply(RAVI);
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { ownerName: 'Nevin P Vinu', 'handoff.at': NOW, ...set } });
  };
  const later = async (ms, content) => {
    await rexa.acceptInbound(inbound(RAVI, content), at(ms));
    return reply(RAVI, { now: at(ms) });
  };

  it('a bare 👍 gets nothing, even while the chat waits', async () => {
    await handOver();
    expect(await later(MIN, '👍🏻👍🏻')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('"thanks" days after the hand-over gets nothing; "any update?" still does', async () => {
    await handOver();
    expect(await later(2 * DAY, 'Thank you so much')).toEqual({ status: 'no_reply' });
    expect(await later(2 * DAY + MIN, 'any update?')).toEqual({ status: 'waiting_note' });
  });

  it.each([
    ['in Waplify', { closedAt: at(5 * MIN) }],
    ['in the sales panel', { resolutionLog: [{ type: 'resolve', at: at(5 * MIN), byName: 'Nevin', reason: 'won' }] }],
  ])('a chat closed %s since the hand-over gets nothing', async (_where, set) => {
    await handOver(set);
    expect(await later(10 * MIN, 'ok thanks')).toEqual({ status: 'no_reply' });
    expect(await later(11 * MIN, 'hello?')).toEqual({ status: 'paused' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('a hand-over after the chat was closed waits as usual', async () => {
    await handOver({ closedAt: at(-MIN) });
    expect(await later(MIN, 'any update')).toEqual({ status: 'waiting_note' });
  });

  it('a salesperson given the chat only as the customer wrote is not named', async () => {
    await handOver({ ownerName: 'Sachin', ownerAssignedAt: at(5 * MIN) });
    await later(5 * MIN, 'hello?');
    expect(waplify.sent.at(-1).body.message).toBe('Sorry for the wait! Our team has your message and will reply here shortly 🙏');
  });
});

describe('the AI knows when not to reply (owner 2027-01-02)', () => {
  beforeEach(liveEnv);
  const write = async (ms, content) => {
    await rexa.acceptInbound(inbound(RAVI, content), at(ms));
    return reply(RAVI, { now: at(ms + READY_MS) });
  };
  const flag = async () => (await chat(RAVI)).needsHuman;
  // A model that, like the old one, always has one more line to say.
  const chatty = (...lines) => lines.forEach((l) => api.script.push(text(l)));
  const askAndHandOver = async () => {
    api.script.push(useTool('hand_to_team', { reason: 'product_enquiry', summary: 'Lift kit, Alturas' }));
    api.script.push(text('There is no lift kit listed for the Alturas right now. Our team will check and reply here.'));
    await write(0, 'Lift kit for my Alturas?');
  };

  it('the reported chat: news from us, "Ok", "Ok", "thanks" → not one more message', async () => {
    await askAndHandOver();
    chatty('Thanks. Arun has your request and will reply here.', 'Great. Arun will reply here once ready.', 'Any time!');
    const calls = api.calls.length;
    expect(await write(10 * MIN, 'Ok')).toEqual({ status: 'no_reply' });
    expect(await write(16 * MIN, 'Ok')).toEqual({ status: 'no_reply' });
    expect(await write(20 * MIN, 'thanks 🙏')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(1);
    expect(api.calls).toHaveLength(calls); // and nothing spent
    const c = await chat(RAVI);
    expect(c.messages.filter((m) => m.dir === 'in').map((m) => m.text)).toEqual(['Lift kit for my Alturas?', 'Ok', 'Ok', 'thanks 🙏']);
    expect(c.messages.at(-1)).toMatchObject({ state: 'skipped', note: 'The customer only acknowledged. No reply needed.' });
    expect(c.needsHuman).toBe(true); // the team still owes the lift kit answer
  });

  it('the same after a salesperson gave the news: silence, and the chat is not shown as waiting', async () => {
    await write(0, 'Hi');
    await staffSays(RAVI, at(5 * MIN), 'Arun');
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { 'messages.$[m].text': 'No lift kits for the Alturas, sir. I have asked our purchase team.', 'messages.$[m].state': 'sent' } }, { arrayFilters: [{ 'm.by': 'staff' }] });
    chatty('Arun has your request.');
    expect(await write(6 * MIN, 'Ok')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(0);
    expect(await flag()).toBe(false);
  });

  it('the salesperson wrote in Waplify, where we cannot read it: silence, but a person is asked to look', async () => {
    await write(0, 'Hi');
    await conversations.recordInboxSend(RAVI, { waId: 'wamid.inbox1', staffName: 'Arun', text: '[Sent from the Waplify inbox. Waplify does not share the text.]' }, at(5 * MIN));
    expect(await write(6 * MIN, 'Ok')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(0);
    expect(await flag()).toBe(true);
  });

  it('"ok" to our question is a yes and is answered', async () => {
    chatty('We can fit it. Shall I ask our team to call you?', 'Our team will call you.');
    await write(0, 'Can you fit the bumper in Kochi');
    expect(await write(10 * MIN, 'Ok')).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(2);
  });

  it('a question after the silent "ok" is answered', async () => {
    await askAndHandOver();
    await write(10 * MIN, 'Ok');
    chatty('Which year is your Alturas?');
    expect(await write(20 * MIN, 'ok and what about side steps')).toMatchObject({ status: 'sent' });
  });

  it('the AI may let a full-sentence goodbye end the chat', async () => {
    await askAndHandOver();
    api.script.push(useTool('no_reply_needed', {}), text(''));
    expect(await write(10 * MIN, 'I will talk to my wife and come back')).toEqual({ status: 'no_reply' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('but the server refuses its silence on a complaint', async () => {
    await askAndHandOver();
    api.script.push(useTool('no_reply_needed', {}), text('Sorry about that. Which item is it?'));
    expect(await write(10 * MIN, 'ok but my last box came damaged')).toMatchObject({ status: 'sent' });
    expect(waplify.sent).toHaveLength(2);
  });

  it('the panel shows no countdown for an "ok" that will not be answered', async () => {
    const { aiTimingOf } = await import('../services/rexa/chatPanelService.js');
    await askAndHandOver();
    await rexa.acceptInbound(inbound(RAVI, 'Ok'), at(10 * MIN));
    expect(aiTimingOf(await chat(RAVI), at(11 * MIN)).replyAt).toBeNull();
    await rexa.acceptInbound(inbound(RAVI, 'what is the price'), at(11 * MIN));
    expect(aiTimingOf(await chat(RAVI), at(11 * MIN)).replyAt).not.toBeNull();
  });
});

describe('isSmallTalk / isNudge', () => {
  it('spots wind-ups and nudges, not questions with content', async () => {
    const { isSmallTalk, isNudge } = await import('../services/rexa/smallTalk.js');
    for (const t of ['ok bro', 'Okkk', 'Sweet, thanks bro', 'Bro?', 'Bruh!!', 'thank you so much', '👍', '??', 'hello?', 'Shari chetta', 'any update']) {
      expect([t, isSmallTalk(t)]).toEqual([t, true]);
    }
    for (const t of ['ok but what about the exhaust?', 'thanks, send the bonnet price', 'bro do you have BMC filter', '']) {
      expect([t, isSmallTalk(t)]).toEqual([t, false]);
    }
    expect(isNudge('Bro?')).toBe(true);
    expect(isNudge('Bruh!!')).toBe(true);
    expect(isNudge('Sweet, thanks bro')).toBe(false);
  });
});

describe('no double greeting: Waplify\'s welcome answers the first message', () => {
  beforeEach(liveEnv);

  it.each(['Hi', 'hlo', 'Hiii 👋', 'Hello sir', 'Good morning!', '👍', 'namaskaram'])(
    'a new chat that only says %j: nothing sent, no model call, a clear note for the panel',
    async (greeting) => {
      await say(RAVI, greeting);
      expect(await reply(RAVI)).toEqual({ status: 'greeting_only' });
      expect(api.calls).toHaveLength(0);
      expect(waplify.sent).toHaveLength(0);
      const c = await chat(RAVI);
      expect(c.messages.find((m) => m.dir === 'in')).toMatchObject({
        state: 'skipped', note: "Waplify's welcome covers this. No AI reply.",
      });
      expect(out(c)).toHaveLength(0);
      expect(c.needsHuman).toBe(false);
    },
  );

  it('"Hi" then "Thar mats?" before the job runs: answered once, as one question', async () => {
    await say(RAVI, 'Hi');
    await say(RAVI, 'Thar mats?');
    api.script.push(text('Yes, we have Thar 7D Floor Mats. Which year is your Thar?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(api.calls).toHaveLength(1);
  });

  it('a first message with a real question is answered, without a greeting', async () => {
    api.script.push(text('Hi there, welcome to Autobacs India! We have Thar 7D Floor Mats. Which year is your Thar?'));
    await say(RAVI, 'Hi, do you have floor mats for Thar?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(api.calls[0].params.system[1].text).toMatch(/do not greet, welcome or introduce yourself/);
    expect(waplify.sent).toHaveLength(1);
    const sent = out(await chat(RAVI)).at(-1).text;
    expect(sent).toBe('We have Thar 7D Floor Mats. Which year is your Thar?');
  });

  it('a later "hi" in an existing chat: normal behaviour, answered, greeting left alone', async () => {
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Need seat covers');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    api.script.push(text('Hi again! Did you find the seat covers?'));
    await say(RAVI, 'hi');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(api.calls).toHaveLength(2);
    expect(api.calls[1].params.system[1].text).not.toMatch(/first message/);
    expect(out(await chat(RAVI)).at(-1).text).toBe('Hi again! Did you find the seat covers?');
  });

  it('after a salesperson\'s reply, a "hi" is not a first contact (the human window still rules)', async () => {
    await say(RAVI, 'Need seat covers');
    await staffSays(RAVI, at(-40 * MIN));
    await say(RAVI, 'hi');
    api.script.push(text('Which car is it for?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
  });
});

describe('a salesperson replying from the Waplify inbox', () => {
  // Live 2026-12-15: a salesperson asked a question from Waplify, the customer answered
  // it, and the AI answered over them — our side never saw the salesperson's message.
  beforeEach(liveEnv);
  const inbox = () => import('../services/rexa/inboxSendService.js');

  it('an id we did not send, well after the customer wrote: stored as a staff reply, and the AI stays out', async () => {
    const { processProviderSend } = await inbox();
    await say(RAVI, 'Need parts for my Hilux');
    // Waplify's assigned agent is the one in Waplify's inbox; our panel owner may not be.
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { ownerName: 'Anu Panel', waplifyOwnerName: 'abhijeet Rajan' } });
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.inbox1', at: at(2 * MIN).toISOString() })).toEqual({ status: 'recorded' });
    expect(out(await chat(RAVI)).at(-1)).toMatchObject({ by: 'staff', staffName: 'Abhijeet', state: 'sent', waId: 'wamid.inbox1' });

    // The customer answers the salesperson's question: no AI reply.
    await say(RAVI, 'Roll bar, bed cover');
    expect(await reply(RAVI, { now: at(3 * MIN) })).toMatchObject({ status: expect.stringMatching(/staff_replied|human_active/) });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    expect((await chat(RAVI)).paused).toBe(false);
  });

  it('the same Waplify message twice is stored once', async () => {
    const { processProviderSend } = await inbox();
    await say(RAVI, 'hello');
    const job = { phone: RAVI, waId: 'wamid.inbox2', at: at(2 * MIN).toISOString() };
    expect(await processProviderSend(job)).toEqual({ status: 'recorded' });
    expect(await processProviderSend(job)).toEqual({ status: 'ours' }); // already on the chat
    expect(out(await chat(RAVI)).filter((m) => m.waId === 'wamid.inbox2')).toHaveLength(1);
  });

  it("Waplify's own welcome / away reply (seconds after the customer wrote) is not a person", async () => {
    const { processProviderSend } = await inbox();
    await say(RAVI, 'Need seat covers');
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.auto1', at: at(3000).toISOString() })).toEqual({ status: 'auto_reply' });
    // Shown (owner 2026-12-17: quick inbox replies went missing), but not as a person.
    expect(out(await chat(RAVI))).toEqual([expect.objectContaining({ by: 'system', staffName: 'Waplify', waId: 'wamid.auto1' })]);
    api.script.push(text('Which car is it for?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
  });

  it('our own sends are recognised: the AI reply on the chat, and an order update in the log', async () => {
    const { processProviderSend } = await inbox();
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Need seat covers');
    await reply(RAVI);
    const mine = out(await chat(RAVI)).at(-1).waId;
    expect(mine).toBeTruthy();
    expect(await processProviderSend({ phone: RAVI, waId: mine, at: at(5 * MIN).toISOString() })).toEqual({ status: 'ours' });
    const { default: NotificationLog } = await import('../models/NotificationLog.js');
    await NotificationLog.collection.insertOne({ providerId: 'wamid.order1', type: 'whatsapp' });
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.order1', at: at(5 * MIN).toISOString() })).toEqual({ status: 'ours' });
    expect(out(await chat(RAVI)).filter((m) => m.by === 'staff')).toHaveLength(0);
  });

  it('no Waplify agent on the chat: labelled "Team", never the panel owner\'s name', async () => {
    const { processProviderSend } = await inbox();
    await say(RAVI, 'hello');
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { ownerName: 'Anu Panel' } });
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.inbox3', at: at(2 * MIN).toISOString() })).toEqual({ status: 'recorded' });
    expect(out(await chat(RAVI)).at(-1)).toMatchObject({ by: 'staff', staffName: 'Team' });
  });

  it('no chat for that number, or a garbled job: nothing stored', async () => {
    const { processProviderSend } = await inbox();
    expect(await processProviderSend({ phone: MEENA, waId: 'wamid.x', at: NOW.toISOString() })).toEqual({ status: 'no_chat' });
    expect(await processProviderSend({ phone: 'abc', waId: 'wamid.x', at: NOW.toISOString() })).toEqual({ status: 'invalid' });
  });
});

describe('the salesperson by name', () => {
  beforeEach(liveEnv);

  it('the prompt names the chat\'s salesperson so "Hi Abhineet" is not answered with "I\'m not Abhineet"', async () => {
    await say(RAVI, 'Hi Abhineet, need a roll bar');
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { ownerName: 'abhijeet Rajan' } });
    api.script.push(text('Abhijeet will reply here soon. Which Hilux is it?'));
    await reply(RAVI);
    const system = JSON.stringify(api.calls[0].params.system);
    expect(system).toMatch(/This customer's salesperson is Abhijeet/);
    expect(system).toMatch(/do not say you are not Abhijeet/);
  });

  it('no owner: no salesperson line', async () => {
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Need seat covers');
    await reply(RAVI);
    expect(JSON.stringify(api.calls[0].params.system)).not.toMatch(/customer's salesperson is/);
  });
});

describe('upgrade suggestions are aftermarket, not general accessories', () => {
  // Owner 2026-12-15: "what else would you want on your Swift: a performance exhaust,
  // carbon fibre bonnet, BMC air filter ... not just general accessories".
  it('the salesman prompt asks for aftermarket upgrades and drops seat covers / floor mats as the default upsell', async () => {
    const { SALESMAN_PERSONA } = await import('../config/rexaPersona.js');
    expect(SALESMAN_PERSONA).toMatch(/aftermarket performance and styling shop/);
    expect(SALESMAN_PERSONA).toMatch(/performance exhaust/);
    expect(SALESMAN_PERSONA).toMatch(/BMC/);
    expect(SALESMAN_PERSONA).toMatch(/Do not suggest basic items like seat covers, floor mats/);
    expect(SALESMAN_PERSONA).not.toMatch(/shall I check seat covers too/);
  });
});

describe('the replies the owner approved (2026-12-21)', () => {
  beforeEach(liveEnv);

  it('are in the salesman prompt only, and leave Rexa and the website chat alone', async () => {
    const { personaFor, approvedReplies, storeFacts } = await import('../config/rexaPersona.js');
    expect(personaFor('Rexa', 'salesman')).toContain(approvedReplies());
    expect(personaFor('Rexa', 'every_message')).not.toContain('Approved replies');
    expect(storeFacts()).not.toContain('Approved replies');
  });

  it('every approved line passes the check a real reply must pass (no price, link or seller talk)', async () => {
    const { approvedReplies } = await import('../config/rexaPersona.js');
    const { checkReply } = await import('../services/rexa/guard.js');
    const lines = [...approvedReplies().matchAll(/"([^"]{12,})"/g)].map((m) => m[1]);
    expect(lines.length).toBeGreaterThan(20);
    for (const line of lines) expect([line, checkReply(line)]).toEqual([line, { ok: true }]);
  });

  it('name only hand-over reasons the tool accepts, and take days and hours from the policy files', async () => {
    const { approvedReplies, closedLine } = await import('../config/rexaPersona.js');
    const { MODEL_HANDOFF_REASONS, HANDOFF_LABELS } = await import('../config/whatsappAssistant.js');
    const { RETURN_WINDOW_DAYS, RETURN_WINDOW_DAYS_BY_FAULT } = await import('../config/returnPolicy.js');
    const named = [...approvedReplies().matchAll(/reason ([a-z_]+)/g)].map((m) => m[1]);
    expect(new Set(named)).toEqual(new Set(MODEL_HANDOFF_REASONS));
    for (const r of MODEL_HANDOFF_REASONS) expect(HANDOFF_LABELS[r]).toBeTruthy();
    expect(approvedReplies()).toContain(`within ${RETURN_WINDOW_DAYS_BY_FAULT.ours} days of delivery`);
    expect(approvedReplies()).toContain(`within ${RETURN_WINDOW_DAYS} days, unused`);
    expect(closedLine(new Date('2026-12-31T12:00:00+05:30'))).toBe('Our team is back Monday to Saturday, 10 AM to 6 PM.');
  });

  it('a business offer: one polite line, the team is told, the AI stays on', async () => {
    api.script.push(useTool('hand_to_team', { reason: 'business_offer', summary: 'Offers SEO services' }));
    api.script.push(text('Thank you for writing to us. Our team will look at your message.'));
    await say(RAVI, 'We provide SEO services for your website');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent', handoff: 'business_offer' });
    expect(await chat(RAVI)).toMatchObject({ paused: false, needsHuman: true, handoff: { reason: 'business_offer' } });
    expect(JSON.stringify(api.calls[1].params.messages)).toMatch(/no products/);
  });

  it.each([
    [['fitting_or_custom', 'product_enquiry']],
    [['product_enquiry', 'fitting_or_custom']],
  ])('two hand-overs in one reply (%j): the one needing a person wins and both reach the team', async (reasons) => {
    for (const r of reasons) api.script.push(useTool('hand_to_team', { reason: r, summary: `about ${r}` }));
    api.script.push(text('Our team will confirm the fit and reply here to arrange the fitting.'));
    await say(RAVI, 'Creta 2021 body kit, and fitting in Kochi?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent', handoff: 'fitting_or_custom' });
    const c = await chat(RAVI);
    expect(c).toMatchObject({ paused: true, handoff: { reason: 'fitting_or_custom' } });
    for (const r of reasons) expect(c.handoff.summary).toContain(`about ${r}`);
  });

  it('a back-in-stock question keeps the AI on; a cancel request does not', async () => {
    api.script.push(useTool('hand_to_team', { reason: 'product_enquiry', summary: 'When are Nappa covers back?' }));
    api.script.push(text("I don't have a date to share yet. Our team will check and tell you here."));
    await say(RAVI, 'When will Nappa covers be back?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(await chat(RAVI)).toMatchObject({ paused: false, needsHuman: true });

    api.script.push(useTool('hand_to_team', { reason: 'refund_or_return', summary: 'Cancel the order' }));
    api.script.push(text('I have passed your cancel request to our team. They will check the order and confirm here.'));
    await say(MEENA, 'Cancel my order');
    expect(await reply(MEENA)).toMatchObject({ status: 'sent' });
    expect(await chat(MEENA)).toMatchObject({ paused: true, needsHuman: true });
  });
});

describe('the CEO\'s sales guide (2026-12-22)', () => {
  it('is in the salesman prompt only, after the rules that win over it', async () => {
    const { personaFor, SALES_GUIDE, SALESMAN_PERSONA, approvedReplies } = await import('../config/rexaPersona.js');
    const prompt = personaFor('Rexa', 'salesman');
    expect(prompt).toBe(`${SALESMAN_PERSONA}\n\n${approvedReplies()}\n\n${SALES_GUIDE}`);
    expect(SALES_GUIDE).toMatch(/numbered rules, the approved replies and the hand-over list above always win/);
    expect(personaFor('Rexa', 'every_message')).not.toContain('How we sell');
  });

  it('every example line would pass the price, link and seller check', async () => {
    const { SALES_GUIDE } = await import('../config/rexaPersona.js');
    const { checkReply } = await import('../services/rexa/guard.js');
    const lines = [...SALES_GUIDE.matchAll(/"([^"]{12,})"/g)].map((m) => m[1]);
    expect(lines.length).toBeGreaterThan(8);
    for (const line of lines) expect([line, checkReply(line)]).toEqual([line, { ok: true }]);
  });

  it('holds no price, and nothing that contradicts an earlier rule or the site', async () => {
    const { SALES_GUIDE } = await import('../config/rexaPersona.js');
    const { MODEL_HANDOFF_REASONS } = await import('../config/whatsappAssistant.js');
    expect(SALES_GUIDE).not.toMatch(/₹\s*[0-9]|[0-9]\s*(lakh|crore)/i);
    expect(SALES_GUIDE).not.toMatch(/we import|6 to 7 days/i);
    expect(SALES_GUIDE).toMatch(/Never suggest dark sun film/);
    expect(SALES_GUIDE).toMatch(/Never make up a customer, a story, a review/);
    expect(SALES_GUIDE).toMatch(/If they ask us to lower the price, that is a discount: hand over/);
    for (const [, r] of SALES_GUIDE.matchAll(/reason ([a-z]+_[a-z_]+)/g)) expect(MODEL_HANDOFF_REASONS).toContain(r);
  });
});

describe('who fits the accessories (owner 2026-12-22: "we have both, our own team and partner installers")', () => {
  it('the store facts and the approved reply both say own team or partner installer, and promise no city', async () => {
    const { storeFacts, approvedReplies } = await import('../config/rexaPersona.js');
    for (const text of [storeFacts(), approvedReplies()]) expect(text).toMatch(/through our own team or a partner installer/);
    expect(storeFacts()).toMatch(/you do not promise a city, a date, a place or a fitting price/);
  });
});

describe('the AI comes back 2 hours after a discount chat (owner 2026-12-21)', () => {
  beforeEach(liveEnv);
  const HOUR = 60 * MIN;
  const LINE = 'I have passed this to our sales team. They will reply to you here about the price.';
  const sayAt = (phone, content, ms) => rexa.acceptInbound(inbound(phone, content), at(ms));
  /** The reply job for a message written at `ms`, when its normal wait is over. */
  const replyAt = (phone, ms) => rexa.processReply({ phone }, { now: at(ms + READY_MS), fetchImpl });
  const handOverAt = async (phone, ms, reason = 'discount') => {
    await sayAt(phone, 'Any discount on the Thar mats?', ms);
    await conversations.markInbound(phone, (await chat(phone)).messages.map((m) => m.waId), 'answered');
    await conversations.appendOutbound(phone, { by: 'assistant', text: LINE, state: 'sent' }, at(ms));
    await conversations.pause(phone, { reason, summary: 'Wants a discount' }, at(ms));
  };
  const prompt = () => JSON.stringify(api.calls[api.calls.length - 1].params);

  it('nobody from sales replied: quiet until 2 hours after the hand-over, then back; the request still needs a person', async () => {
    await handOverAt(RAVI, 0);
    await sayAt(RAVI, 'Do you have mats for Thar?', HOUR);
    expect(await rexa.processReply({ phone: RAVI }, { now: at(2 * HOUR - 1000), fetchImpl })).toEqual({ status: 'paused' });
    expect(api.calls).toHaveLength(0);

    await sayAt(RAVI, 'Is it available in black?', 2 * HOUR);
    api.script.push(text('Which model is your Thar?'));
    expect(await replyAt(RAVI, 2 * HOUR)).toMatchObject({ status: 'sent' });
    expect(await chat(RAVI)).toMatchObject({ paused: false, needsHuman: true, handoff: { reason: 'discount', summary: 'Wants a discount' } });
  });

  it('exactly on time: paused one second before the 2 hours, back at 2 hours', async () => {
    const { pauseEndsAt } = await import('../services/rexa/handoverTiming.js');
    await handOverAt(RAVI, 0);
    expect(pauseEndsAt(await chat(RAVI), assistantConfig(toE164India))).toBe(at(2 * HOUR).getTime());
    await sayAt(RAVI, 'Need mats', 2 * HOUR - 10 * MIN);
    await sayAt(MEENA, 'x', 0);
    await handOverAt(MEENA, 0);
    await sayAt(MEENA, 'Need mats', 2 * HOUR - 10 * MIN);
    expect(await rexa.processReply({ phone: RAVI }, { now: at(2 * HOUR - 1000), fetchImpl })).toEqual({ status: 'paused' });
    api.script.push(text('Which car is it for?'));
    expect(await rexa.processReply({ phone: MEENA }, { now: at(2 * HOUR), fetchImpl })).toMatchObject({ status: 'sent' });
  });

  it('every salesperson message starts the 2 hours again', async () => {
    await handOverAt(RAVI, 0);
    await staffSays(RAVI, at(HOUR));
    await staffSays(RAVI, at(1.5 * HOUR));
    await sayAt(RAVI, 'Which colours do you have?', 3 * HOUR);
    expect(await replyAt(RAVI, 3 * HOUR)).toEqual({ status: 'paused' });
    await sayAt(RAVI, 'Do you have mats too?', 3.5 * HOUR);
    api.script.push(text('Which model is your Thar?'));
    expect(await replyAt(RAVI, 3.5 * HOUR)).toMatchObject({ status: 'sent' });
    // The colour question from the pause is still open, so a person is still asked for.
    expect(await chat(RAVI)).toMatchObject({ paused: false, needsHuman: true });
  });

  it('says nothing by itself, and answers only the new message, not the ones from the pause', async () => {
    await handOverAt(RAVI, 0);
    await sayAt(RAVI, 'What about seat covers?', HOUR);
    expect(await replyAt(RAVI, HOUR)).toEqual({ status: 'paused' });
    expect(await replyAt(RAVI, 5 * HOUR)).toEqual({ status: 'nothing' });
    expect(waplify.sent).toHaveLength(0);

    await sayAt(RAVI, 'Do you deliver to Kochi?', 5 * HOUR);
    api.script.push(text('Yes, we deliver across India, usually in 7 to 10 days.'));
    expect(await replyAt(RAVI, 5 * HOUR)).toMatchObject({ status: 'sent' });
    const turn = api.calls[0].params.messages.at(-1).content;
    const seen = typeof turn === 'string' ? turn : JSON.stringify(turn);
    expect(seen.indexOf('seat covers')).toBeLessThan(seen.indexOf(rexa.TEAM_HANDLED_MARK));
    expect(seen.indexOf(rexa.TEAM_HANDLED_MARK)).toBeLessThan(seen.indexOf('Kochi'));
    expect(JSON.stringify(api.calls[0].params.system)).toMatch(/asked for a discount earlier/);
    expect(rexa.DISCOUNT_ASKED_NOTE).toMatch(/never contradict the salesperson/);
  });

  it('a second discount question is handed over again, with the same line, and the 2 hours restart', async () => {
    await handOverAt(RAVI, 0);
    await sayAt(RAVI, 'So what is the best price?', 3 * HOUR);
    api.script.push(useTool('hand_to_team', { reason: 'discount', summary: 'Asks again for a better price' }));
    api.script.push(text(LINE));
    expect(await replyAt(RAVI, 3 * HOUR)).toMatchObject({ status: 'sent', handoff: 'discount' });
    expect(waplify.sent).toHaveLength(1);
    expect(waplify.sent[0].body.message).toBe(LINE);
    const c = await chat(RAVI);
    expect(c).toMatchObject({ paused: true, needsHuman: true, handoff: { reason: 'discount', summary: 'Asks again for a better price' } });
  });

  it('a special price a salesperson gave is never repeated by the AI, even after a photo came in', async () => {
    await handOverAt(RAVI, 0);
    await conversations.appendOutbound(RAVI, { by: 'staff', text: 'Special for you: ₹3,900', state: 'sent' }, at(MIN));
    await rexa.acceptInbound(inbound(RAVI, null, { message_type: 'image', media_url: 'https://cdn.example/x.jpg' }), at(3 * HOUR));
    expect(await replyAt(RAVI, 3 * HOUR)).toMatchObject({ status: 'sent', handoff: 'media' });
    await sayAt(RAVI, 'ok so how much is it', 3.2 * HOUR);
    api.script.push(text('It is ₹3,900 for you.'));
    expect(await replyAt(RAVI, 3.2 * HOUR)).toMatchObject({ handoff: 'unverified_reply' });
    expect(prompt()).toMatch(/never repeat, confirm/);
    expect(waplify.sent.map((s) => s.body.message).join()).not.toMatch(/3,900/);
  });

  it.each(['complaint', 'refund_or_return', 'payment_issue', 'bulk_order', 'asked_for_human', 'not_sure'])('%s: stays with a person however long it takes', async (reason) => {
    await handOverAt(RAVI, 0, reason);
    await sayAt(RAVI, 'Do you have mats for Thar?', 10 * HOUR);
    expect(await replyAt(RAVI, 10 * HOUR)).toEqual({ status: 'paused' });
    expect(api.calls).toHaveLength(0);
  });

  it.each([[['complaint', 'discount']], [['discount', 'complaint']]])('a complaint and a discount in one message (%j) is a complaint', async (reasons) => {
    for (const r of reasons) api.script.push(useTool('hand_to_team', { reason: r, summary: `about ${r}` }));
    api.script.push(text("I'm very sorry about this. I have passed it to our team, and they will reply to you here."));
    await say(RAVI, 'Mats came torn. Any discount for that?');
    expect(await reply(RAVI)).toMatchObject({ status: 'sent', handoff: 'complaint' });
    expect(await chat(RAVI)).toMatchObject({ paused: true, handoff: { reason: 'complaint' } });
  });

  it('a chat a person switched off after the discount request follows that person\'s pause', async () => {
    await handOverAt(RAVI, 0);
    await conversations.pause(RAVI, { reason: 'staff', summary: 'Paused by Akash' }, at(1.5 * HOUR));
    await sayAt(RAVI, 'Need mats', 2.5 * HOUR);
    expect(await replyAt(RAVI, 2.5 * HOUR)).toEqual({ status: 'paused' });
  });

  it('back on the chat, the daily limit still applies', async () => {
    process.env.AI_REPLY_DAILY_PER_NUMBER = '1';
    await handOverAt(RAVI, 0);
    await sayAt(RAVI, 'Need mats', 3 * HOUR);
    api.script.push(text('Which car is it for?'));
    expect(await replyAt(RAVI, 3 * HOUR)).toMatchObject({ status: 'sent' });
    await sayAt(RAVI, 'Thar', 3.2 * HOUR);
    expect(await replyAt(RAVI, 3.2 * HOUR)).toMatchObject({ handoff: 'limit' });
    expect(api.calls).toHaveLength(1);
  });
});

describe('greeting helpers', () => {
  it('isGreetingOnly: greetings and emoji yes; any real word, number or long text no', async () => {
    const { isGreetingOnly } = await import('../services/rexa/greeting.js');
    for (const t of ['Hi', 'HELLO!!', 'hlo', 'heyyy', 'hi sir', 'Hello team Autobacs', '🙏', '', 'gm', 'vanakkam']) {
      expect([t, isGreetingOnly(t)]).toEqual([t, true]);
    }
    for (const t of ['hi price?', 'Thar mats', 'hi 9876543210', 'order status', 'hi hi hi hi hi hi hi hi hi hi hi hi hi hi']) {
      expect([t, isGreetingOnly(t)]).toEqual([t, false]);
    }
  });

  it('dropOpeningGreeting: drops only a greeting opening, never the whole reply', async () => {
    const { dropOpeningGreeting } = await import('../services/rexa/greeting.js');
    expect(dropOpeningGreeting('Hello! Welcome to Autobacs. Mats are ₹4,499.')).toBe('Mats are ₹4,499.');
    expect(dropOpeningGreeting('Hi, which car is it for?')).toBe('Which car is it for?');
    expect(dropOpeningGreeting('Thanks for reaching out to Autobacs! Which car?')).toBe('Which car?');
    expect(dropOpeningGreeting('Mats are ₹4,499. Hi-grip rubber.')).toBe('Mats are ₹4,499. Hi-grip rubber.');
    expect(dropOpeningGreeting('Hi!')).toBe('Hi!');
    expect(dropOpeningGreeting('Hi Ravi, the mats fit your Thar.')).toBe('Hi Ravi, the mats fit your Thar.');
  });
});

describe('the AI waits for the sales team (owner 2026-12-16)', () => {
  // "AI should only respond when the sales team is unavailable or not actively handling
  // the conversation ... If there is no response within a specified time, AI can step in."
  beforeEach(liveEnv);
  const sayAt = (phone, content, ms) => rexa.acceptInbound(inbound(phone, content), at(ms));
  const NIGHT = new Date('2026-12-07T17:00:00Z'); // Monday 22:30 IST, team closed
  const HOUR = 60 * MIN;

  it('a salesperson replies inside the 3-minute window: no AI reply, no model call', async () => {
    await say(RAVI, 'Do you have Thar mats?');
    expect(await reply(RAVI, { now: at(MIN) })).toMatchObject({ status: 'waiting', dueAt: at(3 * MIN) });
    await staffSays(RAVI, at(2 * MIN));
    expect(await reply(RAVI)).toEqual({ status: 'staff_replied' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    expect((await chat(RAVI)).messages.find((m) => m.dir === 'in').state).toBe('skipped');
  });

  it('nobody replies: exactly one AI reply, and only after the wait', async () => {
    await say(RAVI, 'Need seat covers for my Creta');
    expect(await reply(RAVI, { now: at(10_000) })).toMatchObject({ status: 'waiting' });
    expect(await reply(RAVI, { now: at(2 * MIN + 59_000) })).toMatchObject({ status: 'waiting' });
    expect(api.calls).toHaveLength(0);
    api.script.push(text('Which year is your Creta?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(await reply(RAVI, { now: at(5 * MIN) })).toEqual({ status: 'nothing' });
    expect(api.calls).toHaveLength(1);
    expect(waplify.sent).toHaveLength(1);
  });

  it('a burst of customer messages gets ONE reply, timed from the newest message', async () => {
    await sayAt(RAVI, 'Hi', 0);
    await sayAt(RAVI, 'Need mats', 30_000);
    await sayAt(RAVI, 'for Thar 2023', 60_000);
    // The first message's job: its own wait is over, but the newest message's is not.
    expect(await reply(RAVI, { now: at(3 * MIN + 1000) })).toMatchObject({ status: 'waiting', dueAt: at(4 * MIN) });
    api.script.push(text('Yes, we have 7D mats for the 2023 Thar.'));
    expect(await reply(RAVI, { now: at(4 * MIN + 1000) })).toMatchObject({ status: 'sent' });
    // The later messages' jobs find nothing left to answer.
    expect(await reply(RAVI, { now: at(4 * MIN + 2000) })).toEqual({ status: 'nothing' });
    expect(api.calls).toHaveLength(1);
    expect(JSON.stringify(api.calls[0].params.messages)).toMatch(/Need mats[\s\S]*for Thar 2023/);
    expect(waplify.sent).toHaveLength(1);
  });

  it('a webhook retry sends nothing extra', async () => {
    const msg = inbound(RAVI, 'Need seat covers');
    expect(await rexa.acceptInbound(msg, NOW)).toBe('new');
    expect(await rexa.acceptInbound(msg, at(30_000))).toBe('duplicate');
    api.script.push(text('Which car is it for?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(await reply(RAVI)).toEqual({ status: 'nothing' });
    expect(waplify.sent).toHaveLength(1);
  });

  it('"I\'ll handle this" (paused) or the AI switched off: the AI never replies', async () => {
    await say(RAVI, 'Need seat covers');
    await conversations.pause(RAVI, { reason: 'staff', summary: 'Paused by Akash' }, NOW);
    expect(await reply(RAVI)).toEqual({ status: 'paused' });
    expect(await reply(RAVI, { now: at(HOUR) })).toEqual({ status: 'nothing' });

    process.env.AI_REPLY_MODE = 'off';
    await say(MEENA, 'Need mats');
    expect(await reply(MEENA)).toEqual({ status: 'off' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
  });

  it('the chat goes back to the AI once the salesperson has been idle', async () => {
    // A salesperson on the chat 31 minutes ago is no longer "on it": only the normal wait.
    await say(RAVI, 'Hi');
    await staffSays(RAVI, at(-31 * MIN));
    await say(RAVI, 'Still there?');
    api.script.push(text('Yes! How can we help you today?'));
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });

    // A person's pause ends after 2 hours with no team message.
    await say(MEENA, 'Need mats');
    await conversations.pause(MEENA, { reason: 'staff', summary: 'Paused by Akash' }, at(-3 * HOUR));
    await conversations.appendOutbound(MEENA, { by: 'staff', text: 'Checking for you', state: 'sent' }, at(-2 * HOUR - MIN));
    await rexa.acceptInbound(inbound(MEENA, 'Any update?'), NOW);
    api.script.push(text('Our 7D mats are in stock. Which car is it for?'));
    expect(await reply(MEENA)).toMatchObject({ status: 'sent' });
    expect(await chat(MEENA)).toMatchObject({ paused: false, needsHuman: false });
  });

  it('a pause with a team message in the last 2 hours stays; an AI hand-over never ends by itself', async () => {
    await say(RAVI, 'Need mats');
    await conversations.pause(RAVI, { reason: 'staff' }, at(-3 * HOUR));
    await conversations.appendOutbound(RAVI, { by: 'staff', text: 'On it', state: 'sent' }, at(-HOUR));
    await rexa.acceptInbound(inbound(RAVI, 'ok?'), NOW);
    expect(await reply(RAVI)).toEqual({ status: 'paused' });

    await say(MEENA, 'I want a refund');
    await conversations.pause(MEENA, { reason: 'refund_or_return' }, at(-5 * HOUR));
    await rexa.acceptInbound(inbound(MEENA, 'hello??'), NOW);
    expect(await reply(MEENA)).toMatchObject({ status: expect.stringMatching(/paused|waiting_note/) });
    expect((await chat(MEENA)).paused).toBe(true);
    expect(api.calls).toHaveLength(0);
  });

  it('after hours the wait is 30 seconds', async () => {
    await rexa.acceptInbound(inbound(RAVI, 'Need mats'), NIGHT);
    const night = (ms) => new Date(NIGHT.getTime() + ms);
    expect(await reply(RAVI, { now: night(10_000) })).toMatchObject({ status: 'waiting', dueAt: night(30_000) });
    api.script.push(text('Which car is it for?'));
    expect(await reply(RAVI, { now: night(31_000) })).toMatchObject({ status: 'sent' });
  });

  it('never replies outside WhatsApp\'s 24-hour window', async () => {
    await say(RAVI, 'Need mats');
    expect(await reply(RAVI, { now: at(25 * HOUR) })).toEqual({ status: 'window_closed' });
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent).toHaveLength(0);
    expect(await chat(RAVI)).toMatchObject({ needsHuman: true });
  });

  it('the panel shows the same countdown the job obeys, and when a pause ends', async () => {
    const { aiTimingOf } = await import('../services/rexa/chatPanelService.js');
    await say(RAVI, 'Need mats');
    expect(aiTimingOf(await chat(RAVI), at(MIN))).toEqual({ replyAt: at(3 * MIN), why: 'wait', pauseEndsAt: null });
    await staffSays(RAVI, at(-5 * MIN));
    expect(aiTimingOf(await chat(RAVI), at(MIN))).toEqual({ replyAt: at(10 * MIN), why: 'grace', pauseEndsAt: null });
    await conversations.pause(RAVI, { reason: 'staff' }, at(MIN));
    expect(aiTimingOf(await chat(RAVI), at(MIN))).toEqual({ replyAt: null, why: null, pauseEndsAt: at(2 * HOUR + MIN) });
    process.env.AI_REPLY_MODE = 'off';
    expect(aiTimingOf(await chat(RAVI), at(MIN))).toBeNull();
  });

  it('a quick reply from the Waplify inbox mid-conversation is a person, not Waplify\'s welcome', async () => {
    const { processProviderSend } = await import('../services/rexa/inboxSendService.js');
    await say(RAVI, 'Need parts for my Hilux');
    await sayAt(RAVI, 'Roll bar', 2 * MIN);
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.fast1', at: at(2 * MIN + 5000).toISOString() })).toEqual({ status: 'recorded' });
    expect(await reply(RAVI, { now: at(6 * MIN) })).toEqual({ status: 'staff_replied' });
    expect(waplify.sent).toHaveLength(0);
  });

  it('the waits are admin-settable through Railway variables', () => {
    process.env.AI_SALES_WAIT_MINUTES = '5';
    process.env.AI_HUMAN_GRACE_MINUTES = '15';
    process.env.AI_PAUSE_RESUME_HOURS = '4';
    expect(assistantConfig(toE164India)).toMatchObject({ salesWaitMs: 5 * MIN, humanGraceMs: 15 * MIN, pauseResumeMs: 4 * HOUR, salesWaitClosedMs: 30_000 });
    delete process.env.AI_SALES_WAIT_MINUTES;
    delete process.env.AI_HUMAN_GRACE_MINUTES;
    delete process.env.AI_PAUSE_RESUME_HOURS;
    expect(assistantConfig(toE164India)).toMatchObject({ salesWaitMs: 3 * MIN, humanGraceMs: 10 * MIN, pauseResumeMs: 2 * HOUR });
  });
});

describe('a customer never has to repeat themselves (owner 2027-01-02)', () => {
  beforeEach(liveEnv);
  const seen = (i = 0) => JSON.stringify(api.calls[i].params.messages);

  it('a car named more than 16 messages ago still reaches the model', async () => {
    await say(RAVI, 'Can you modify my XUV500');
    for (let i = 0; i < 20; i += 1) await conversations.recordInboxSend(RAVI, { waId: `inbox${i}`, staffName: 'Arun', text: '[Sent from the Waplify inbox. Waplify does not share the text.]' }, at(-60 * MIN + i * MIN));
    await say(RAVI, 'What first?');
    await reply(RAVI, { now: at(11 * MIN) });
    expect(seen()).toMatch(/XUV500/);
    expect(seen()).toMatch(/Arun from our sales team also replied here \(20 messages\)/);
  });

  it('the words under a photo are answered, not met with "please type your car"', async () => {
    api.script.push(text('Which car is it for?'));
    await say(RAVI, 'Price of this roof rack?', { message_type: 'image', media_url: 'https://media.test/p.jpg' });
    expect(await reply(RAVI)).toMatchObject({ status: 'sent' });
    expect(api.calls).toHaveLength(1);
    expect(seen()).toMatch(/Price of this roof rack\?/);
    expect(waplify.sent[0].body.message).toBe('Which car is it for?');
  });

  it('a photo with no words still gets the fixed line, with no model call', async () => {
    await say(RAVI, '', { message_type: 'image', media_url: 'https://media.test/p.jpg' });
    await reply(RAVI);
    expect(api.calls).toHaveLength(0);
    expect(waplify.sent[0].body.message).toMatch(/unable to open photos/);
  });

  it('after a hand-over call the model is told to write the whole reply again', async () => {
    api.script.push(useTool('hand_to_team', { reason: 'product_enquiry', summary: 'Confirm the 2022 fit' }, 'You can order from the link above.'));
    api.script.push(text('You can order from the link above. Our team will confirm the 2022 fit.'));
    await say(RAVI, 'I like the bumper, how do I order?');
    await reply(RAVI);
    expect(seen(1)).toMatch(/Nothing you wrote before this call was sent/);
    expect(waplify.sent[0].body.message).toMatch(/^You can order from the link above/);
  });

  it('a product only NAMED for the car is found when no fit is recorded', async () => {
    const lift = { name: 'Lift Suspension for Mahindra XUV-500 (2012-17)', slug: 'lift-xuv500', price: 25000, stock: 'out', brand: { name: 'Autobacs' }, isActive: true };
    SearchService.searchProducts.mockImplementation(async (p) => {
      const products = p.vehicleModel ? [] : [lift, CATALOGUE[0]];
      return { products, pagination: { total: products.length } };
    });
    api.script.push(useTool('what_fits_my_car', { car_make: 'Mahindra', car_model: 'XUV500' }));
    api.script.push(text('It is out of stock right now.'));
    await say(RAVI, 'Suspension for my XUV500?');
    await reply(RAVI);
    expect(seen(1)).toMatch(/Lift Suspension for Mahindra XUV-500/);
    expect(seen(1)).toMatch(/named for it, so they ARE listed/);
    expect(seen(1)).not.toMatch(/Thar 7D/); // another car's product is never passed off as theirs
  });

  // Live 2027-01-02. The behaviour itself is proven by scripts/rexa-eval chats 15 to 23.
  it('both channels read a short answer as the answer, and never repeat who will reply', async () => {
    const { personaFor, instagramPersona } = await import('../config/rexaPersona.js');
    for (const prompt of [personaFor('', 'salesman'), instagramPersona()]) {
      expect(prompt).toContain("read the customer's next message first as the answer to it");
      expect(prompt).toContain('do not say again who will reply');
      expect(prompt).toContain('call no_reply_needed');
    }
  });
});
