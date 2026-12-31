/**
 * Company groups: private by default; once opened, anyone who works here finds
 * the group and joins (or asks to). The list never gives away a private group,
 * or anything said in a listed one.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import ChatChannel from '../models/ChatChannel.js';

const BASE = '/api/v1';
const PW = 'SecurePass123!';
let n = 0;
async function person(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@example.com`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0].split('=')[1] ?? '';
  const call = (method) => (url, body) => agent[method](`${BASE}/chat${url}`).set('X-XSRF-TOKEN', csrf).send(body);
  return { user, id: String(user._id), get: (url) => agent.get(`${BASE}/chat${url}`), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') };
}
const staff = (team, isHead = false) => ({ team, isHead, active: true });
const until = async (check) => { for (let i = 0; i < 40; i += 1) { if (await check()) return; await new Promise((r) => { setTimeout(r, 25); }); } throw new Error('timed out'); };

describe('Team chat — company groups', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });

  let boss, hari, mona, ravi, olu, group;
  const list = async (who) => (await who.get('/groups/company')).body.groups;
  const mine = async (who, id = group) => (await who.get('/channels')).body.channels.find((c) => c.id === id);
  const open = (whoJoins, who = hari, id = group) => who.patch(`/channels/${id}`, { whoJoins });
  const join = (who, id = group) => who.post(`/channels/${id}/join`, {});
  const answer = (who, person, accept, id = group) => who.put(`/channels/${id}/requests/${person.id}`, { accept });
  const read = async (who, id = group) => (await who.get(`/channels/${id}/messages`)).status;

  beforeEach(async () => {
    boss = await person('Boss', 'admin');
    hari = await person('Hari', 'staff', staff('sales', true));
    mona = await person('Mona', 'staff', staff('sales'));
    ravi = await person('Ravi', 'staff', staff('accounts'));
    olu = await person('Olu', 'staff', staff('operations'));
    group = (await hari.post('/channels', { name: 'Launch', memberIds: [mona.id] })).body.channel.id;
    await mona.post(`/channels/${group}/messages`, { text: 'secret launch date' });
  });

  it('every group is private until opened, and cannot be joined or guessed at', async () => {
    expect(await list(olu)).toEqual([]);
    expect(await list(boss)).toEqual([]);
    expect((await join(olu)).status).toBe(404);
    expect(await read(olu)).toBe(404);
    expect(await ChatChannel.countDocuments({ joinRequests: { $exists: true } })).toBe(0);
  });

  it('open: listed for every team without its messages or people; joining gives the full chat, twice is once', async () => {
    await open('open');
    const row = (await list(olu))[0];
    expect(row).toMatchObject({ id: group, name: 'Launch', memberCount: 2, whoJoins: 'open', state: 'out' });
    expect(JSON.stringify(row)).not.toMatch(/secret|Mona|lastPreview/);
    expect(await read(olu)).toBe(404); // finding it is not being in it
    const res = await Promise.all([join(olu), join(olu)]);
    res.forEach((r) => expect(r.body.state).toBe('in'));
    expect(await mine(olu)).toMatchObject({ name: 'Launch', whoJoins: 'open', memberCount: 3, canManageMembers: false });
    expect(await read(olu)).toBe(200);
    expect((await olu.post(`/channels/${group}/messages`, { text: 'hello' })).status).toBe(201);
    expect((await list(olu))[0].state).toBe('in');
  });

  it('a group only its admins may post in stays so for people who join', async () => {
    await hari.patch(`/channels/${group}`, { whoPosts: 'admins' });
    await open('open');
    await join(olu);
    expect((await olu.post(`/channels/${group}/messages`, { text: 'hello' })).status).toBe(403);
  });

  it('ask: no access until let in; those who can let in see the request', async () => {
    await open('ask');
    expect((await join(olu)).body.state).toBe('asked');
    expect((await join(olu)).body.state).toBe('asked');
    expect(await read(olu)).toBe(404);
    expect(await mine(olu)).toBeUndefined();
    expect([(await mine(hari)).joinRequests, (await mine(mona)).joinRequests]).toEqual([1, 0]);
    expect((await mona.get(`/channels/${group}/members`)).body.requests).toBeUndefined();
    expect((await hari.get(`/channels/${group}/members`)).body.requests.map((r) => r.name)).toEqual(['Olu']);
    expect((await answer(mona, olu, true)).status).toBe(403);
    expect((await answer(olu, olu, true)).status).toBe(404);
    expect((await answer(hari, olu, true)).status).toBe(200);
    expect(await read(olu)).toBe(200);
    expect((await answer(hari, olu, true)).status).toBe(409); // already answered
    expect((await mine(hari)).joinRequests).toBe(0);
  });

  it('a request can be refused, taken back, and goes when the person is simply added', async () => {
    await open('ask');
    await join(olu); await join(ravi);
    await answer(hari, olu, false);
    expect((await list(olu))[0].state).toBe('out');
    expect((await ravi.del(`/channels/${group}/join`)).body.state).toBe('out');
    expect((await mine(hari)).joinRequests).toBe(0);
    await join(ravi);
    await hari.post(`/channels/${group}/members`, { userIds: [ravi.id] });
    expect((await mine(hari)).joinRequests).toBe(0);
    expect(await read(olu)).toBe(404);
  });

  it('only whoever runs it opens it; closing it again keeps its people', async () => {
    expect((await open('open', mona)).status).toBe(403);
    expect((await open('everyone')).status).toBe(400);
    await open('open'); await join(olu); await open('invite');
    expect(await list(ravi)).toEqual([]);
    expect((await join(ravi)).status).toBe(404);
    expect(await read(olu)).toBe(200);
  });

  it('a built-in chat: only the admin opens it, and someone the admin took out cannot walk back in', async () => {
    const team = (await boss.get('/channels')).body.channels.find((c) => c.key === 'team:sales').id;
    await boss.put(`/channels/${team}/admins/${hari.id}`, { on: true });
    expect((await open('open', hari, team)).status).toBe(403);
    expect((await open('open', boss, team)).status).toBe(200);
    expect((await join(olu, team)).body.state).toBe('in');
    expect(await read(olu, team)).toBe(200);
    await boss.del(`/channels/${team}/members/${mona.id}`);
    expect(await list(mona)).toEqual([]);
    expect((await join(mona, team)).status).toBe(404);
    const all = (await boss.get('/channels')).body.channels.find((c) => c.key === 'company').id;
    expect((await open('open', boss, all)).status).toBe(403);
  });

  it('a new group can be open from the start, and joining is logged', async () => {
    const id = (await hari.post('/channels', { name: 'Cricket', whoJoins: 'open' })).body.channel.id;
    expect((await list(olu)).map((g) => g.name)).toEqual(['Cricket']);
    await join(olu, id);
    await until(async () => (await AuditLog.countDocuments({ resource: 'ChatGroup', resourceId: id, 'details.change': 'joined' })) === 1);
  });
});
