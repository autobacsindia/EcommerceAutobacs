/**
 * Sprocket's ONE welcome reply to a new WhatsApp chat (services/rexa/firstReplyService.js).
 * The Claude API and Waplify are doubles — no key, no network, NO WhatsApp message to
 * anyone. Mongo is real (the in-memory server).
 *
 * What must hold:
 *   - one automatic message per chat, ever: a webhook retry, two quick messages, the
 *     job running twice or two workers at once → one message
 *   - a team member who replies (or pauses the chat) before the timer → no message
 *   - office hours wait for a person; closed hours answer almost at once
 *   - shadow sends nothing; STOP is respected; AI_REPLY_STYLE=every_message leaves it to Rexa
 *   - if Sprocket cannot write (AI down, budget, a made-up price) the fixed welcome goes, once
 *   - a send that may have gone out is never sent again
 */
import crypto from 'crypto';
import request from 'supertest';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

// ── Claude API double (same shape as tests/rexa.test.js) ────────────────────
class APIError extends Error { constructor(status, message = 'api error') { super(message); this.status = status; } }
class APIConnectionError extends APIError { constructor() { super(undefined, 'connection'); } }
class APIConnectionTimeoutError extends APIConnectionError {}
class AuthenticationError extends APIError { constructor() { super(401); } }
class PermissionDeniedError extends APIError { constructor() { super(403); } }
class RateLimitError extends APIError { constructor() { super(429); } }

const api = { calls: [], script: [] };
const text = (t) => ({
  model: 'claude-haiku-5-5', stop_reason: 'end_turn',
  usage: { input_tokens: 500, output_tokens: 60 }, content: [{ type: 'text', text: t }],
});
const stream = (params, options) => {
  api.calls.push({ params: JSON.parse(JSON.stringify(params)), options });
  const next = api.script.length ? api.script.shift() : text('Thanks for messaging us about Thar floor mats! A team member will reply here shortly.');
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
class FakeAnthropic { constructor() { this.messages = { stream }; this.beta = { messages: { stream } }; } }
Object.assign(FakeAnthropic, {
  APIError, APIConnectionError, APIConnectionTimeoutError, AuthenticationError, PermissionDeniedError, RateLimitError,
});
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({ default: FakeAnthropic }));

const { app } = await import('../app.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const firstReply = await import('../services/rexa/firstReplyService.js');
const rexa = await import('../services/rexa/replyService.js');
const limits = await import('../services/sprocket/limits.js');
const { _resetClient } = await import('../services/sprocket/claudeLoop.js');
const { _resetAssistantWarnings, assistantConfig, DEFAULT_FIRST_REPLY_WAIT_MS, FIRST_REPLY_CLOSED_WAIT_MS } = await import('../config/whatsappAssistant.js');
const { toE164India } = await import('../utils/identity.js');

const RAVI = '+919876543210';
const OPEN = new Date('2026-12-07T06:00:00Z'); // Monday 11:30 IST
const CLOSED = new Date('2026-12-07T16:30:00Z'); // Monday 10 pm IST
const SECRET = 'test-waplify-secret';
const ENV = { ...process.env };
const ENV_KEYS = [
  'AI_REPLY_MODE', 'AI_REPLY_STYLE', 'AI_REPLY_ALLOWLIST', 'AI_REPLY_MODEL', 'SPROCKET_MODEL', 'AI_FIRST_REPLY_WAIT_MINUTES',
  'AI_REPLY_MONTHLY_BUDGET_USD', 'WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WAPLIFY_API_KEY', 'WHATSAPP_TEST_RECIPIENTS',
  'REDIS_URL', 'QUEUE_REDIS_URL', 'ANTHROPIC_API_KEY',
];

// ── Waplify double: records instead of sending ──────────────────────────────
const waplify = { sent: [], next: [] };
const fetchImpl = async (url, init) => {
  waplify.sent.push({ url, body: JSON.parse(init.body) });
  const r = waplify.next.length ? waplify.next.shift() : { status: 200, json: { status: 'success', message_id: `wamid.out${waplify.sent.length}` } };
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json };
};

