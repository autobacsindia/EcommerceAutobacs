/**
 * Moderators of a group (they look after its people, not its settings), the
 * change log of an admin opening a private group they are not in, and team chat
 * closing for someone past their last working day.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import StaffDeparture from '../models/StaffDeparture.js';
import { forgetLeftStaff } from '../services/chatAdminAccess.js';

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

describe('Team chat — moderators, admin looks and leavers', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { jest.restoreAllMocks(); forgetLeftStaff(); await dbHandler.clearDatabase(); });

  let boss, hari, mona, ravi, olu, group;
  const row = async (who, id) => (await who.get(`/channels/${id}/members`)).body.members.find((m) => m.id === mona.id);
  const moderate = (who, person, on = true, id = group) => who.put(`/channels/${id}/moderators/${person.id}`, { on });

  beforeEach(async () => {
    boss = await person('Boss', 'admin');
    hari = await person('Hari', 'staff', staff('sales', true));
    mona = await person('Mona', 'staff', staff('sales'));
    ravi = await person('Ravi', 'staff', staff('accounts'));
    olu = await person('Olu', 'staff', staff('operations'));
    group = (await hari.post('/channels', { name: 'Launch', memberIds: [mona.id, ravi.id] })).body.channel.id;
  });

  describe('moderators', () => {
    it('add and remove people, and nothing else', async () => {
      expect((await mona.post(`/channels/${group}/members`, { userIds: [olu.id] })).status).toBe(403);
      expect((await moderate(hari, mona)).status).toBe(200);
      expect(await row(ravi, group)).toMatchObject({ moderator: true, groupAdmin: false });
      expect((await mona.post(`/channels/${group}/members`, { userIds: [olu.id] })).status).toBe(200);
      expect((await mona.del(`/channels/${group}/members/${olu.id}`)).status).toBe(200);
      for (const res of [
        await mona.patch(`/channels/${group}`, { name: 'Mine' }), await mona.patch(`/channels/${group}`, { whoPosts: 'admins' }),
        await mona.put(`/channels/${group}/admins/${mona.id}`, { on: true }), await moderate(mona, ravi),
        await mona.del(`/channels/${group}/members/${hari.id}`).then((r) => ({ status: r.status === 400 ? 403 : r.status })),
        await mona.del(`/channels/${group}`),
      ]) expect(res.status).toBe(403);
    });

    it('cannot remove each other; stepping down, or leaving, ends it', async () => {
      await moderate(hari, mona); await moderate(hari, ravi);
      expect((await mona.del(`/channels/${group}/members/${ravi.id}`)).status).toBe(403);
      await moderate(hari, mona, false);
      expect((await mona.post(`/channels/${group}/members`, { userIds: [olu.id] })).status).toBe(403);
      expect((await hari.del(`/channels/${group}/members/${ravi.id}`)).status).toBe(200);
      await hari.post(`/channels/${group}/members`, { userIds: [ravi.id] });
      expect((await ravi.post(`/channels/${group}/members`, { userIds: [olu.id] })).status).toBe(403);
    });

    it('becoming a group admin replaces it; twice is the same as once; every change is logged', async () => {
      await moderate(hari, mona); expect((await moderate(hari, mona)).status).toBe(200);
      await hari.put(`/channels/${group}/admins/${mona.id}`, { on: true });
      expect((await moderate(hari, mona)).status).toBe(400);
      await hari.put(`/channels/${group}/admins/${mona.id}`, { on: false });
      const after = await row(hari, group);
      expect(after.groupAdmin).toBe(false);
      expect(after.moderator).toBeUndefined();
      await until(async () => (await AuditLog.countDocuments({ resource: 'ChatGroup', 'details.change': 'moderator_added' })) >= 2);
    });

    it('only for people in it, and only in groups people made', async () => {
      expect((await moderate(hari, olu)).status).toBe(404);
      expect((await moderate(olu, mona)).status).toBe(404);
      const team = (await boss.get('/channels')).body.channels.find((c) => c.key === 'team:sales').id;
      expect((await moderate(boss, mona, true, team)).status).toBe(400);
    });
  });

  it('an admin opening a private group they are not in is logged once; their own groups, the company chat and members are not', async () => {
    const looks = () => AuditLog.find({ resource: 'ChatGroup', action: 'VIEW' }).lean();
    const all = (await boss.get('/channels')).body.channels.find((c) => c.key === 'company').id;
    const own = (await boss.post('/channels', { name: 'Admin group', memberIds: [mona.id] })).body.channel.id;
    await boss.get(`/channels/${all}/messages`); await boss.get(`/channels/${own}/messages`); await mona.get(`/channels/${group}/messages`);
    for (let i = 0; i < 3; i += 1) expect((await boss.get(`/channels/${group}/messages`)).status).toBe(200);
    await until(async () => (await looks()).length > 0);
    await new Promise((r) => { setTimeout(r, 100); });
    const rows = await looks();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ resourceId: group, details: { change: 'opened_by_admin' } });
    expect(String(rows[0].user)).toBe(boss.id);
  });

  it('chat closes the day after someone\'s last working day; their messages and name stay', async () => {
    await mona.post(`/channels/${group}/messages`, { text: 'handover notes' });
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const leaving = await StaffDeparture.create({ user: mona.id, team: 'sales', lastDay: day(5), successor: hari.id, createdBy: boss.id, active: true });
    forgetLeftStaff();
    expect((await mona.get('/channels')).status).toBe(200);
    await StaffDeparture.updateOne({ _id: leaving._id }, { lastDay: day(-2) });
    forgetLeftStaff();
    for (const res of [
      await mona.get('/channels'), await mona.get(`/channels/${group}/messages`), await mona.get('/stream'), await mona.get('/search?q=notes'),
      await mona.post(`/channels/${group}/messages`, { text: 'still here' }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/last working day/);
    }
    expect((await mona.del('/push-token', { token: 'ExponentPushToken[x]' })).status).not.toBe(403);
    const kept = (await hari.get(`/channels/${group}/messages`)).body.messages.find((m) => m.text === 'handover notes');
    expect(kept.sender.name).toBe('Mona');
  });
});
