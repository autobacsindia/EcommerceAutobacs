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
const { default: SalesActivity } = await import('../models/SalesActivity.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const { _resetTemplateCache, fillTemplate, listReplyTemplates } = await import('../services/rexa/staffReplyService.js');
const { processProviderSend, CHECK_DELAY_MS } = await import('../services/rexa/inboxSendService.js');
const {
  CHECKING_NOTE, NOT_SENT_NOTE, CHECKING_WINDOW_MS, MATCH_WINDOW_MS,
} = await import('../services/rexa/unconfirmedSend.js');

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
let templatePage; // (page: number) => response; defaults to TEMPLATES on page 1
let syncReply; // POST /templates/sync (Waplify pulls the templates from Meta)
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
  templatePage = (page) => respond(200, { templates: page === 1 ? TEMPLATES : [] });
  syncReply = () => respond(200, { status: 'success', summary: { total_meta_templates: 3, created: 0, updated: 0, deleted: 0 } });
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/api/v1/templates/sync')) return syncReply();
    const tpl = String(url).match(/\/api\/v1\/templates\/\?page=(\d+)&limit=(\d+)$/);
    if (tpl) return templatePage(Number(tpl[1]), Number(tpl[2]));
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

const sends = () => calls.filter((c) => c.method === 'POST' && !c.url.endsWith('/templates/sync'));
const syncs = () => calls.filter((c) => c.url.endsWith('/api/v1/templates/sync'));

describe('a reply WhatsApp accepted is never shown as "Not sent" (owner 2026-12-17)', () => {
  it('a database blip while recording it: retried, stays sent, sent ONCE', async () => {
    await say();
    const real = conversations.settleStaffSend;
    let first = true;
    jest.spyOn(conversations, 'settleStaffSend').mockImplementation(async (...args) => {
      if (first) { first = false; throw new Error('connection reset'); }
      return real.apply(conversations, args);
    });
    const res = await send(sales, { text: 'Yes, in stock.', clientKey: key() });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('sent');
    expect(sends()).toHaveLength(1);
    const out = (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.dir === 'out');
    expect(out).toMatchObject({ by: 'staff', state: 'sent' });
    expect(out.note).toBeUndefined();
  });

  it('it can never be recorded: still "sent" to the salesperson, left as "sending" (may have gone out), not "failed"', async () => {
    await say();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const real = conversations.settleStaffSend;
    jest.spyOn(conversations, 'settleStaffSend').mockImplementation(async (phone, k, fields) => {
      if (fields.state === 'sent') throw new Error('database down');
      return real.call(conversations, phone, k, fields);
    });
    const res = await send(sales, { text: 'Yes, in stock.', clientKey: key() });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('sent');
    expect(sends()).toHaveLength(1);
    const out = (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.dir === 'out');
    expect(out.state).toBe('sending');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('WAS sent but could not be recorded'));
  });

  it('WhatsApp refused it: still "failed" with the reason (unchanged)', async () => {
    await say();
    next.push(respond(400, { status: 'error', message: 'Invalid recipient' }));
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.body.outcome).toBe('failed');
    const out = (await WhatsAppConversation.findById(RAVI).lean()).messages.find((m) => m.dir === 'out');
    expect(out.state).toBe('failed');
  });
});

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
    // Counted for the daily target: one message, and the customer as one follow-up.
    expect(await SalesActivity.countDocuments({ kind: 'message', customer: '9876543210' })).toBe(1);
    expect(await SalesActivity.countDocuments({ kind: 'follow_up', customer: '9876543210', outcome: 'whatsapp' })).toBe(1);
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
    // A failed send counts nothing toward the daily target.
    expect(await SalesActivity.countDocuments()).toBe(0);
  });

  it('a 5xx is "checking whether it went out", not re-sent', async () => {
    await say();
    next.push(respond(503, { detail: 'busy' }));
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(502);
    expect(res.body.message).toBe(CHECKING_NOTE);
    expect(sends()).toHaveLength(1);
  });
});

