/**
 * Polls in team chat (chatService.createPoll / votePoll).
 *
 * What must hold:
 *   - a poll is a message: it lands in the timeline, goes out live, and a
 *     retried send (same clientId) is one poll;
 *   - 2–12 options, no blanks or duplicates, a question is required;
 *   - a vote is the caller's whole choice: vote, change, take back; a repeat is
 *     the same state and is not re-broadcast; single-answer polls take one;
 *   - two people voting at once both count;
 *   - nobody outside the conversation can vote or learn the poll exists (404);
 *   - a deleted poll takes no votes and shows no options; a poll is not editable.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import { onChatEvent } from '../services/chatEvents.js';
import { POLL_MAX_OPTIONS } from '../services/chatService.js';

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
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    patch: (url, body = {}) => agent.patch(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
  };
}
const staff = (team) => ({ team, isHead: false, active: true });
const createUser = async ({ name, email, role = 'customer', staff: s }) => User.create({
  name, email, role, staff: s, phone: '9876543210', passwordHash: await bcrypt.hash(PASSWORD, 4),
});

describe('Team chat polls', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let pavan, priya, sana, pavanId, priyaId, procurement;
  beforeEach(async () => {
    pavanId = String((await createUser({ name: 'Pavan', email: 'pavan@example.com', role: 'staff', staff: staff('procurement') }))._id);
    priyaId = String((await createUser({ name: 'Priya', email: 'priya@example.com', role: 'staff', staff: staff('procurement') }))._id);
    await createUser({ name: 'Sana', email: 'sana@example.com', role: 'staff', staff: staff('sales') });
    pavan = await signIn('pavan@example.com');
    priya = await signIn('priya@example.com');
    sana = await signIn('sana@example.com');
    procurement = (await pavan.get('/chat/channels')).body.channels.find((c) => c.key === 'team:procurement').id;
  });

  let n = 0;
  const cid = () => `poll-${Date.now()}-${++n}`;
  const makePoll = async (who, body = {}) => {
    const res = await who.post(`/chat/channels/${procurement}/polls`, {
      question: 'Which seat cover?', options: ['A', 'B', 'C'], clientId: cid(), ...body,
    });
    expect(res.status).toBe(201);
    return res.body.message;
  };
  const vote = (who, id, optionIds) => who.put(`/chat/messages/${id}/vote`, { optionIds });
  const counts = (poll) => poll.options.map((o) => o.count);

  it('creates a poll message everyone in the conversation sees, live and in the timeline', async () => {
    const events = [];
    const off = onChatEvent((e) => events.push(e));
    const m = await makePoll(pavan, { multiple: true });
    off();
    expect(m.text).toBe('Which seat cover?');
    expect(m.poll).toEqual({
      question: 'Which seat cover?',
      multiple: true,
      voterCount: 0,
      options: [
        { id: 'o1', text: 'A', count: 0, userIds: [] },
        { id: 'o2', text: 'B', count: 0, userIds: [] },
        { id: 'o3', text: 'C', count: 0, userIds: [] },
      ],
    });
    expect(events.find((e) => e.type === 'message')?.message.poll.question).toBe('Which seat cover?');
    const seen = (await priya.get(`/chat/channels/${procurement}/messages`)).body.messages.find((x) => x.id === m.id);
    expect(seen.poll.options).toHaveLength(3);
    // The Home list says it is a poll.
    const ch = (await priya.get('/chat/channels')).body.channels.find((c) => c.id === procurement);
    expect(ch.lastPreview.text).toBe('📊 Which seat cover?');
  });

  it('a retried send with the same clientId is one poll', async () => {
    const body = { question: 'Q?', options: ['x', 'y'], clientId: 'same-poll-id-1' };
    const a = await pavan.post(`/chat/channels/${procurement}/polls`, body);
    const b = await pavan.post(`/chat/channels/${procurement}/polls`, body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.message.id).toBe(a.body.message.id);
  });

  it.each([
    [{ question: '', options: ['a', 'b'] }, 400],
    [{ question: 'Q', options: ['a'] }, 400],
    [{ question: 'Q', options: ['a', '  '] }, 400],
    [{ question: 'Q', options: ['Red', 'red'] }, 400],
    [{ question: 'Q', options: Array.from({ length: POLL_MAX_OPTIONS + 1 }, (_, i) => `o${i}`) }, 400],
    [{ question: 'Q', options: ['a', 'x'.repeat(101)] }, 400],
  ])('rejects a bad poll %#', async (body, status) => {
    expect((await pavan.post(`/chat/channels/${procurement}/polls`, body)).status).toBe(status);
  });

  it('vote, change, take back — and a repeated vote is the same state, not re-broadcast', async () => {
    const m = await makePoll(pavan);
    let res = await vote(priya, m.id, ['o2']);
    expect(res.status).toBe(200);
    expect(counts(res.body.poll)).toEqual([0, 1, 0]);
    expect(res.body.poll.options[1].userIds).toEqual([priyaId]);

    const events = [];
    const off = onChatEvent((e) => events.push(e));
    res = await vote(priya, m.id, ['o2']);
    expect(counts(res.body.poll)).toEqual([0, 1, 0]);
    expect(events.filter((e) => e.type === 'message_poll')).toHaveLength(0);

    res = await vote(priya, m.id, ['o3']);
    expect(counts(res.body.poll)).toEqual([0, 0, 1]);
    expect(events.filter((e) => e.type === 'message_poll')).toHaveLength(1);
    expect(events.find((e) => e.type === 'message_poll')).toMatchObject({ messageId: m.id, channelId: procurement });

    res = await vote(priya, m.id, []);
    off();
    expect(counts(res.body.poll)).toEqual([0, 0, 0]);
    expect(res.body.poll.voterCount).toBe(0);
  });

  it('single-answer polls take one option; multi-answer polls take several', async () => {
    const single = await makePoll(pavan);
    expect((await vote(priya, single.id, ['o1', 'o2'])).status).toBe(400);
    const multi = await makePoll(pavan, { multiple: true });
    const res = await vote(priya, multi.id, ['o1', 'o3']);
    expect(counts(res.body.poll)).toEqual([1, 0, 1]);
    expect(res.body.poll.voterCount).toBe(1);
  });

  it('rejects an option that is not in the poll, and votes on a message that is not a poll', async () => {
    const m = await makePoll(pavan);
    expect((await vote(priya, m.id, ['o9'])).status).toBe(400);
    const plain = await pavan.post(`/chat/channels/${procurement}/messages`, { text: 'hi', clientId: cid() });
    expect((await vote(priya, plain.body.message.id, ['o1'])).status).toBe(400);
  });

  it('two people voting at once both count', async () => {
    const m = await makePoll(pavan);
    await Promise.all([vote(priya, m.id, ['o1']), vote(pavan, m.id, ['o1'])]);
    const after = (await priya.get(`/chat/channels/${procurement}/messages`)).body.messages.find((x) => x.id === m.id);
    expect(after.poll.options[0].count).toBe(2);
    expect(after.poll.options[0].userIds.sort()).toEqual([pavanId, priyaId].sort());
  });

  it('nobody outside the conversation can vote or create (404)', async () => {
    const m = await makePoll(pavan);
    expect((await vote(sana, m.id, ['o1'])).status).toBe(404);
    expect((await sana.post(`/chat/channels/${procurement}/polls`, { question: 'Q', options: ['a', 'b'] })).status).toBe(404);
  });

  it('works in a direct message', async () => {
    const dm = (await pavan.post('/chat/dm', { userId: priyaId })).body.channel.id;
    const res = await pavan.post(`/chat/channels/${dm}/polls`, { question: 'Lunch?', options: ['Yes', 'No'] });
    expect(res.status).toBe(201);
    expect(counts((await vote(priya, res.body.message.id, ['o1'])).body.poll)).toEqual([1, 0]);
    expect((await vote(sana, res.body.message.id, ['o1'])).status).toBe(404);
  });

  it('a deleted poll takes no votes and hides its options; a poll cannot be edited', async () => {
    const m = await makePoll(pavan);
    expect((await pavan.patch(`/chat/messages/${m.id}`, { text: 'changed' })).status).toBe(409);
    expect((await pavan.del(`/chat/messages/${m.id}`)).status).toBe(200);
    expect((await vote(priya, m.id, ['o1'])).status).toBe(409);
    const after = (await priya.get(`/chat/channels/${procurement}/messages`)).body.messages.find((x) => x.id === m.id);
    expect(after.poll).toBeNull();
  });

  it('a forwarded poll arrives as a new poll with no votes', async () => {
    const m = await makePoll(pavan);
    await vote(priya, m.id, ['o1']);
    const dm = (await pavan.post('/chat/dm', { userId: priyaId })).body.channel.id;
    const res = await pavan.post(`/chat/messages/${m.id}/forward`, { channelId: dm, clientId: cid() });
    expect(res.status).toBe(201);
    expect(counts(res.body.message.poll)).toEqual([0, 0, 0]);
  });
});
