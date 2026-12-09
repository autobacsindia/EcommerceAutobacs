/**
 * Who owns a customer's WhatsApp chat, through the REAL app:
 *   - first message → the lead's owner, else round-robin over GTM members (not heads)
 *   - only the owner, the GTM head and the admin may reply; an unowned chat is claimed by replying
 *   - the GTM head / admin can move a chat; "Mine" lists only yours
 *   - Waplify mirror (WAPLIFY_ASSIGN_SYNC=on): assigned to the agent with the same e-mail
 */
import crypto from 'crypto';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { syncOwnerToWaplify, _resetAgentCache } = await import('../services/rexa/chatOwnerService.js');

jest.setTimeout(120000);

const HOOK = '/api/v1/webhooks/waplify';
const CHATS = '/api/v1/staff/whatsapp-chats';
const SECRET = 'test-waplify-secret';
const PASSWORD = 'SecurePass123!';
const ENV = { ...process.env };

let n = 0;
async function person(role, staff) {
  n += 1;
  const email = `owner${n}@autobacs.test`;
  const user = await User.create({
    name: `${staff?.isHead ? 'Head' : role} ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return { user, token: cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken };
}
const api = (p) => ({
  get: (path = '') => request(app).get(`${CHATS}${path}`).set('Authorization', `Bearer ${p.token}`),
  post: (path, body = {}) => request(app).post(`${CHATS}${path}`).set('Authorization', `Bearer ${p.token}`).send(body),
});
const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
let msgN = 0;
const write = (phone) => {
  msgN += 1;
  const raw = JSON.stringify({ event: 'message.received', message: { message_id: `wamid.o${msgN}`, contact_phone: phone.replace('+', ''), contact_name: 'C', content: 'hi', message_type: 'text' } });
  return request(app).post(HOOK).set('Content-Type', 'application/json').set('X-Webhook-Signature', sign(raw)).send(raw);
};
const ownerOf = async (phone) => String((await WhatsAppConversation.findById(phone).lean()).owner);
const reply = (p, phone, text = 'Hello') => api(p).post(`/${encodeURIComponent(phone)}/reply`, { text, clientKey: crypto.randomBytes(8).toString('hex') });

let fetchCalls;
beforeEach(() => {
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  process.env.WHATSAPP_MODE = 'shadow';
  delete process.env.AI_REPLY_MODE;
  delete process.env.WAPLIFY_ASSIGN_SYNC;
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  _resetAgentCache();
  fetchCalls = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
    const json = String(url).endsWith('/api/v1/agents/')
      ? [{ user_id: 'wa-7', full_name: 'Anu', email: 'OWNER2@autobacs.test', role: 'agent', status: 'active' }]
      : { status: 'success' };
    return { ok: true, status: 200, json: async () => json };
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => { process.env = ENV; });

describe('assignment', () => {
  it('round-robin over GTM members, never the head while members exist; once set it stays', async () => {
    await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    await person('staff', { team: 'accounts' });
    const order = [a.user, b.user].map((u) => String(u._id)).sort();

    const phones = ['+919811111101', '+919811111102', '+919811111103'];
    for (const p of phones) expect((await write(p)).status).toBe(200);
    expect(await Promise.all(phones.map(ownerOf))).toEqual([order[0], order[1], order[0]]);

    await write(phones[0]); // a second message keeps the owner
    expect(await ownerOf(phones[0])).toBe(order[0]);
    expect(fetchCalls).toHaveLength(0); // no Waplify call unless the mirror is on
  });

  it('a lead that already has an owner gives the chat to them', async () => {
    await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    const rep = await SalesRep.create({ name: 'B', user: b.user._id });
    await Lead.create({ identityKey: 'phone:9811111104', name: 'C', phone: '9811111104', status: 'contacted', assignedRep: rep._id });
    await write('+919811111104');
    expect(await ownerOf('+919811111104')).toBe(String(b.user._id));
  });

  it('two first messages at once still give the chat one owner', async () => {
    await person('staff', { team: 'sales' });
    await person('staff', { team: 'sales' });
    await Promise.all([write('+919811111105'), write('+919811111105')]);
    const c = await WhatsAppConversation.findById('+919811111105').lean();
    expect(c.owner).toBeTruthy();
    expect(c.messages).toHaveLength(2);
  });
});

describe('who may reply', () => {
  it('the owner, the GTM head and the admin — not another member', async () => {
    const head = await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    const admin = await person('admin');
    const phone = '+919811111106';
    await conversations.recordInbound(phone, { waId: 'wamid.x', text: 'hi' });
    await conversations.setOwnerIfNone(phone, a.user);

    const refused = await reply(b, phone);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toMatch(/GTM head/);
    expect((await reply(a, phone)).status).toBe(200);
    expect((await reply(head, phone)).status).toBe(200);
    expect((await reply(admin, phone)).status).toBe(200);
    expect((await api(b).get(`/${encodeURIComponent(phone)}`)).body.chat.reply.allowed).toBe(false);
  });

  it('replying on a chat nobody owns makes it yours', async () => {
    const a = await person('staff', { team: 'sales' });
    const phone = '+919811111107';
    await conversations.recordInbound(phone, { waId: 'wamid.y', text: 'hi' });
    expect((await reply(a, phone)).status).toBe(200);
    expect(await ownerOf(phone)).toBe(String(a.user._id));
  });
});

describe('moving a chat, and "Mine"', () => {
  it('the GTM head moves a chat; a member cannot; only GTM people can receive it', async () => {
    const head = await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    const outsider = await person('staff', { team: 'accounts' });
    const phone = '+919811111108';
    await conversations.recordInbound(phone, { waId: 'wamid.z', text: 'hi' });
    await conversations.setOwnerIfNone(phone, a.user);
    const path = `/${encodeURIComponent(phone)}/owner`;

    expect((await api(a).post(path, { userId: String(b.user._id) })).status).toBe(403);
    expect((await api(head).post(path, { userId: String(outsider.user._id) })).status).toBe(400);
    const moved = await api(head).post(path, { userId: String(b.user._id) });
    expect(moved.status).toBe(200);
    expect(moved.body.chat.owner).toEqual({ id: String(b.user._id), name: b.user.name });
    const people = await api(head).get('/people');
    expect(people.body.people.map((p) => p.userId)).toEqual(expect.arrayContaining([String(a.user._id), String(b.user._id)]));
    expect(people.body.people.map((p) => p.userId)).not.toContain(String(outsider.user._id));
    expect((await api(a).get('/people')).status).toBe(403);
  });

  it('"Mine" lists only my chats', async () => {
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    for (const [phone, who] of [['+919811111109', a], ['+919811111110', b]]) {
      await conversations.recordInbound(phone, { waId: `wamid.${phone}`, text: 'hi' });
      await conversations.setOwnerIfNone(phone, who.user);
    }
    const mine = await api(a).get('?filter=mine');
    expect(mine.body.chats.map((c) => c.phone)).toEqual(['+919811111109']);
    expect(mine.body.chats[0].owner.id).toBe(String(a.user._id));
  });
});

describe('Waplify mirror', () => {
  const owner2 = { _id: 'u2', name: 'Anu', email: 'owner2@autobacs.test' };
  it('off unless WAPLIFY_ASSIGN_SYNC=on and WhatsApp is live', async () => {
    expect(await syncOwnerToWaplify('+919811111111', owner2)).toBe('off');
    process.env.WAPLIFY_ASSIGN_SYNC = 'on';
    expect(await syncOwnerToWaplify('+919811111111', owner2)).toBe('off'); // shadow
    expect(fetchCalls).toHaveLength(0);
  });

  it('assigns the Waplify conversation to the agent with the same e-mail', async () => {
    process.env.WAPLIFY_ASSIGN_SYNC = 'on';
    process.env.WHATSAPP_MODE = 'live';
    process.env.WHATSAPP_PROVIDER = 'waplify';
    process.env.WAPLIFY_API_KEY = 'wk-test-not-real';
    expect(await syncOwnerToWaplify('+919811111111', owner2)).toBe('synced');
    expect(fetchCalls.map((c) => c.url)).toEqual([
      'https://server.waplify.io/api/v1/agents/',
      'https://server.waplify.io/api/v1/conversations/919811111111/assign',
    ]);
    expect(fetchCalls[1].body).toMatchObject({ user_id: 'wa-7' });
    // no agent with that e-mail → nothing assigned, no error
    expect(await syncOwnerToWaplify('+919811111111', { ...owner2, email: 'nobody@x.test' })).toBe('no_agent');
    expect(fetchCalls).toHaveLength(2);
  });
});