const liveEnv = () => {
  process.env.AI_REPLY_MODE = 'live';
  process.env.WHATSAPP_MODE = 'live';
  process.env.WHATSAPP_PROVIDER = 'waplify';
  process.env.WAPLIFY_API_KEY = 'wk-test-not-real';
};

let msgN = 0;
const customerWrites = async (content, at = OPEN, phone = RAVI) => {
  msgN += 1;
  return conversations.recordInbound(phone, { waId: `wamid.in${msgN}`, text: content, type: 'text', name: 'Ravi', at });
};
const run = (opts = {}) => firstReply.processFirstReply({ phone: RAVI }, { now: OPEN, fetchImpl, ...opts });
const chat = () => WhatsAppConversation.findById(RAVI).lean();
const outbound = (c) => c.messages.filter((m) => m.dir === 'out');

// The real webhook, signed.
const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
const hook = (content, id) => {
  const raw = JSON.stringify({
    event: 'message.received', timestamp: '2026-12-07T06:00:00Z',
    message: { message_id: id, contact_phone: '919876543210', contact_name: 'Ravi', content, message_type: 'text' },
  });
  return request(app).post('/api/v1/webhooks/waplify')
    .set('Content-Type', 'application/json').set('X-Webhook-Signature', sign(raw)).send(raw);
};

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  api.calls.length = 0;
  api.script.length = 0;
  waplify.sent.length = 0;
  waplify.next.length = 0;
  limits._resetMemoryCounters();
  _resetClient();
  _resetAssistantWarnings();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => { process.env = ENV; });

describe('switches', () => {
  it('first_reply is the default style; Rexa then never replies to each message', async () => {
    liveEnv();
    expect(assistantConfig(toE164India)).toMatchObject({ style: 'first_reply', assistantName: 'Sprocket' });
    await customerWrites('hi');
    expect(await rexa.processReply({ phone: RAVI }, { now: OPEN, fetchImpl })).toEqual({ status: 'off' });
    expect(waplify.sent).toHaveLength(0);
  });

  it('AI_REPLY_MODE off (the default) books nothing and sends nothing', async () => {
    await customerWrites('hi');
    expect(await firstReply.scheduleFirstReply(RAVI, OPEN)).toBe('off');
    expect((await chat()).firstReply?.state).toBeUndefined();
  });

  it('AI_REPLY_STYLE=every_message leaves the chat to Rexa: no booking, and a stale booking is closed', async () => {
    liveEnv();
    process.env.AI_REPLY_STYLE = 'every_message';
    await customerWrites('hi');
    expect(await firstReply.scheduleFirstReply(RAVI, OPEN)).toBe('off');
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { firstReply: { state: 'scheduled' } } });
    expect(await run()).toEqual({ status: 'off' });
    expect((await chat()).firstReply.state).toBe('skipped');
    expect(waplify.sent).toHaveLength(0);
  });

  it('uses SPROCKET_MODEL for the welcome', async () => {
    liveEnv();
    process.env.SPROCKET_MODEL = 'claude-haiku-5-5';
    process.env.AI_REPLY_MODEL = 'claude-opus-5-5';
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    await run();
    expect(api.calls[0].params.model).toBe('claude-haiku-5-5');
    expect(api.calls[0].params.tools).toBeUndefined(); // no lookups: nothing to make up from
  });
});

