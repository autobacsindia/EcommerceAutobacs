/**
 * The company admin managing the spaces the app makes: a team's own space
 * (#gtm), a chat between two teams, and the whole-company one. People come from
 * their team; the admin can add someone from outside, or take someone out, and
 * neither a team change nor a retry undoes it. Everyone else: exactly as before.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import ChatChannel from '../models/ChatChannel.js';
import StaffDeparture from '../models/StaffDeparture.js';
import emailHandler from '../services/emailHandler.js';
import { onChatEvent } from '../services/chatEvents.js';
import { canAccess, ensureDefaultSpaces, postSystemMessage } from '../services/chatService.js';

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

describe('Team chat — the admin manages automatic spaces', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { jest.restoreAllMocks(); await dbHandler.clearDatabase(); });

  let boss, hari, mona, ravi, olu;
  const chan = async (who, key) => (await who.get('/channels')).body.channels.find((c) => c.key === key);
  const names = (list) => list.map((m) => m.name).sort();
  const info = async (who, id) => (await who.get(`/channels/${id}/members`)).body;
  const say = (who, id, text = 'hello') => who.post(`/channels/${id}/messages`, { text });
  const PAIR = 'pair:accounts:sales';

  beforeEach(async () => {
    boss = await person('Boss', 'admin');
    hari = await person('Hari', 'staff', staff('sales', true));
    mona = await person('Mona', 'staff', staff('sales'));
    ravi = await person('Ravi', 'staff', staff('accounts'));
    olu = await person('Olu', 'staff', staff('operations'));
  });

  it('every space says who is in it, to the people who can read it; nobody else learns it exists', async () => {
    const [team, pair, all] = await Promise.all(['team:sales', PAIR, 'company'].map((k) => chan(boss, k)));
    expect([team.memberCount, pair.memberCount, all.memberCount]).toEqual([2, 3, 5]);
    expect(names((await info(boss, team.id)).members)).toEqual(['Hari', 'Mona']);
    expect(names((await info(boss, pair.id)).members)).toEqual(['Hari', 'Mona', 'Ravi']);
    expect(names((await info(boss, all.id)).members)).toEqual(['Boss', 'Hari', 'Mona', 'Olu', 'Ravi']);
    expect(await info(boss, team.id)).toMatchObject({ automatic: true, takenOut: [], canManage: true, canRun: true, canDelete: false });
    const seen = await info(mona, team.id);
    expect(names(seen.members)).toEqual(['Hari', 'Mona']);
    expect(seen).toMatchObject({ canManage: false, canRun: false, canDelete: false });
    expect((await olu.get(`/channels/${team.id}/members`)).status).toBe(404);
    expect((await olu.get(`/channels/${pair.id}/members`)).status).toBe(404);
  });

  it('a direct message still shows its people to nobody else, the admin included', async () => {
    const dm = (await mona.post('/dm', { userId: ravi.id })).body.channel.id;
    expect((await boss.get(`/channels/${dm}/members`)).status).toBe(404);
    expect((await mona.patch(`/channels/${dm}`, { name: 'mine' })).status).toBe(400);
  });

  describe('taking someone out', () => {
    it('closes every door at once: list, messages, files, search, sending, members, live events', async () => {
      const { id } = await chan(boss, PAIR);
      await say(ravi, id, 'zebra figures');
      const heard = [];
      const stop = onChatEvent((e) => { if (e.route) heard.push([e.type, canAccess(mona.user, e.route)]); });
      const res = await boss.del(`/channels/${id}/members/${mona.id}`);
      expect(names(res.body.members)).toEqual(['Hari', 'Ravi']);
      await say(ravi, id, 'zebra again');
      stop();
      // Her list is told to refresh once; after that nothing reaches her.
      expect(heard.filter(([type]) => type === 'channel')).toEqual([['channel', true]]);
      expect(heard.filter(([type]) => type === 'message')).toEqual([['message', false]]);

      expect(await chan(mona, PAIR)).toBeUndefined();
      expect((await chan(boss, PAIR)).memberCount).toBe(2);
      for (const r of [
        await mona.get(`/channels/${id}/messages`), await mona.get(`/channels/${id}/files`), await mona.get(`/channels/${id}/members`),
        await mona.get(`/channels/${id}/pins`), await mona.get(`/search?q=zebra&channelId=${id}`), await say(mona, id),
      ]) expect(r.status).toBe(404);
      expect((await mona.get('/search?q=zebra')).body.messages).toEqual([]);
      expect((await hari.get('/search?q=zebra')).body.messages).toHaveLength(2);
      // Her own team's space is a different chat.
      expect(await chan(mona, 'team:sales')).toBeDefined();
    });

    it('lasts: a retry, the spaces being set up again and an automatic post do not bring them back', async () => {
      const { id } = await chan(boss, 'team:sales');
      for (let i = 0; i < 2; i += 1) expect((await boss.del(`/channels/${id}/members/${mona.id}`)).status).toBe(200);
      await ensureDefaultSpaces();
      expect(await postSystemMessage('team:sales', 'New paid order')).toBeTruthy();
      expect(await chan(mona, 'team:sales')).toBeUndefined();
      const stored = await ChatChannel.findById(id).lean();
      expect(stored.removed.map(String)).toEqual([mona.id]);
      expect((await chan(hari, 'team:sales')).unreadUpdates).toBe(1);
    });

    it('they are listed as taken out for the admin only, and can be put back with their history', async () => {
      const { id } = await chan(boss, 'team:sales');
      await say(hari, id, 'before');
      await boss.del(`/channels/${id}/members/${mona.id}`);
      expect(names((await info(boss, id)).takenOut)).toEqual(['Mona']);
      expect((await info(hari, id)).takenOut).toEqual([]);
      const back = await boss.post(`/channels/${id}/members`, { userIds: [mona.id] });
      expect(names(back.body.members)).toEqual(['Hari', 'Mona']);
      expect(back.body.members.some((m) => m.added)).toBe(false);
      expect((await mona.get(`/channels/${id}/messages`)).body.messages.map((m) => m.text)).toEqual(['before']);
      const stored = await ChatChannel.findById(id).lean();
      expect([stored.removed, stored.members]).toEqual([[], []]);
    });

    it('a team @mention does not email the message to them', async () => {
      const mail = jest.spyOn(emailHandler, 'sendEmail').mockResolvedValue({});
      const { id } = await chan(boss, PAIR);
      await boss.del(`/channels/${id}/members/${mona.id}`);
      expect((await ravi.post(`/channels/${id}/messages`, { text: 'please check', mentionTeams: ['sales'] })).status).toBe(201);
      await until(() => mail.mock.calls.length > 0);
      expect(mail.mock.calls.map(([m]) => m.to)).toEqual([hari.user.email]);
    });

    it('an admin cannot be taken out, and only the admin takes people out', async () => {
      const { id } = await chan(boss, 'company');
      const res = await boss.del(`/channels/${id}/members/${boss.id}`);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Admins can see every group/);
      for (const who of [hari, mona]) expect((await who.del(`/channels/${id}/members/${olu.id}`)).status).toBe(403);
    });
  });

  describe('adding someone from outside', () => {
    it('opens just that chat to them, and moving team does not close it', async () => {
      const { id } = await chan(boss, PAIR);
      const res = await boss.post(`/channels/${id}/members`, { userIds: [olu.id] });
      expect(res.body.members.find((m) => m.id === olu.id)).toMatchObject({ added: true });
      expect(await chan(olu, PAIR)).toMatchObject({ id, memberCount: 4, canPost: true, canManageMembers: false });
      expect((await say(olu, id)).status).toBe(201);
      expect(await chan(olu, 'team:sales')).toBeUndefined();
      await User.updateOne({ _id: olu.user._id }, { $set: { 'staff.team': 'marketing' } });
      expect(await chan(olu, PAIR)).toBeDefined();
      await boss.del(`/channels/${id}/members/${olu.id}`);
      expect(await chan(olu, PAIR)).toBeUndefined();
      // Never of the team, so not "taken out": joining Accounts later puts them in like anyone.
      expect((await info(boss, id)).takenOut).toEqual([]);
      await User.updateOne({ _id: olu.user._id }, { $set: { 'staff.team': 'accounts' } });
      expect(await chan(olu, PAIR)).toBeDefined();
    });

    it('a team head cannot; a customer or someone who has left cannot be added, and a leaver drops off the list', async () => {
      const { id } = await chan(boss, PAIR);
      expect((await hari.post(`/channels/${id}/members`, { userIds: [olu.id] })).status).toBe(403);
      const customer = await User.create({ name: 'Cust', email: 'cust@example.com', role: 'customer', phone: '9876543210', passwordHash: 'x' });
      expect((await boss.post(`/channels/${id}/members`, { userIds: [String(customer._id)] })).status).toBe(400);
      await StaffDeparture.collection.insertOne({ user: ravi.user._id, active: true, lastDay: '2026-01-01', createdAt: new Date() });
      expect(names((await info(boss, id)).members)).toEqual(['Hari', 'Mona']);
      expect((await boss.post(`/channels/${id}/members`, { userIds: [ravi.id] })).status).toBe(400);
    });
  });

  describe('name, description and settings', () => {
    it('the admin renames it for everyone; automatic posts still arrive; the old name brings the automatic one back', async () => {
      const { id } = await chan(boss, 'team:accounts');
      const res = await boss.patch(`/channels/${id}`, { name: 'Finance Desk', description: 'Bills and refunds' });
      expect(res.body.channel).toMatchObject({ name: 'Finance Desk', description: 'Bills and refunds' });
      expect(await chan(ravi, 'team:accounts')).toMatchObject({ name: 'Finance Desk', description: 'Bills and refunds' });
      expect(await postSystemMessage('team:accounts', 'Refund requested')).toBeTruthy();
      await say(ravi, id, 'giraffe');
      expect((await ravi.get('/search?q=giraffe')).body.messages[0].channelName).toBe('Finance Desk');
      // The shown name is taken now; its own automatic name stays reserved for it.
      for (const name of ['finance-desk', 'accounts']) expect((await hari.post('/channels', { name })).status).toBe(409);
      await boss.patch(`/channels/${id}`, { name: 'accounts', description: 'Accounts team' });
      const stored = await ChatChannel.findById(id).lean();
      expect(stored.name).toBe('accounts');
      expect(stored).not.toHaveProperty('customName');
      expect(stored).not.toHaveProperty('customDescription');
    });

    it('a chat between teams is named from where each reader sits until the admin names it', async () => {
      const { id } = await chan(boss, PAIR);
      expect((await chan(ravi, PAIR)).name).toBe('Accounts & GTM');
      await boss.patch(`/channels/${id}`, { name: 'Money room' });
      expect((await chan(ravi, PAIR)).name).toBe('Money room');
      expect((await chan(hari, PAIR)).name).toBe('Money room');
    });

    it('only admins may be let to write; a group admin the company admin picks then may too, but not change people', async () => {
      const { id } = await chan(boss, 'company');
      await boss.patch(`/channels/${id}`, { whoPosts: 'admins' });
      expect((await say(mona, id)).status).toBe(403);
      expect((await chan(mona, 'company')).canPost).toBe(false);
      expect((await say(boss, id)).status).toBe(201);
      expect(await postSystemMessage('company', 'Holiday tomorrow')).toBeTruthy();

      expect((await hari.put(`/channels/${id}/admins/${hari.id}`, {})).status).toBe(403);
      expect((await boss.put(`/channels/${id}/admins/${mona.id}`, {})).status).toBe(200);
      expect((await say(mona, id)).status).toBe(201);
      expect((await mona.del(`/channels/${id}/members/${olu.id}`)).status).toBe(403);
      // The company admin still runs it, so it may go back to having none.
      expect((await boss.put(`/channels/${id}/admins/${mona.id}`, { on: false })).status).toBe(200);
      expect((await say(mona, id)).status).toBe(403);
    });

    it('someone outside the chat cannot be its admin; one who moves team stops being one', async () => {
      const { id } = await chan(boss, 'team:sales');
      expect((await boss.put(`/channels/${id}/admins/${olu.id}`, {})).status).toBe(404);
      await boss.put(`/channels/${id}/admins/${mona.id}`, {});
      expect((await mona.patch(`/channels/${id}`, { description: 'Deals' })).status).toBe(200);
      await User.updateOne({ _id: mona.user._id }, { $set: { 'staff.team': 'marketing' } });
      expect((await mona.patch(`/channels/${id}`, { description: 'x' })).status).toBe(404);
    });
  });

  it('changes are recorded: who, what and whom — never what was typed', async () => {
    const { id } = await chan(boss, 'team:sales');
    await boss.del(`/channels/${id}/members/${mona.id}`);
    await boss.patch(`/channels/${id}`, { name: 'Secret plan', whoPosts: 'admins' });
    expect((await hari.del(`/channels/${id}/members/${mona.id}`)).status).toBe(403);
    await until(async () => (await AuditLog.countDocuments({ resource: 'ChatGroup' })) === 2);
    const rows = await AuditLog.find({ resource: 'ChatGroup' }).sort({ createdAt: 1 }).lean();
    expect(rows.map((r) => [String(r.user), r.resourceId, r.details.change])).toEqual([
      [boss.id, id, 'member_removed'], [boss.id, id, 'settings'],
    ]);
    expect(rows[0].details.userId).toBe(mona.id);
    expect(JSON.stringify(rows)).not.toContain('Secret plan');
  });
});
