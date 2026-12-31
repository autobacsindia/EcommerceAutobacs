/**
 * Who owns a customer's WhatsApp chat, through the REAL app:
 *   - first message → the lead's owner, else round-robin over GTM members (not heads)
 *   - only the owner, the GTM head and the admin may reply; an unowned chat is claimed by replying
 *   - the GTM head / admin can move a chat; "Mine" lists only yours
 *   - one owner on both sides: Waplify's assignment webhooks set the panel owner, a new
 *     chat follows Waplify's own assignee, a move is made in Waplify first, and the repair
 *     script lists / fixes chats that differ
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
const { syncOwnerToWaplify, chatOwner, _resetAgentCache } = await import('../services/rexa/chatOwnerService.js');
const { repairOwners } = await import('../scripts/repair-whatsapp-chat-owners.js');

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
  put: (path, body = {}) => request(app).put(`${CHATS}${path}`).set('Authorization', `Bearer ${p.token}`).send(body),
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
let waplify; // what the fake Waplify answers
beforeEach(() => {
  process.env.WAPLIFY_WEBHOOK_SECRET = SECRET;
  process.env.WHATSAPP_MODE = 'shadow';
  delete process.env.AI_REPLY_MODE;
  delete process.env.WAPLIFY_ASSIGN_SYNC;
  delete process.env.WHATSAPP_PROVIDER;
  delete process.env.WAPLIFY_API_KEY;
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  _resetAgentCache();
  fetchCalls = [];
  waplify = {
    agents: [{ user_id: 'wa-7', full_name: 'Anu', email: 'OWNER2@autobacs.test', role: 'agent', status: 'active' }],
    assignment: {}, // phone digits → { assigned_to, assigned_to_name }
    assignStatus: 200,
  };
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
    const u = String(url);
    fetchCalls.push({ url: u, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    let status = 200;
    let json = { status: 'success' };
    if (u.includes('/api/v1/agents/')) json = { status: 'success', agents: waplify.agents, total: waplify.agents.length };
    else if (u.includes('/assignment')) {
      const digits = u.split('/conversations/')[1].split('/')[0];
      json = { status: 'success', data: { has_conversation: true, assigned_to: null, ...(waplify.assignment[digits] || {}) } };
    } else if (u.endsWith('/assign')) status = waplify.assignStatus;
    return { ok: status < 400, status, json: async () => json };
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
const waplifyOn = (mode = 'live') => {
  process.env.WHATSAPP_MODE = mode;
  process.env.WHATSAPP_PROVIDER = 'waplify';
  process.env.WAPLIFY_API_KEY = 'wk-test-not-real';
};
const assignEvent = (phone, agentId, name, timestamp = new Date().toISOString(), event = 'conversation.assigned') => {
  const raw = JSON.stringify({
    event,
    timestamp,
    conversation: {
      contact_phone: phone.replace('+', ''), assigned_to: agentId, assigned_to_name: name,
      actor: { user_id: 'system', name: 'System (round-robin)', source: 'auto_inbound' },
    },
  });
  return request(app).post(HOOK).set('Content-Type', 'application/json').set('X-Webhook-Signature', sign(raw)).send(raw);
};
// Make `user` the Waplify agent `id` (matched by e-mail, as in production).
const asAgent = (user, id = 'wa-7') => {
  waplify.agents = waplify.agents.filter((x) => x.user_id !== id);
  waplify.agents.push({ user_id: id, full_name: `Agent ${id}`, email: user.email.toUpperCase(), role: 'agent', status: 'active' });
};
const calls = (part) => fetchCalls.filter((c) => (part === '/assign' ? c.url.endsWith('/assign') : c.url.includes(part)));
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

describe('one owner on both sides', () => {
  const owner2 = { _id: 'u2', name: 'Anu', email: 'owner2@autobacs.test' };

  it('the mirror writes to Waplify only when live (WAPLIFY_ASSIGN_SYNC=off switches it off)', async () => {
    expect((await syncOwnerToWaplify('+919811111111', owner2)).result).toBe('off'); // no provider
    waplifyOn('shadow');
    expect((await syncOwnerToWaplify('+919811111111', owner2)).result).toBe('off');
    waplifyOn('live');
    process.env.WAPLIFY_ASSIGN_SYNC = 'off';
    expect((await syncOwnerToWaplify('+919811111111', owner2)).result).toBe('off');
    expect(fetchCalls).toHaveLength(0);
  });

  it('assigns in Waplify to the agent with the same e-mail, else the same unique name', async () => {
    waplifyOn();
    expect(await syncOwnerToWaplify('+919811111111', owner2)).toEqual({ result: 'synced', agentId: 'wa-7' });
    expect(calls('/assign')[0]).toMatchObject({ url: 'https://server.waplify.io/api/v1/conversations/919811111111/assign', body: { user_id: 'wa-7' } });
    expect((await syncOwnerToWaplify('+919811111111', { ...owner2, email: 'other@x.test' })).agentId).toBe('wa-7'); // by name
    expect((await syncOwnerToWaplify('+919811111111', { name: 'Nobody', email: 'nobody@x.test' })).result).toBe('no_agent');
    expect(calls('/assign')).toHaveLength(2);
  });

  it('an assignment made in Waplify becomes the panel owner, and reply rights follow it', async () => {
    waplifyOn('shadow');
    const a = await person('staff', { team: 'sales' }); // owner1
    const b = await person('staff', { team: 'sales' });
    asAgent(b.user);
    const phone = '+919811111120';
    await conversations.recordInbound(phone, { waId: 'wamid.w1', text: 'hi' });
    await conversations.setOwnerIfNone(phone, a.user, new Date(Date.now() - 60_000)); // the old panel round-robin

    expect((await assignEvent(phone, 'wa-7', 'Anu')).status).toBe(200);
    expect(await chatOwner(phone)).toEqual({ userId: String(b.user._id), name: b.user.name });
    expect((await reply(a, phone)).status).toBe(403);
    expect((await reply(b, phone)).status).toBe(200);
    expect(calls('/assign')).toHaveLength(0); // applying never calls Waplify back (no echo loop)
  });

  it('an older or retried Waplify event never undoes a newer assignment', async () => {
    waplifyOn('shadow');
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    asAgent(b.user);
    asAgent(a.user, 'wa-1');
    const phone = '+919811111121';
    await conversations.recordInbound(phone, { waId: 'wamid.w2', text: 'hi' });
    const t1 = new Date(Date.now() - 120_000).toISOString();
    const t2 = new Date(Date.now() - 60_000).toISOString();
    await assignEvent(phone, 'wa-7', 'Anu', t2);
    await assignEvent(phone, 'wa-1', a.user.name, t1); // late delivery of an older event
    expect((await chatOwner(phone)).userId).toBe(String(b.user._id));
    await assignEvent(phone, 'wa-7', 'Anu', t2); // retry of the same event
    expect((await chatOwner(phone)).userId).toBe(String(b.user._id));
  });

  it('a chat closed in Waplify is stamped closed; a late retry never moves it back', async () => {
    waplifyOn();
    const phone = '+919811111177';
    await WhatsAppConversation.create({ _id: phone, contactName: 'Closed', expiresAt: new Date(Date.now() + 1e9) });
    const t1 = '2026-12-31T05:07:00.000Z';
    const t2 = '2026-12-31T06:07:00.000Z';
    for (const t of [t2, t1]) expect((await assignEvent(phone, null, null, t, 'conversation.resolved')).status).toBe(200);
    expect((await WhatsAppConversation.findById(phone).lean()).closedAt.toISOString()).toBe(t2);
    await assignEvent(phone, null, null, new Date().toISOString(), 'conversation.reopened');
    expect((await WhatsAppConversation.findById(phone).lean()).closedAt.toISOString()).toBe(t2);
  });

  it('a Waplify agent with no panel login: shown as Waplify-only, members cannot take it, the head can reply', async () => {
    waplifyOn('shadow');
    waplify.agents.push({ user_id: 'wa-99', full_name: 'Akash Raj', email: 'akash@elsewhere.test', status: 'active' });
    const head = await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const phone = '+919811111122';
    await conversations.recordInbound(phone, { waId: 'wamid.w3', text: 'hi' });
    await assignEvent(phone, 'wa-99', 'Akash Raj');

    expect(await chatOwner(phone)).toBeNull();
    const seen = await api(a).get(`/${encodeURIComponent(phone)}`);
    expect(seen.body.chat.owner).toEqual({ id: '', name: 'Akash Raj (Waplify only)' });
    expect(seen.body.chat.reply.allowed).toBe(false);
    const refused = await reply(a, phone);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toMatch(/Akash Raj/);
    expect((await reply(head, phone)).status).toBe(200);
    expect(await chatOwner(phone)).toBeNull(); // the head's reply did not take it
  });

  it('unassigned in Waplify → no owner; an event for an unknown number creates nothing', async () => {
    waplifyOn('shadow');
    const b = await person('staff', { team: 'sales' });
    const phone = '+919811111123';
    await conversations.recordInbound(phone, { waId: 'wamid.w4', text: 'hi' });
    await conversations.setOwnerIfNone(phone, b.user, new Date(Date.now() - 60_000));
    expect((await assignEvent(phone, null, null, new Date().toISOString(), 'conversation.unassigned')).status).toBe(200);
    expect(await chatOwner(phone)).toBeNull();
    expect((await assignEvent('+919811111199', 'wa-7', 'Anu')).status).toBe(200);
    expect(await WhatsAppConversation.findById('+919811111199').lean()).toBeNull();
  });

  it('rejects an unsigned assignment event', async () => {
    const raw = JSON.stringify({ event: 'conversation.assigned', conversation: { contact_phone: '919811111124', assigned_to: 'wa-7' } });
    const res = await request(app).post(HOOK).set('Content-Type', 'application/json').set('X-Webhook-Signature', 'sha256=bad').send(raw);
    expect(res.status).toBe(401);
  });

  it('a new chat Waplify already assigned goes to that person — no second round-robin', async () => {
    waplifyOn('live');
    await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    asAgent(b.user);
    const phone = '+919811111125';
    waplify.assignment['919811111125'] = { assigned_to: 'wa-7', assigned_to_name: 'Anu' };
    expect((await write(phone)).status).toBe(200);
    expect((await chatOwner(phone)).userId).toBe(String(b.user._id));
    expect(calls('/assign')).toHaveLength(0);
  });

  it('a new chat Waplify has not assigned: the panel picks and assigns it in Waplify too', async () => {
    waplifyOn('live');
    const b = await person('staff', { team: 'sales' }); // the only member → round-robin picks b
    asAgent(b.user);
    const phone = '+919811111126';
    expect((await write(phone)).status).toBe(200);
    expect((await chatOwner(phone)).userId).toBe(String(b.user._id));
    expect(calls('/assign')).toHaveLength(1);
    expect(calls('/assign')[0].body).toMatchObject({ user_id: 'wa-7' });
    expect((await WhatsAppConversation.findById(phone).lean()).waplifyOwnerId).toBe('wa-7');
  });

  it('a move is made in Waplify first; if Waplify cannot take it, nothing changes', async () => {
    waplifyOn('live');
    const head = await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    const c = await person('staff', { team: 'sales' }); // no Waplify agent
    asAgent(b.user);
    const phone = '+919811111127';
    await conversations.recordInbound(phone, { waId: 'wamid.w5', text: 'hi' });
    await conversations.setOwnerIfNone(phone, a.user);
    const path = `/${encodeURIComponent(phone)}/owner`;

    const noAgent = await api(head).post(path, { userId: String(c.user._id) });
    expect(noAgent.status).toBe(409);
    expect(noAgent.body.message).toMatch(/not linked to a Waplify agent/);
    waplify.assignStatus = 500;
    expect((await api(head).post(path, { userId: String(b.user._id) })).status).toBe(502);
    expect((await chatOwner(phone)).userId).toBe(String(a.user._id));

    waplify.assignStatus = 200;
    expect((await api(head).post(path, { userId: String(b.user._id) })).status).toBe(200);
    expect((await chatOwner(phone)).userId).toBe(String(b.user._id));
    expect(calls('/assign').at(-1).body).toMatchObject({ user_id: 'wa-7' });
  });

  it('the repair script lists chats that differ, changes nothing without --apply, and fixes them with it', async () => {
    waplifyOn('live');
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    asAgent(b.user);
    const differ = '+919811111128';
    const same = '+919811111129';
    const onlyPanel = '+919811111130';
    for (const p of [differ, same, onlyPanel]) await conversations.recordInbound(p, { waId: `wamid.${p}`, text: 'hi' });
    await conversations.setOwnerIfNone(differ, a.user);
    await conversations.setOwnerIfNone(same, b.user, new Date(), 'wa-7');
    await conversations.setOwnerIfNone(onlyPanel, b.user);
    waplify.assignment['919811111128'] = { assigned_to: 'wa-7', assigned_to_name: 'Anu' };
    waplify.assignment['919811111129'] = { assigned_to: 'wa-7', assigned_to_name: 'Anu' };
    const quiet = { delayMs: 0, log: () => {} };

    const dry = await repairOwners(quiet);
    expect(dry.rows.map((r) => r.phone).sort()).toEqual([differ, onlyPanel]);
    expect((await chatOwner(differ)).userId).toBe(String(a.user._id)); // dry run changed nothing
    expect(calls('/assign')).toHaveLength(0);

    await repairOwners({ ...quiet, apply: true });
    expect((await chatOwner(differ)).userId).toBe(String(b.user._id)); // panel follows Waplify
    expect(calls('/assign')).toHaveLength(1); // the panel-only owner is assigned in Waplify
    waplify.assignment['919811111130'] = { assigned_to: 'wa-7', assigned_to_name: 'Anu' };
    expect((await repairOwners(quiet)).rows).toEqual([]);
  });
  it('--keep-panel-owner uses the team-screen link, so a company login whose name differs from Waplify is still assigned', async () => {
    waplifyOn('live');
    const c = await person('staff', { team: 'sales' });
    await User.updateOne({ _id: c.user._id }, { $set: { 'staff.waplifyAgentId': 'wa-7' } }); // linked; name is not "Anu"
    const shared = '+919811111132';
    await conversations.recordInbound(shared, { waId: 'wamid.shared2', text: 'hi' });
    await conversations.setOwnerIfNone(shared, c.user);
    waplify.assignment['919811111132'] = { assigned_to: 'wa-shared', assigned_to_name: 'Company' };
    const out = await repairOwners({ delayMs: 0, log: () => {}, keepPanelOwner: true, apply: true });
    expect(out.rows[0].action).toMatch(/\[synced\]$/);
    expect(calls('/assign').at(-1).body).toMatchObject({ user_id: 'wa-7' });
  });

  it('--keep-panel-owner: a chat on a Waplify agent with no panel login keeps its salesperson and is assigned to them in Waplify', async () => {
    waplifyOn('live');
    const b = await person('staff', { team: 'sales' });
    asAgent(b.user);
    const shared = '+919811111131';
    await conversations.recordInbound(shared, { waId: 'wamid.shared', text: 'hi' });
    await conversations.setOwnerIfNone(shared, b.user);
    waplify.assignment['919811111131'] = { assigned_to: 'wa-shared', assigned_to_name: 'Company' };
    const quiet = { delayMs: 0, log: () => {} };

    const dry = await repairOwners({ ...quiet, keepPanelOwner: true });
    expect(dry.rows).toHaveLength(1);
    expect(dry.rows[0].action).toMatch(/^Waplify → /);
    expect(calls('/assign')).toHaveLength(0);

    await repairOwners({ ...quiet, keepPanelOwner: true, apply: true });
    expect((await chatOwner(shared)).userId).toBe(String(b.user._id)); // salesperson kept
    expect(calls('/assign').at(-1).body).toMatchObject({ user_id: 'wa-7' });
  });
});

describe('linking salespeople to Waplify agents (team screen)', () => {
  const link = (who, userId, agentId) => api(who).put(`/waplify-agents/${userId}`, { agentId });

  it('only the GTM head or the admin can see or set links; only GTM members can be linked', async () => {
    waplifyOn('shadow');
    const head = await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const outsider = await person('staff', { team: 'accounts' });
    expect((await api(a).get('/waplify-agents')).status).toBe(403);
    expect((await link(a, a.user._id, 'wa-7')).status).toBe(403);
    expect((await link(head, outsider.user._id, 'wa-7')).status).toBe(400);
    expect((await link(head, a.user._id, 'wa-unknown')).status).toBe(400);
    const ok = await link(head, a.user._id, 'wa-7');
    expect(ok.status).toBe(200);
    expect(ok.body.people.find((p) => p.userId === String(a.user._id))).toMatchObject({ agentId: 'wa-7', how: 'linked' });
    expect((await User.findById(a.user._id).lean()).staff.waplifyAgentId).toBe('wa-7');
  });

  it('one agent, one person: a second link to the same agent is refused (409); unlinking frees it', async () => {
    waplifyOn('shadow');
    const admin = await person('admin');
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    expect((await link(admin, a.user._id, 'wa-7')).status).toBe(200);
    const dup = await link(admin, b.user._id, 'wa-7');
    expect(dup.status).toBe(409);
    expect(dup.body.message).toMatch(new RegExp(a.user.name));
    expect((await link(admin, a.user._id, null)).status).toBe(200);
    expect((await link(admin, b.user._id, 'wa-7')).status).toBe(200);
  });

  it('a company login whose name differs from Waplify still matches through the link', async () => {
    waplifyOn('shadow');
    const head = await person('staff', { team: 'sales', isHead: true });
    const c = await person('staff', { team: 'sales' });
    // company login: internal .invalid e-mail, and Waplify knows them as "Akash" only
    await User.updateOne({ _id: c.user._id }, { $set: { email: 'akash.login@staff.autobacs.invalid', name: 'Akash Raj', companyAccount: true } });
    waplify.agents = [{ user_id: 'wa-ak', full_name: 'Akash', email: 'akash@gmail.test', role: 'agent', status: 'active' }];
    const phone = '+919811111140';
    await conversations.recordInbound(phone, { waId: 'wamid.l1', text: 'hi' });

    await assignEvent(phone, 'wa-ak', 'Akash', new Date(Date.now() - 60_000).toISOString());
    expect(await chatOwner(phone)).toBeNull(); // not linked yet → "Waplify only"
    expect((await link(head, c.user._id, 'wa-ak')).status).toBe(200);
    await assignEvent(phone, 'wa-ak', 'Akash');
    expect((await chatOwner(phone)).userId).toBe(String(c.user._id));
  });

  it('an explicit link beats a matching name or e-mail, both ways', async () => {
    waplifyOn('live');
    const head = await person('staff', { team: 'sales', isHead: true });
    const a = await person('staff', { team: 'sales' });
    const b = await person('staff', { team: 'sales' });
    // wa-7 has a's e-mail and name, but b is explicitly linked to it; a is linked to wa-8
    waplify.agents = [
      { user_id: 'wa-7', full_name: a.user.name, email: a.user.email, role: 'agent', status: 'active' },
      { user_id: 'wa-8', full_name: 'Someone else', email: 'else@x.test', role: 'agent', status: 'active' },
    ];
    expect((await link(head, b.user._id, 'wa-7')).status).toBe(200);
    expect((await link(head, a.user._id, 'wa-8')).status).toBe(200);
    expect((await syncOwnerToWaplify('+919811111141', { ...a.user, staff: { waplifyAgentId: 'wa-8' } })).agentId).toBe('wa-8');

    const phone = '+919811111142';
    await conversations.recordInbound(phone, { waId: 'wamid.l2', text: 'hi' });
    await assignEvent(phone, 'wa-7', a.user.name);
    expect((await chatOwner(phone)).userId).toBe(String(b.user._id));
  });

  it('a company login is never matched by its internal e-mail', async () => {
    waplifyOn('live');
    const c = await person('staff', { team: 'sales' });
    await User.updateOne({ _id: c.user._id }, { $set: { email: 'nevin.gtm@staff.autobacs.invalid', name: 'Nevin GTM' } });
    waplify.agents = [{ user_id: 'wa-n', full_name: 'N', email: 'nevin.gtm@staff.autobacs.invalid', role: 'agent', status: 'active' }];
    expect((await syncOwnerToWaplify('+919811111143', { _id: c.user._id, name: 'Nevin GTM', email: 'nevin.gtm@staff.autobacs.invalid' })).result).toBe('no_agent');
  });
});