describe('exactly once', () => {
  it('the same webhook twice and a second quick message → one booking, one message', async () => {
    liveEnv();
    expect((await hook('hi', 'wamid.A')).status).toBe(200);
    expect((await hook('hi', 'wamid.A')).status).toBe(200); // Waplify retry
    expect((await hook('do you have Thar mats?', 'wamid.B')).status).toBe(200); // two quick messages
    const booked = await chat();
    expect(booked.firstReply.state).toBe('scheduled');
    expect(booked.messages.filter((m) => m.dir === 'in')).toHaveLength(2);

    expect(await run({ now: new Date(OPEN.getTime() + DEFAULT_FIRST_REPLY_WAIT_MS) })).toEqual({ status: 'sent' });
    expect(await run()).toEqual({ status: 'nothing' }); // the job again (BullMQ retry / duplicate)
    expect(waplify.sent).toHaveLength(1);
    expect(api.calls).toHaveLength(1);
    const c = await chat();
    expect(c.firstReply.state).toBe('sent');
    expect(outbound(c)).toHaveLength(1);
    expect(outbound(c)[0]).toMatchObject({ by: 'assistant', state: 'sent', waId: 'wamid.out1' });
    // Both messages were read together.
    expect(api.calls[0].params.messages[0].content).toBe('hi\ndo you have Thar mats?');
  });

  it('two workers at once → one message', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    const results = await Promise.all([run(), run(), run()]);
    expect(results.filter((r) => r.status === 'sent')).toHaveLength(1);
    expect(waplify.sent).toHaveLength(1);
  });

  it('a chat already answered by anyone is never booked; a later message never books again', async () => {
    liveEnv();
    await customerWrites('hi');
    await conversations.appendOutbound(RAVI, { by: 'staff', text: 'Hello from the team', state: 'sent' });
    expect(await firstReply.scheduleFirstReply(RAVI, OPEN)).toBe('not_first');

    const OTHER = '+919812345678';
    await customerWrites('hi', OPEN, OTHER);
    expect(await firstReply.scheduleFirstReply(OTHER, OPEN)).toBe('scheduled');
    await firstReply.processFirstReply({ phone: OTHER }, { now: OPEN, fetchImpl });
    await customerWrites('hello again', OPEN, OTHER);
    expect(await firstReply.scheduleFirstReply(OTHER, OPEN)).toBe('not_first');
    expect(waplify.sent).toHaveLength(1);
  });

  it('a send that may have gone out (crash while sending) is never sent again', async () => {
    liveEnv();
    await customerWrites('hi');
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { firstReply: { state: 'sending' } } });
    expect(await run()).toEqual({ status: 'nothing' });
    expect(waplify.sent).toHaveLength(0);
  });
});

describe('a person first', () => {
  it('a team reply before the timer → no automatic message', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    // The salesperson answers from the panel (this also pauses the chat).
    await conversations.claimStaffSend(RAVI, 'k1', { text: 'Hi Ravi, which car?', staffName: 'Priya' });
    await conversations.settleStaffSend(RAVI, 'k1', { state: 'sent', waId: 'wamid.staff' });
    expect(await run()).toEqual({ status: 'paused' });
    const c = await chat();
    expect(c.firstReply).toMatchObject({ state: 'skipped' });
    expect(waplify.sent).toHaveLength(0);
    expect(api.calls).toHaveLength(0);
  });

  it('a team reply that was resumed afterwards still means no automatic message', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    await conversations.claimStaffSend(RAVI, 'k1', { text: 'Hi', staffName: 'Priya' });
    await conversations.resume(RAVI, null);
    expect(await run()).toEqual({ status: 'staff_replied' });
    expect(waplify.sent).toHaveLength(0);
  });

  it('a team reply WHILE Sprocket is writing wins: the draft is never sent', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    // The person's message lands between Sprocket writing and the send.
    const original = conversations.commitFirstReply.bind(conversations);
    const spy = jest.spyOn(conversations, 'commitFirstReply').mockImplementationOnce(async (...args) => {
      await conversations.claimStaffSend(RAVI, 'k2', { text: 'Hi', staffName: 'Priya' });
      return original(...args);
    });
    expect(await run()).toEqual({ status: 'staff_replied' });
    spy.mockRestore();
    expect(waplify.sent).toHaveLength(0);
    expect((await chat()).firstReply.state).toBe('skipped');
  });

  it('the atomic gate itself refuses once a staff message is in the chat', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    await conversations.claimFirstReply(RAVI, OPEN);
    await conversations.appendOutbound(RAVI, { by: 'staff', text: 'Hi', state: 'sent' });
    expect(await conversations.commitFirstReply(RAVI, OPEN)).toBe(false);
  });

  it('a chat paused by staff gets nothing; STOP gets nothing', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    await conversations.pause(RAVI, { reason: 'staff', summary: 'Paused by Priya' });
    expect(await run()).toEqual({ status: 'paused' });

    const OTHER = '+919812345678';
    await customerWrites('hi', OPEN, OTHER);
    await firstReply.scheduleFirstReply(OTHER, OPEN);
    await optOuts.optOut(OTHER, { source: 'reply', provider: 'waplify', keyword: 'STOP' });
    expect(await firstReply.processFirstReply({ phone: OTHER }, { now: OPEN, fetchImpl })).toEqual({ status: 'opted_out' });
    expect(waplify.sent).toHaveLength(0);
  });
});

