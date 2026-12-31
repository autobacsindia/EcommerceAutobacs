/**
 * Narrowing a message search (who, which days, with a file) never widens what a
 * person may see; and a group's change history, for whoever runs it.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import ChatMessage from '../models/ChatMessage.js';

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

describe('Team chat — search filters and change history', () => {
  beforeAll(async () => { await dbHandler.connect(); await ChatMessage.ensureIndexes(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });

  let boss, hari, mona, olu, group;
  beforeEach(async () => {
    boss = await person('Boss', 'admin');
    hari = await person('Hari', 'staff', staff('sales', true));
    mona = await person('Mona', 'staff', staff('sales'));
    olu = await person('Olu', 'staff', staff('operations'));
    group = (await hari.post('/channels', { name: 'Launch', memberIds: [mona.id] })).body.channel.id;
  });

  it('by person, by days in Indian time, and with a file', async () => {
    const say = async (who, text, at, file) => {
      const { id } = (await who.post(`/channels/${group}/messages`, { text })).body.message;
      await ChatMessage.collection.updateOne({ _id: (await ChatMessage.findById(id))._id }, { $set: {
        createdAt: new Date(at), ...(file ? { attachments: [{ url: 'https://x.test/a.png', kind: 'image', name: 'a.png', mime: 'image/png', size: 1 }] } : {}),
      } });
    };
    await say(hari, 'zebra one', '2026-12-10T18:00:00Z'); // 10 Dec, 11:30 pm in India
    await say(mona, 'zebra two', '2026-12-10T19:00:00Z', true); // 11 Dec, 12:30 am in India
    await say(mona, 'zebra three', '2026-12-12T06:00:00Z');
    const find = async (who, extra = '') => (await who.get(`/search?q=zebra${extra}`)).body.messages.map((m) => m.text);
    expect(await find(mona)).toEqual(['zebra three', 'zebra two', 'zebra one']);
    expect(await find(mona, `&from=${hari.id}`)).toEqual(['zebra one']);
    expect(await find(mona, '&until=2026-12-10')).toEqual(['zebra one']);
    expect(await find(mona, '&since=2026-12-11&until=2026-12-11')).toEqual(['zebra two']);
    expect(await find(mona, '&files=true')).toEqual(['zebra two']);
    expect(await find(mona, '&since=2026-12-11&before=2026-12-12T00:00:00Z')).toEqual(['zebra two']);
    expect(await find(olu, `&from=${hari.id}`)).toEqual([]);
    for (const bad of ['&from=nobody', '&from[$ne]=x', '&since=yesterday', '&until=2026-99-99']) expect((await mona.get(`/search?q=zebra${bad}`)).status).toBe(400);
  });

  it('history: who changed what, in plain words, for whoever runs the group; an admin looking in shows only to admins', async () => {
    await hari.post(`/channels/${group}/members`, { userIds: [olu.id] });
    await hari.patch(`/channels/${group}`, { whoPosts: 'admins' });
    await hari.patch(`/channels/${group}`, { whoJoins: 'ask' });
    await hari.del(`/channels/${group}/members/${olu.id}`);
    await boss.get(`/channels/${group}/messages`);
    await until(async () => (await AuditLog.countDocuments({ resource: 'ChatGroup', resourceId: group })) >= 6);
    const texts = async (who) => (await who.get(`/channels/${group}/history`)).body.entries.map((e) => `${e.by} ${e.text}`);
    const seen = await texts(hari);
    expect([...seen].sort()).toEqual([
      'Hari added Olu', 'Hari changed who can send messages', 'Hari created the group', 'Hari removed Olu', 'Hari set joining to: anyone at work can ask to join',
    ]);
    expect(await texts(boss)).toContain('Boss opened this chat without being in it');
    expect((await mona.get(`/channels/${group}/history`)).status).toBe(403);
    expect((await olu.get(`/channels/${group}/history`)).status).toBe(404);
  });
});
