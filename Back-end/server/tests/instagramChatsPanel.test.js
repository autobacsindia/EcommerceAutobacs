/**
 * Instagram chats for staff (/api/v1/staff/instagram-chats and the sales inbox tab),
 * through the REAL app. Instagram is a fetch double: nothing leaves the test.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import * as dbHandler from './db-handler.js';

jest.setTimeout(60000);
const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: Instagram } = await import('../models/InstagramConversation.js');
const { default: repo } = await import('../repositories/instagramConversationRepository.js');
const { default: leadSync } = await import('../services/leadSyncService.js');
const { acceptEcho } = await import('../services/instagram/dmService.js');
const { sendDmReply } = await import('../services/instagram/dmPanelService.js');
const live = await import('../services/rexa/liveChats.js');
const { onChatEvent } = await import('../services/chatEvents.js');

const BASE = '/api/v1/staff/instagram-chats';
const INBOX = '/api/v1/staff/sales-inbox';
const FAN = '9000001';
const CHAT = `ig:${FAN}`;
const HOUR = 3_600_000;
const ENV = { ...process.env };
const PASSWORD = 'SecurePass123!';
let hash;
let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `igpanel${n}@autobacs.test`;
  const user = await User.create({ name: `Person ${n}`, email, phone: `93000000${String(n).padStart(2, '0')}`, passwordHash: hash, role, ...(staff && { staff: { active: true, isHead: false, ...staff } }) });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const token = res.headers['set-cookie'].find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
  const call = (method, path, body) => request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);
  return { user, get: (p) => call('get', p), post: (p, b = {}) => call('post', p, b) };
}
const exec = () => login('staff', { team: 'sales', subRole: 'executive' });
const head = () => login('staff', { team: 'sales', isHead: true });

const says = (text = 'Bodykit for F10?', { fan = FAN, at = new Date(Date.now() - 60_000), mid = `m${Math.random()}` } = {}) =>
  repo.recordInbound(`ig:${fan}`, { waId: mid, text, type: 'text', at, awaitTeam: true });
const chat = () => Instagram.findById(CHAT).lean();

let sent;
let answer;
beforeAll(async () => { hash = await bcrypt.hash(PASSWORD, 4); await dbHandler.connect(); });
beforeEach(async () => {
  for (const k of Object.keys(process.env)) if (/^(INSTAGRAM_|AI_)/.test(k)) delete process.env[k];
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  Object.assign(process.env, { INSTAGRAM_AI_MODE: 'shadow', INSTAGRAM_ACCESS_TOKEN: 'ig-token-not-real', INSTAGRAM_USER_ID: '17840000000000001', ANTHROPIC_API_KEY: 'sk-test-not-real' });
  sent = [];
  answer = () => ({ status: 200, json: { message_id: `out${sent.length}` } });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    const r = answer();
    if (r instanceof Error) throw r;
    return { ok: r.status < 300, status: r.status, json: async () => r.json };
  });
  for (const k of ['warn', 'error', 'log']) jest.spyOn(console, k).mockImplementation(() => {});
  await says('Bodykit for F10?', { mid: 'm1' });
  await repo.setProfile(CHAT, { username: 'ravi.cars', name: 'Ravi' });
});
afterEach(async () => { jest.restoreAllMocks(); live._resetLiveChats(); await dbHandler.clearDatabase(); });
afterAll(async () => { process.env = ENV; await dbHandler.closeDatabase(); });

const reply = (who, text = 'Yes, which year?', clientKey = 'key-000001', id = FAN) => who.post(`${BASE}/${id}/reply`, { text, clientKey });

describe('who may see it', () => {
  it('the GTM team and the admin only', async () => {
    expect((await request(app).get(`${BASE}/${FAN}`)).status).toBe(401);
    expect((await (await login('customer')).get(`${BASE}/${FAN}`)).status).toBe(403);
    expect((await (await login('staff', { team: 'accounts' })).get(`${BASE}/${FAN}`)).status).toBe(403);
    const ok = await (await exec()).get(`${BASE}/${FAN}`);
    expect(ok.status).toBe(200);
    expect(ok.headers['cache-control']).toContain('no-store');
    expect(ok.body.chat).toMatchObject({ id: FAN, name: 'Ravi', username: 'ravi.cars', profileUrl: 'https://www.instagram.com/ravi.cars/', needsHuman: true, canMove: false, reply: { allowed: true, windowOpen: true } });
    expect(ok.body.chat.messages[0]).toMatchObject({ dir: 'in', text: 'Bodykit for F10?' });
  });

  it('an unknown or malformed id is a plain 404', async () => {
    const a = await login('admin');
    for (const id of ['123456', 'abc', '%7B%22$gt%22%3A%22%22%7D', '+919876543210']) {
      expect((await a.get(`${BASE}/${id}`)).status).toBe(404);
      expect((await reply(a, 'hi', 'key-000001', id)).status).toBe(404);
    }
    expect(sent).toHaveLength(0);
  });
});

describe('replying', () => {
  it('is really sent, once per key, even while the AI is only practising; the chat becomes theirs', async () => {
    const a = await exec();
    const [one, two] = await Promise.all([reply(a), reply(a)]);
    expect([one.body.outcome, two.body.outcome].sort()).toEqual(['duplicate', 'sent']);
    expect((await reply(a)).body.outcome).toBe('duplicate');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ recipient: { id: FAN }, message: { text: 'Yes, which year?' } });
    const c = await chat();
    expect(c).toMatchObject({ needsHuman: false, ownerName: a.user.name });
    expect(c.messages.at(-1)).toMatchObject({ by: 'staff', state: 'sent', staffName: a.user.name });
    // Instagram's echo of it is not a second message.
    await acceptEcho({ kind: 'echo', customerId: FAN, messageId: 'out1', text: 'Yes, which year?', at: new Date() });
    expect((await chat()).messages).toHaveLength(2);
  });

  it('only the owner, the GTM head or the admin once somebody has the chat', async () => {
    const a = await exec();
    const b = await exec();
    await reply(a);
    expect((await reply(b, 'me too', 'key-000002')).status).toBe(403);
    expect((await b.post(`${BASE}/${FAN}/pause`)).status).toBe(403);
    expect((await reply(await head(), 'head here', 'key-000003')).status).toBe(200);
  });

  it('refuses in plain words: 24 hours over, switched off, not connected, empty, too long', async () => {
    const a = await login('admin');
    expect((await reply(a, '  ')).status).toBe(400);
    expect((await reply(a, 'x'.repeat(2001))).status).toBe(400);
    expect((await reply(a, 'hi', 'short')).status).toBe(400);
    delete process.env.INSTAGRAM_ACCESS_TOKEN;
    expect((await reply(a)).body.message).toMatch(/not connected/);
    process.env.INSTAGRAM_ACCESS_TOKEN = 'x';
    process.env.INSTAGRAM_AI_MODE = 'off';
    expect((await reply(a)).status).toBe(503);
    process.env.INSTAGRAM_AI_MODE = 'shadow';
    await says('old', { fan: '9000002', at: new Date(Date.now() - 25 * HOUR) });
    const late = await reply(a, 'hi', 'key-000009', '9000002');
    expect(late.status).toBe(422);
    expect(late.body.message).toMatch(/24 hours.*Instagram app/);
    expect(sent).toHaveLength(0);
  });

  it('a refused send shows why; a time-out says it may have gone, and its echo settles it', async () => {
    const a = await login('admin');
    answer = () => ({ status: 400, json: { error: { code: 10, error_subcode: 2534022, message: 'outside of allowed window' } } });
    const refused = await reply(a);
    expect(refused.status).toBe(502);
    expect(refused.body).toMatchObject({ checking: false, message: expect.stringMatching(/24 hours/) });
    expect((await chat())).toMatchObject({ needsHuman: true });
    answer = () => Object.assign(new Error('t'), { name: 'TimeoutError' });
    const slow = await reply(a, 'Second try', 'key-000002');
    expect(slow.body).toMatchObject({ checking: true, message: expect.stringMatching(/may have gone out/) });
    await acceptEcho({ kind: 'echo', customerId: FAN, messageId: 'late', text: 'Second try', at: new Date() });
    const c = await chat();
    expect(c.messages.at(-1)).toMatchObject({ state: 'sent', waId: 'late', by: 'staff' });
    expect(c.messages).toHaveLength(3);
  });

  it('a crash on our side is not shown as sent', async () => {
    const a = await login('admin');
    jest.spyOn(repo, 'noteInflight').mockRejectedValue(new Error('db down'));
    await expect(sendDmReply(CHAT, a.user, { text: 'hi', clientKey: 'key-000001' })).rejects.toThrow('db down');
    expect(sent).toHaveLength(0);
    expect((await chat()).messages.at(-1)).toMatchObject({ state: 'failed' });
  });
});

describe('taking over, moving, hiding', () => {
  it('"I\'ll handle this" and back', async () => {
    const a = await exec();
    const paused = await a.post(`${BASE}/${FAN}/pause`);
    expect(paused.body.chat).toMatchObject({ paused: true, handoff: { reason: 'staff' } });
    expect((await a.post(`${BASE}/${FAN}/resume`)).body.chat).toMatchObject({ paused: false });
  });

  it('only the head or the admin moves or hides a chat', async () => {
    const a = await exec();
    const h = await head();
    expect((await a.post(`${BASE}/${FAN}/owner`, { userId: String(a.user._id) })).status).toBe(403);
    expect((await a.post(`${BASE}/${FAN}/hide`)).status).toBe(403);
    expect((await h.post(`${BASE}/${FAN}/owner`, { userId: String(a.user._id) })).body.chat.owner).toMatchObject({ name: a.user.name });
    const customer = await login('customer');
    expect((await h.post(`${BASE}/${FAN}/owner`, { userId: String(customer.user._id) })).status).toBe(400);
    expect((await h.post(`${BASE}/${FAN}/hide`)).body.chat.hidden).toBeTruthy();
    expect((await h.get(`${INBOX}?tab=instagram`)).body.rows).toHaveLength(0);
    await says('hello again');
    expect((await h.get(`${INBOX}?tab=instagram`)).body.rows).toHaveLength(1);
  });
});

describe('from the lead to the chat', () => {
  const dmLead = async () => { await leadSync.upsertFromInstagramDm({ igUserId: FAN, username: 'ravi.cars', name: 'Ravi' }); return Lead.findOne().lean(); };
  const LEADS = '/api/v1/staff/leads';

  it('a lead who messaged us carries the chat id, the last message and the reply time', async () => {
    const lead = await dmLead();
    const a = await exec();
    expect((await a.get(LEADS)).body.leads[0].detail.instagram).toMatchObject({ username: 'ravi.cars', chatId: FAN });
    const { lead: open } = (await a.get(`${LEADS}/${lead._id}`)).body;
    expect(open.instagramChat).toMatchObject({ id: FAN, needsHuman: true, preview: { text: 'Bodykit for F10?', dir: 'in' }, profileUrl: 'https://www.instagram.com/ravi.cars/' });
    const { lastInboundAt } = await chat();
    expect(new Date(open.instagramChat.replyUntil).getTime()).toBe(lastInboundAt.getTime() + 24 * HOUR);
  });

  it('after 24 hours the reply time is over, on the lead and in the inbox', async () => {
    const lead = await dmLead();
    await Instagram.updateOne({ _id: CHAT }, { $set: { lastInboundAt: new Date(Date.now() - 25 * HOUR) } });
    const a = await exec();
    expect((await a.get(`${LEADS}/${lead._id}`)).body.lead.instagramChat.replyUntil).toBeNull();
    expect((await a.get(`${INBOX}?tab=instagram`)).body.rows[0].replyUntil).toBeNull();
  });

  it('no chat is offered to someone who only commented, or while Instagram messages are off', async () => {
    const lead = await dmLead();
    const a = await exec();
    process.env.INSTAGRAM_AI_MODE = 'off';
    expect((await a.get(LEADS)).body.leads[0].detail.instagram.chatId).toBeNull();
    expect((await a.get(`${LEADS}/${lead._id}`)).body.lead.instagramChat).toBeNull();
    process.env.INSTAGRAM_AI_MODE = 'shadow';
    await Lead.updateOne({ _id: lead._id }, { $set: { 'sources.0.type': 'instagram_comment' } });
    expect((await a.get(LEADS)).body.leads[0].detail.instagram.chatId).toBeNull();
  });
});

describe('the sales inbox', () => {
  it('has an Instagram tab with its count, and one row per person on All', async () => {
    const a = await exec();
    await leadSync.upsertFromInstagramDm({ igUserId: FAN, username: 'ravi.cars', name: 'Ravi' });
    expect(await Lead.countDocuments()).toBe(1);
    const tab = (await a.get(`${INBOX}?tab=instagram`)).body.rows;
    expect(tab).toEqual([expect.objectContaining({ key: `ig:${FAN}`, kind: 'instagram', id: FAN, phone: null, status: 'needs_reply', waiting: true, preview: 'Bodykit for F10?' })]);
    const all = (await a.get(INBOX)).body.rows;
    expect(all).toHaveLength(1);
    expect([all[0].kind, ...all[0].also].sort()).toEqual(['instagram', 'website']);
    expect((await a.get(`${INBOX}/counts`)).body.tabs).toMatchObject({ instagram: 1 });
    expect((await a.get(`${INBOX}?tab=instagram&q=@ravi.c`)).body.rows).toHaveLength(1);
    expect((await a.get(`${INBOX}?tab=instagram&q=nobody`)).body.rows).toHaveLength(0);
    expect((await a.get(`${INBOX}?tab=instagram&view=mine`)).body.rows).toHaveLength(0);
  });

  it('switched off: no tab, no rows, nothing else changes', async () => {
    process.env.INSTAGRAM_AI_MODE = 'off';
    const a = await exec();
    expect((await a.get(`${INBOX}/counts`)).body.tabs).not.toHaveProperty('instagram');
    expect((await a.get(INBOX)).body.rows).toHaveLength(0);
  });

  it('pages through every chat once', async () => {
    await Promise.all(Array.from({ length: 34 }, (_, i) => says('hi', { fan: `91000${i + 10}`, at: new Date(Date.now() - (i + 2) * 60_000) })));
    const a = await exec();
    const one = (await a.get(`${INBOX}?tab=instagram`)).body;
    const two = (await a.get(`${INBOX}?tab=instagram&cursor=${one.nextCursor}`)).body;
    expect(new Set([...one.rows, ...two.rows].map((r) => r.key)).size).toBe(35);
    expect(two.nextCursor).toBeNull();
  });
});

it('open panel tabs hear about a change, with only the chat id, and only people who may see chats', async () => {
  const heard = [];
  const off = onChatEvent((e) => { if (e.type === live.INSTAGRAM_EVENT) heard.push(e); });
  await says('one more');
  await says('and more');
  await new Promise((r) => { setTimeout(r, live.DEBOUNCE_MS + 150); });
  off();
  expect(heard).toEqual([{ type: 'instagram_chat', id: FAN }]);
  expect(live.whatsappEventFor(heard[0], true)).toEqual(heard[0]);
  expect(live.whatsappEventFor(heard[0], false)).toBeNull();
});