describe('timing', () => {
  it('office hours: waits for a person (5 minutes by default, AI_FIRST_REPLY_WAIT_MINUTES to change)', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    expect((await chat()).firstReply.dueAt.getTime() - OPEN.getTime()).toBe(DEFAULT_FIRST_REPLY_WAIT_MS);

    process.env.AI_FIRST_REPLY_WAIT_MINUTES = '10';
    const OTHER = '+919812345678';
    await customerWrites('hi', OPEN, OTHER);
    await firstReply.scheduleFirstReply(OTHER, OPEN);
    const c = await WhatsAppConversation.findById(OTHER).lean();
    expect(c.firstReply.dueAt.getTime() - OPEN.getTime()).toBe(10 * 60_000);
  });

  it('outside office hours: answers after a short pause, and says the team is away', async () => {
    liveEnv();
    await customerWrites('hi', CLOSED);
    await firstReply.scheduleFirstReply(RAVI, CLOSED);
    expect((await chat()).firstReply.dueAt.getTime() - CLOSED.getTime()).toBe(FIRST_REPLY_CLOSED_WAIT_MS);
    await run({ now: CLOSED });
    expect(api.calls[0].params.system[1].text).toMatch(/closed right now/);
  });
});

describe('what is sent', () => {
  it('shadow mode drafts only: nothing reaches WhatsApp', async () => {
    process.env.AI_REPLY_MODE = 'shadow';
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    expect(await run()).toEqual({ status: 'shadow' });
    const c = await chat();
    expect(c.firstReply.state).toBe('shadow');
    expect(outbound(c)[0]).toMatchObject({ state: 'shadow' });
    expect(waplify.sent).toHaveLength(0);
  });

  it('the AI is down → the fixed welcome goes, once', async () => {
    liveEnv();
    api.script.push(new APIConnectionError());
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    expect(await run()).toEqual({ status: 'sent' });
    expect(waplify.sent).toHaveLength(1);
    const c = await chat();
    expect(outbound(c)[0]).toMatchObject({ by: 'system', text: firstReply.WELCOME_TEXT.open });
  });

  it('a draft with a made-up price or link is never sent: the fixed welcome goes instead', async () => {
    liveEnv();
    api.script.push(text('Hi! Thar mats are ₹4,499. A team member will reply shortly.'));
    await customerWrites('price of thar mats?');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    await run();
    expect(waplify.sent).toHaveLength(1);
    const c = await chat();
    expect(outbound(c)).toHaveLength(1);
    expect(outbound(c)[0].text).toBe(firstReply.WELCOME_TEXT.open);
    expect(outbound(c)[0].text).not.toMatch(/4,?499/);
  });

  it('Waplify busy → retried, and still one message; refused for good → not resent', async () => {
    liveEnv();
    await customerWrites('hi');
    await firstReply.scheduleFirstReply(RAVI, OPEN);
    waplify.next.push({ status: 503, json: { status: 'error', message: 'busy' } });
    await expect(run()).rejects.toBeInstanceOf(rexa.RetryLater);
    expect((await chat()).firstReply.state).toBe('scheduled');
    expect(await run()).toEqual({ status: 'sent' });
    expect(outbound(await chat()).filter((m) => m.state === 'sent')).toHaveLength(1);

    const OTHER = '+919812345678';
    await customerWrites('hi', OPEN, OTHER);
    await firstReply.scheduleFirstReply(OTHER, OPEN);
    waplify.next.push({ status: 400, json: { status: 'error', message: 'invalid number' } });
    expect(await firstReply.processFirstReply({ phone: OTHER }, { now: OPEN, fetchImpl })).toEqual({ status: 'send_failed' });
    expect(await firstReply.processFirstReply({ phone: OTHER }, { now: OPEN, fetchImpl })).toEqual({ status: 'nothing' });
    const c = await WhatsAppConversation.findById(OTHER).lean();
    expect(c).toMatchObject({ needsHuman: true, firstReply: { state: 'failed' } });
  });
});