/*
 * Live 2026-12-19 10:51 IST: Waplify did not answer for ~40 s. "sure" to …8589 timed out
 * after 10 s and sat as "Not delivered — may or may not have reached the customer"
 * for good. Waplify echoes every message it really sends (message.sent), so the echo
 * — or its absence — now settles it.
 */
describe('Waplify did not answer in time (2026-12-19)', () => {
  const timeout = () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; return e; };
  const failNextWith = (err) => {
    const real = global.fetch.getMockImplementation();
    global.fetch.mockImplementationOnce(async (url, init = {}) => {
      await real(url, init); // counted as a send attempt
      throw err;
    });
  };
  const staffOut = async () => (await WhatsAppConversation.findById(RAVI).lean()).messages.filter((m) => m.dir === 'out');
  const panelChat = (token = sales) => request(app).get(`${CHATS}/${encodeURIComponent(RAVI)}`).set('Authorization', `Bearer ${token}`);

  it('a timeout: 502, ONE call, stored unconfirmed; the panel says "checking", then "Not sent" after 3 minutes', async () => {
    await say();
    failNextWith(timeout());
    const clientKey = key();
    const res = await send(sales, { text: 'sure', clientKey });
    expect(res.status).toBe(502);
    expect(res.body.message).toBe(CHECKING_NOTE);
    expect(res.body.checking).toBe(true);
    expect(sends()).toHaveLength(1);
    const [out] = await staffOut();
    expect(out).toMatchObject({ by: 'staff', state: 'failed', unconfirmed: true, text: 'sure' });
    expect(out.waId).toBeUndefined();

    // Right after: not a red "Not delivered" — staff are asked to wait, not to resend.
    const shown = (await panelChat()).body.chat.messages.find((m) => m.by === 'staff');
    expect(shown).toMatchObject({ state: 'sending', note: CHECKING_NOTE });

    // The same request retried (double-click / network replay): nothing sent again.
    const again = await send(sales, { text: 'sure', clientKey });
    expect(again.body.outcome).toBe('duplicate');
    expect(sends()).toHaveLength(1);

    // No echo in 3 minutes: it did not go out. Now it says so, and staff send it again.
    await WhatsAppConversation.updateOne({ _id: RAVI }, { $set: { 'messages.$[m].at': new Date(Date.now() - CHECKING_WINDOW_MS - 1000) } }, { arrayFilters: [{ 'm.by': 'staff' }] });
    const later = (await panelChat()).body.chat.messages.find((m) => m.by === 'staff');
    expect(later).toMatchObject({ state: 'failed', note: NOT_SENT_NOTE });
  });

  it('Waplify sent it after all: its echo marks THAT reply sent — no second "Waplify inbox" bubble', async () => {
    await say();
    failNextWith(timeout());
    const res = await send(sales, { text: 'sure', clientKey: key() });
    expect(res.status).toBe(502);

    const echo = { phone: RAVI, waId: 'wamid.late1', at: new Date().toISOString() };
    expect(await processProviderSend(echo)).toEqual({ status: 'confirmed' });
    const out = await staffOut();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ by: 'staff', state: 'sent', waId: 'wamid.late1', text: 'sure' });
    expect(out[0].unconfirmed).toBeUndefined();
    expect(out[0].note).toBeUndefined();
    expect((await WhatsAppConversation.findById(RAVI).lean()).needsHuman).toBe(false);
    const shown = (await panelChat()).body.chat.messages.find((m) => m.by === 'staff');
    expect(shown).toMatchObject({ state: 'sent', note: null });

    // The echo job retried: still one message.
    expect(await processProviderSend(echo)).toEqual({ status: 'ours' });
    expect(await staffOut()).toHaveLength(1);
  });

  it('an echo long after the timeout is a Waplify inbox message, not this reply', async () => {
    await say();
    failNextWith(timeout());
    await send(sales, { text: 'sure', clientKey: key() });
    const late = new Date(Date.now() + MATCH_WINDOW_MS + 60 * 1000);
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.inbox9', at: late.toISOString() })).toEqual({ status: 'recorded' });
    const out = await staffOut();
    expect(out).toHaveLength(2);
    expect(out.find((m) => m.text === 'sure')).toMatchObject({ state: 'failed', unconfirmed: true });
  });

  it('two timed-out replies and two echoes: each echo takes ONE reply, oldest first', async () => {
    await say();
    failNextWith(timeout());
    await send(sales, { text: 'first', clientKey: key() });
    failNextWith(new Error('socket hang up'));
    await send(sales, { text: 'second', clientKey: key() });
    const at = new Date().toISOString();
    const results = await Promise.all([
      processProviderSend({ phone: RAVI, waId: 'wamid.a', at }),
      processProviderSend({ phone: RAVI, waId: 'wamid.b', at }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['confirmed', 'confirmed']);
    const out = await staffOut();
    expect(out).toHaveLength(2);
    expect(out.every((m) => m.state === 'sent' && m.waId)).toBe(true);
    expect(new Set(out.map((m) => m.waId)).size).toBe(2);
  });

  it('HTTP 429 (Waplify refused it): plainly "Not sent", nothing to check', async () => {
    await say();
    next.push(respond(429, { detail: 'Rate limit exceeded' }));
    const res = await send(sales, { text: 'Hello', clientKey: key() });
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/^Not sent: WhatsApp is busy/);
    expect(res.body.checking).toBe(false);
    const [out] = await staffOut();
    expect(out.state).toBe('failed');
    expect(out.unconfirmed).toBeUndefined();
  });

  it('a send that worked is never touched by an echo of something else', async () => {
    await say();
    const res = await send(sales, { text: 'Yes, in stock.', clientKey: key() });
    expect(res.body.outcome).toBe('sent');
    // A minute later: clearly a person in the Waplify inbox, not Waplify's welcome.
    expect(await processProviderSend({ phone: RAVI, waId: 'wamid.other', at: new Date(Date.now() + 60 * 1000).toISOString() })).toEqual({ status: 'recorded' });
    const out = await staffOut();
    expect(out.find((m) => m.text === 'Yes, in stock.')).toMatchObject({ state: 'sent', waId: 'wamid.out1' });
  });

  it('the panel keeps "checking" until the echo job (20 s after the webhook) has had its chance', () => {
    expect(CHECKING_WINDOW_MS).toBeGreaterThan(MATCH_WINDOW_MS + CHECK_DELAY_MS);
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
    // The others are not hidden: each says why it cannot be sent from here.
    expect(list.body.unavailable).toEqual([
      { name: 'draft_one', why: expect.stringMatching(/waiting for meta/i) },
      { name: 'with_photo', why: expect.stringMatching(/photo/i) },
    ]);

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

describe('templates stay in step with Waplify (2026-12-16: "approved but not found")', () => {
  const tpl = (i) => ({ id: `t${i}`, name: `t_${String(i).padStart(3, '0')}`, status: 'APPROVED', body: 'Hi {{1}}', variable_count: 1 });
  const templateCalls = () => calls.filter((c) => c.method === 'GET' && c.url.includes('/api/v1/templates/'));

  it('reads EVERY page: a template on page 2 is listed and can be sent', async () => {
    const all = Array.from({ length: 150 }, (_, i) => tpl(i + 1));
    templatePage = (page, limit) => respond(200, { templates: all.slice((page - 1) * limit, page * limit), total: all.length });
    await say(new Date(Date.now() - 25 * HOUR));
    const list = await request(app).get(`${CHATS}/templates`).set('Authorization', `Bearer ${sales}`);
    expect(list.body.templates).toHaveLength(150);
    expect(templateCalls().map((c) => c.url.split('?')[1])).toEqual(['page=1&limit=100', 'page=2&limit=100']);
    const res = await send(sales, { template: 't_150', params: ['Ravi'], clientKey: key() });
    expect(res.status).toBe(200);
    expect(sends()[0].body).toMatchObject({ template_name: 't_150' });
  });

  it('an API that ignores ?page (same page every time) neither loops nor duplicates', async () => {
    const page = Array.from({ length: 100 }, (_, i) => tpl(i + 1));
    templatePage = () => respond(200, { templates: page });
    const out = await listReplyTemplates();
    expect(out.templates).toHaveLength(100);
    expect(templateCalls()).toHaveLength(2);
  });

  it('approved in Meta but not yet in Waplify: a send asks Waplify to sync, then finds and sends it', async () => {
    await listReplyTemplates({ now: new Date(Date.now() - 60_000) }); // cached a minute ago
    let synced = false;
    syncReply = () => { synced = true; return respond(200, { status: 'success', summary: { total_meta_templates: 4, created: 1 } }); };
    templatePage = (p) => respond(200, { templates: p === 1 ? [...TEMPLATES, ...(synced ? [tpl(7)] : [])] : [] });
    await say(new Date(Date.now() - 25 * HOUR));
    const res = await send(sales, { template: 't_007', params: ['Ravi'], clientKey: key() });
    expect(res.status).toBe(200);
    expect(syncs()).toHaveLength(1);
    expect(sends()).toHaveLength(1);
    expect(sends()[0].body).toMatchObject({ template_name: 't_007' });
  });

  it('a failed sync still lists what Waplify has, and a sync is asked at most once a minute', async () => {
    syncReply = () => respond(500, { detail: 'meta down' });
    const t0 = Date.now();
    const out = await listReplyTemplates({ now: new Date(t0), fresh: true });
    expect(out.templates.map((t) => t.name)).toEqual(['follow_up']);
    await listReplyTemplates({ now: new Date(t0 + 20_000), fresh: true }); // re-read, no second sync
    expect(syncs()).toHaveLength(1);
    await listReplyTemplates({ now: new Date(t0 + 70_000), fresh: true });
    expect(syncs()).toHaveLength(2);
  });

  it('a plain list never asks Waplify to sync (only Refresh / a send miss does)', async () => {
    await request(app).get(`${CHATS}/templates`).set('Authorization', `Bearer ${sales}`);
    expect(syncs()).toHaveLength(0);
  });

  it('"Refresh list" re-reads Waplify, but not more than every 15 seconds', async () => {
    const t0 = Date.now();
    await listReplyTemplates({ now: new Date(t0) });
    await listReplyTemplates({ now: new Date(t0 + 5_000), fresh: true }); // too soon: cached
    expect(templateCalls()).toHaveLength(1);
    await listReplyTemplates({ now: new Date(t0 + 20_000), fresh: true });
    expect(templateCalls()).toHaveLength(2);
    const res = await request(app).get(`${CHATS}/templates?fresh=1`).set('Authorization', `Bearer ${sales}`);
    expect(res.status).toBe(200);
    expect(res.body.fetchedAt).toEqual(expect.any(String));
  });

  it('Waplify down after a good read: the last list is still shown, with why', async () => {
    const t0 = Date.now();
    await listReplyTemplates({ now: new Date(t0) });
    templatePage = () => respond(503, { detail: 'busy' });
    const out = await listReplyTemplates({ now: new Date(t0 + 10 * 60_000) });
    expect(out.templates.map((t) => t.name)).toEqual(['follow_up']);
    expect(out.reason).toMatch(/last list/i);
  });

  it('Waplify down with nothing cached: an empty list and a clear reason, never a 500', async () => {
    templatePage = () => respond(401, { detail: 'bad key' });
    const res = await request(app).get(`${CHATS}/templates`).set('Authorization', `Bearer ${sales}`);
    expect(res.status).toBe(200);
    expect(res.body.templates).toEqual([]);
    expect(res.body.reason).toMatch(/refresh list/i);
  });

  it('a named-blank template and a rejected one are listed as unavailable with why', async () => {
    templatePage = (p) => respond(200, p === 1 ? [
      { name: 'named_one', status: 'APPROVED', body: 'Hi {{name}}', parameter_format: 'NAMED' },
      { name: 'bad_one', status: 'REJECTED', body: 'x' },
    ] : []);
    const out = await listReplyTemplates();
    expect(out.templates).toEqual([]);
    expect(out.unavailable).toEqual([
      { name: 'bad_one', why: expect.stringMatching(/rejected/i) },
      { name: 'named_one', why: expect.stringMatching(/named blanks/i) },
    ]);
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
