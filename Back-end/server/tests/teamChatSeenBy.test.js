/**
 * "Seen by" (GET /chat/messages/:id/seen) and the per-person send limit.
 *
 * Weighted toward leaks: "Seen by" must never answer for a conversation the
 * asker cannot read (404, same as reading it), must list only people who can
 * read the conversation, and never the author.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import { chatSendRateLimit } from '../middleware/rate-limit/index.js';
import { onChatEvent } from '../services/chatEvents.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';

const csrfFrom = (res) => {
  const xsrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return xsrf ? xsrf.split(';')[0].split('=')[1] : '';
};

async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}

const createUser = async ({ name, email, role = 'staff', team }) => User.create({
  name, email, role, phone: '9876543210', passwordHash: await bcrypt.hash(PASSWORD, 4),
  ...(team ? { staff: { team, isHead: false, active: true } } : {}),
});
const names = (list) => list.map((p) => p.name);

describe('the per-person send limit', () => {
  it('keys on the signed-in person, falling back to the real client IP (never req.ip)', () => {
    expect(chatSendRateLimit.keyGenerator({ user: { id: 'u1' }, headers: {} })).toBe('rate_limit:chat-send:u1');
    const anon = chatSendRateLimit.keyGenerator({ headers: { 'cf-connecting-ip': '203.0.113.9' }, ip: '10.0.0.1' });
    expect(anon).toBe('rate_limit:chat-send:203.0.113.9');
  });
});

describe('Seen by', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let sam, ravi, anu, users, sales;
  beforeEach(async () => {
    await createUser({ name: 'Owner', email: 'owner@example.com', role: 'admin' });
    users = {
      sam: await createUser({ name: 'Sam', email: 'sam@example.com', team: 'sales' }),
      ravi: await createUser({ name: 'Ravi', email: 'ravi@example.com', team: 'sales' }),
      anu: await createUser({ name: 'Anu', email: 'anu@example.com', team: 'accounts' }),
    };
    sam = await signIn('sam@example.com');
    ravi = await signIn('ravi@example.com');
    anu = await signIn('anu@example.com');
    sales = (await sam.get('/chat/channels')).body.channels.find((c) => c.key === 'team:sales').id;
  });

  const send = async (who, channel, text, clientId) => {
    const res = await who.post(`/chat/channels/${channel}/messages`, { text, clientId });
    expect(res.status).toBe(201);
    return res.body.message;
  };
  const seen = (who, id) => who.get(`/chat/messages/${id}/seen`);

  it('lists who has read up to the message and who has not, never the author', async () => {
    const m = await send(sam, sales, 'stock check please', 'seen-msg-1');
    let res = await seen(sam, m.id);
    expect(res.status).toBe(200);
    expect(names(res.body.seen)).toEqual([]);
    expect(names(res.body.notSeen)).toContain('Ravi');
    expect(names(res.body.notSeen)).not.toContain('Sam');
    expect(names(res.body.notSeen)).not.toContain('Anu'); // not in the sales space

    await ravi.post(`/chat/channels/${sales}/read`, { seq: m.seq });
    res = await seen(sam, m.id);
    expect(names(res.body.seen)).toEqual(['Ravi']);
    expect(names(res.body.notSeen)).not.toContain('Ravi');
  });

  it('reading an older message is not seeing a newer one', async () => {
    const first = await send(sam, sales, 'one', 'seen-msg-2');
    const second = await send(sam, sales, 'two', 'seen-msg-3');
    await ravi.post(`/chat/channels/${sales}/read`, { seq: first.seq });
    expect(names((await seen(sam, first.id)).body.seen)).toEqual(['Ravi']);
    expect(names((await seen(sam, second.id)).body.seen)).toEqual([]);
  });

  it('works in a direct message, and tells the other person live', async () => {
    const dm = (await sam.post('/chat/dm', { userId: String(users.ravi._id) })).body.channel.id;
    const m = await send(sam, dm, 'hi', 'seen-msg-4');
    const events = [];
    const stop = onChatEvent((e) => events.push(e));
    try {
      await ravi.post(`/chat/channels/${dm}/read`, { seq: m.seq });
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      stop();
    }
    expect(events).toContainEqual(expect.objectContaining({ type: 'seen', channelId: dm, userId: String(users.ravi._id), seq: m.seq }));
    expect(names((await seen(sam, m.id)).body.seen)).toEqual(['Ravi']);
  });

  it('a group conversation lists exactly its members (not the rest of the staff)', async () => {
    const group = (await sam.post('/chat/dm', { userIds: [String(users.ravi._id), String(users.anu._id)] })).body.channel.id;
    const m = await send(sam, group, 'group hello', 'seen-msg-10');
    await anu.post(`/chat/channels/${group}/read`, { seq: m.seq });
    const res = await seen(sam, m.id);
    expect(names(res.body.seen)).toEqual(['Anu']);
    expect(names(res.body.notSeen)).toEqual(['Ravi']); // not Owner, who is not in the group
  });

  it('a space read does not broadcast (it would wake every open tab)', async () => {
    const m = await send(sam, sales, 'x', 'seen-msg-5');
    const events = [];
    const stop = onChatEvent((e) => events.push(e));
    try {
      await ravi.post(`/chat/channels/${sales}/read`, { seq: m.seq });
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      stop();
    }
    expect(events.filter((e) => e.type === 'seen')).toEqual([]);
  });

  it('404 for someone who cannot read the conversation (never confirms it exists)', async () => {
    const m = await send(sam, sales, 'private to sales', 'seen-msg-6');
    expect((await seen(anu, m.id)).status).toBe(404);
    expect((await seen(anu, '64b7f0f0f0f0f0f0f0f0f0f0')).status).toBe(404);
  });

  it('not offered for thread replies', async () => {
    const root = await send(sam, sales, 'root', 'seen-msg-7');
    const reply = await sam.post(`/chat/channels/${sales}/messages`, { text: 'reply', clientId: 'seen-msg-8', threadRoot: root.id });
    expect((await seen(sam, reply.body.message.id)).status).toBe(400);
  });

  it('signed out: refused, never 200', async () => {
    const m = await send(sam, sales, 'x', 'seen-msg-9');
    expect([401, 403]).toContain((await request(app).get(`${BASE}/chat/messages/${m.id}/seen`)).status);
  });
});
