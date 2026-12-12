/**
 * A salesperson replies to a customer's WhatsApp chat from the panel, through the REAL
 * app (POST /api/v1/staff/whatsapp-chats/:phone/reply). Waplify is a fetch double:
 * nothing leaves the test.
 *
 *   - inside 24 h: free text, stored with who wrote it; the assistant goes quiet
 *   - the same send key twice (double-click) → ONE message to Waplify
 *   - after 24 h: free text refused before any call; an approved template goes out
 *   - STOP, WHATSAPP_MODE off / shadow, a closed window at Waplify, who may reply
 */
import crypto from 'crypto';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const { _resetTemplateCache, fillTemplate } = await import('../services/rexa/staffReplyService.js');

jest.setTimeout(120000);

const CHATS = '/api/v1/staff/whatsapp-chats';
const RAVI = '+919876543210';
const PASSWORD = 'SecurePass123!';
const ENV = { ...process.env };
const HOUR = 60 * 60 * 1000;

let n = 0;
async function tokenFor(role, staff) {
  n += 1;
  const email = `reply${n}@autobacs.test`;
  await User.create({
    name: `${role} ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
}
const key = () => crypto.randomBytes(8).toString('hex');
const send = (token, body, phone = RAVI) => request(app).post(`${CHATS}/${encodeURIComponent(phone)}/reply`)
  .set('Authorization', `Bearer ${token}`).send(body);

// Waplify double
let calls;
let next;
const TEMPLATES = [
  { name: 'follow_up', status: 'APPROVED', body: 'Hi {{1}}, this is {{2}} from Autobacs. Still looking for {{3}}?', variable_count: 3 },
  { name: 'draft_one', status: 'PENDING', body: 'Not yet', variable_count: 0 },
  { name: 'with_photo', status: 'APPROVED', body: 'See this', variable_count: 0, requires_media: true },
];
const respond = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });

const say = (at = new Date()) => conversations.recordInbound(RAVI, { waId: `wamid.in${key()}`, text: 'Do you have Thar mats?', name: 'Ravi', at });

let sales;
beforeEach(async () => {
  process.env.WHATSAPP_MODE = 'live';
  process.env.WHATSAPP_PROVIDER = 'waplify';
  process.env.WAPLIFY_API_KEY = 'wk-test-not-real';
  delete process.env.WHATSAPP_TEST_RECIPIENTS;
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  _resetTemplateCache();
  calls = [];
  next = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/api/v1/templates/')) return respond(200, { templates: TEMPLATES });
    // Let a second, concurrent request reach the claim while this one is "on the wire".
    await new Promise((r) => { setTimeout(r, 30); });
    return next.length ? next.shift() : respond(200, { status: 'success', message_id: `wamid.out${calls.length}` });
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  sales = await tokenFor('staff', { team: 'sales' });
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });

const sends = () => calls.filter((c) => c.method === 'POST');

describe('inside the 24-hour window', () => {
  it('sends free text through Waplify, stores who wrote it, and the assistant goes quiet', async () => {
    await say();
    const res = await send(sales, { text: '  Yes! 4,499 for the 7D mats.  ', clientKey: key() });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('sent');
    expect(sends()).toHaveLength(1);
    expect(sends()[0].url).toBe('https://server.waplify.io/api/v1/messages/send-message');
    expect(sends()[0].body).toMatchObject({ contact_phone: '919876543210', message_type: 'text', message: 'Yes! 4,499 for the 7D mats.' });

    const c = await WhatsAppConversation.findById(RAVI).lean();
    const out = c.messages.find((m) => m.dir === 'out');
    expect(out).toMatchObject({ by: 'staff', state: 'sent', waId: expect.stringMatching(/^wamid\.out\d+$/), staffName: expect.stringMatching(/^staff/) });
    expect(String(out.staff)).toBeTruthy();
    expect(c.paused).toBe(true);
    expect(c.handoff.reason).toBe('staff');
    expect(c.needsHuman).toBe(false);
    expect(res.body.chat.messages.at(-1)).toMatchObject({ by: 'staff', state: 'sent' });
    expect(res.body.chat.reply).toMatchObject({ allowed: true, windowOpen: true, optedOut: false });
  });

  it('AI_REPLY_STYLE=salesman: the reply does NOT pause the AI for good (it goes quiet on time instead)', async () => {
    process.env.AI_REPLY_STYLE = 'salesman';
    try {
      await say();
      const res = await send(sales, { text: 'Hi, which car is it for?', clientKey: key() });
      expect(res.body.outcome).toBe('sent');
      const c = await WhatsAppConversation.findById(RAVI).lean();
      expect(c.paused).toBe(false);
      expect(c.messages.find((m) => m.dir === 'out')).toMatchObject({ by: 'staff', state: 'sent' });
    } finally {
      delete process.env.AI_REPLY_STYLE;
    }
  });

  it('a double-click (same send key, at the same time) sends ONE message', async () => {
    await say();
    const k = key();
    const [a, b] = await Promise.all([send(sales, { text: 'Hello', clientKey: k }), send(sales, { text: 'Hello', clientKey: k })]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.outcome, b.body.outcome].sort()).toEqual(['duplicate', 'sent']);
    expect(sends()).toHaveLength(1);
    // …and a retry later still sends nothing
    expect((await send(sales, { text: 'Hello', clientKey: k })).body.outcome).toBe('duplicate');
    expect(sends()).toHaveLength(1);
    const c = await WhatsAppConversation.findById(RAVI).lean();
    expect(c.messages.filter((m) => m.by === 'staff')).toHaveLength(1);
  });

  it('Waplify says the window closed after all: 502, stored as failed with why, never retried', async () => {
    await say();
    next.push(respond(403, { detail: 'Cannot send free-form message: outside the 24-hour customer service window' }));
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/24-hour window has closed/);
    expect(sends()).toHaveLength(1);
    const out = (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.by === 'staff');
    expect(out).toMatchObject({ state: 'failed' });
  });

  it('a timeout is reported as "may or may not have reached the customer", not re-sent', async () => {
    await say();
    next.push(respond(503, { detail: 'busy' }));
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/may or may not/);
    expect(sends()).toHaveLength(1);
  });
});

describe('after 24 hours', () => {
  const old = () => say(new Date(Date.now() - 25 * HOUR));

  it('free text is refused with a clear message before anything is sent or stored', async () => {
    await old();
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/more than 24 hours.*template/i);
    expect(sends()).toHaveLength(0);
    expect((await WhatsAppConversation.findById(RAVI).lean()).messages.filter((m) => m.dir === 'out')).toHaveLength(0);
  });

  it('lists only approved templates with no photo, and sends one with its blanks filled', async () => {
    await old();
    const list = await request(app).get(`${CHATS}/templates`).set('Authorization', `Bearer ${sales}`);
    expect(list.status).toBe(200);
    expect(list.body.templates.map((t) => t.name)).toEqual(['follow_up']);
    expect(list.body.templates[0].variables).toBe(3);

    const res = await send(sales, { template: 'follow_up', params: ['Ravi', 'Anu', 'Thar mats'], clientKey: key() });
    expect(res.status).toBe(200);
    expect(sends()).toHaveLength(1);
    expect(sends()[0].url).toBe('https://server.waplify.io/api/v1/messages/send');
    expect(sends()[0].body).toMatchObject({ template_name: 'follow_up', contact_phone: '919876543210', body_data: { 1: 'Ravi', 2: 'Anu', 3: 'Thar mats' } });
    const out = (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.by === 'staff');
    expect(out).toMatchObject({ template: 'follow_up', state: 'sent', text: 'Hi Ravi, this is Anu from Autobacs. Still looking for Thar mats?' });
  });

  it('refuses a template that is not approved, or with a blank left empty', async () => {
    await old();
    expect((await send(sales, { template: 'draft_one', params: [], clientKey: key() })).status).toBe(422);
    expect((await send(sales, { template: 'with_photo', params: [], clientKey: key() })).status).toBe(422);
    expect((await send(sales, { template: 'follow_up', params: ['Ravi', '', 'mats'], clientKey: key() })).status).toBe(400);
    expect(sends()).toHaveLength(0);
  });
});

describe('the switches', () => {
  it('a customer who replied STOP gets nothing', async () => {
    await say();
    await optOuts.optOut(RAVI, { source: 'reply', provider: 'waplify', keyword: 'STOP' });
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/STOP/);
    expect(sends()).toHaveLength(0);
  });

  it('WHATSAPP_MODE=off: refused; shadow: kept as a draft, nothing sent', async () => {
    await say();
    process.env.WHATSAPP_MODE = 'off';
    expect((await send(sales, { text: 'Hello', clientKey: key() })).status).toBe(503);
    process.env.WHATSAPP_MODE = 'shadow';
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('shadow');
    expect(sends()).toHaveLength(0);
    const out = (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.by === 'staff');
    expect(out).toMatchObject({ state: 'shadow', note: expect.stringMatching(/practice mode/) });
  });

  it('a number not on WHATSAPP_TEST_RECIPIENTS is only drafted', async () => {
    await say();
    process.env.WHATSAPP_TEST_RECIPIENTS = '+919999999999';
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.body.outcome).toBe('shadow');
    expect(sends()).toHaveLength(0);
  });
});

describe('who and what', () => {
  it('closed to the public, customers and staff outside GTM; admin may reply', async () => {
    await say();
    const body = { text: 'Hello', clientKey: key() };
    // No session: CSRF or auth refuses it first — either way never a send.
    expect([401, 403]).toContain((await request(app).post(`${CHATS}/${RAVI}/reply`).send(body)).status);
    expect((await send(await tokenFor('customer'), body)).status).toBe(403);
    expect((await send(await tokenFor('staff', { team: 'accounts' }), body)).status).toBe(403);
    expect(sends()).toHaveLength(0);
    expect((await send(await tokenFor('admin'), body)).status).toBe(200);
  });

  it('bad input: no key, both text and template, an unknown chat', async () => {
    await say();
    expect((await send(sales, { text: 'Hello' })).status).toBe(400);
    expect((await send(sales, { text: 'Hi', template: 'follow_up', clientKey: key() })).status).toBe(400);
    expect((await send(sales, { text: '   ', clientKey: key() })).status).toBe(400);
    expect((await send(sales, { text: 'x'.repeat(4097), clientKey: key() })).status).toBe(400);
    expect((await send(sales, { text: 'Hi', clientKey: key() }, '+919811111111')).status).toBe(404);
    expect(sends()).toHaveLength(0);
  });

  it('fillTemplate leaves a missing blank visible rather than inventing text', () => {
    expect(fillTemplate('Hi {{1}}, {{2}}', ['Ravi'])).toBe('Hi Ravi, {{2}}');
  });
});
