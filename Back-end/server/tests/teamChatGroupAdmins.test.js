/**
 * Running a custom group, as in WhatsApp: group admins, handing over, who may
 * post and edit, leaving, and bringing a deleted group back. The server decides
 * all of it, for the company admin, the creator, group admins, ordinary members,
 * people who were removed, and what an automatic space refuses.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import ChatChannel from '../models/ChatChannel.js';
import { onChatEvent } from '../services/chatEvents.js';
import { canAccess } from '../services/chatService.js';

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
let n = 0;
async function person(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@example.com`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  const call = (method) => (url, body) => agent[method](`${BASE}/chat${url}`).set('X-XSRF-TOKEN', csrf).send(body);
  return { user, id: String(user._id), get: (url) => agent.get(`${BASE}/chat${url}`), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') };
}
const staff = (team, isHead = false) => ({ team, isHead, active: true });

describe('Team chat — running a group', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let boss, hari, mona, ravi, gid;
  const row = async (who) => (await who.get('/channels')).body.channels.find((c) => c.id === gid);
  const adminNames = async (who = boss) => (await who.get(`/channels/${gid}/members`)).body.members.filter((m) => m.groupAdmin).map((m) => m.name).sort();
  const makeAdmin = (by, whom, on = true) => by.put(`/channels/${gid}/admins/${whom.id}`, { on });
  const say = (who, text = 'hello') => who.post(`/channels/${gid}/messages`, { text });

  beforeEach(async () => {
    boss = await person('Boss', 'admin');
    hari = await person('Hari', 'staff', staff('sales', true));
    mona = await person('Mona', 'staff', staff('sales'));
    ravi = await person('Ravi', 'staff', staff('accounts'));
    gid = (await hari.post('/channels', { name: 'leads', memberIds: [mona.id, ravi.id] })).body.channel.id;
  });

  describe('group admins', () => {
    it('the creator is the first one, and makes a member another; that member can then run the group', async () => {
      expect(await adminNames()).toEqual(['Hari']);
      expect((await mona.patch(`/channels/${gid}`, { name: 'x1' })).status).toBe(403);
      expect((await makeAdmin(hari, mona)).status).toBe(200);
      expect(await adminNames(ravi)).toEqual(['Hari', 'Mona']);
      expect((await mona.patch(`/channels/${gid}`, { name: 'leads-two' })).status).toBe(200);
      expect((await mona.get(`/channels/${gid}/members`)).body).toMatchObject({ canRun: true, canManage: true, canDelete: true });
      expect((await makeAdmin(mona, ravi)).status).toBe(200);
    });

    it('an ordinary member cannot make anyone (or themselves) an admin; nor can a head who is only a member', async () => {
      expect((await makeAdmin(mona, mona)).status).toBe(403);
      const asha = await person('Asha', 'staff', staff('accounts', true));
      await hari.post(`/channels/${gid}/members`, { userIds: [asha.id] });
      expect((await makeAdmin(asha, asha)).status).toBe(403);
      expect((await asha.del(`/channels/${gid}`)).status).toBe(403);
      expect((await asha.patch(`/channels/${gid}`, { description: 'heads still edit details' })).status).toBe(200);
    });

    it('only people in the group can be admins', async () => {
      const out = await person('Olu', 'staff', staff('operations'));
      expect((await makeAdmin(hari, out)).status).toBe(404);
    });

    it('the last admin cannot be stepped down; another admin cannot step the creator down, the company admin can', async () => {
      expect((await makeAdmin(hari, hari, false)).status).toBe(409);
      await makeAdmin(hari, mona);
      expect((await makeAdmin(mona, hari, false)).status).toBe(403);
      expect((await makeAdmin(boss, hari, false)).status).toBe(200);
      expect(await adminNames()).toEqual(['Mona']);
    });

    it('an admin is stepped down before being removed; once out they have no access and no live updates', async () => {
      await makeAdmin(hari, mona);
      expect((await hari.del(`/channels/${gid}/members/${mona.id}`)).status).toBe(400);
      await makeAdmin(hari, mona, false);
      expect((await hari.del(`/channels/${gid}/members/${mona.id}`)).status).toBe(200);
      for (const res of [
        await say(mona), await mona.get(`/channels/${gid}/messages`), await mona.get(`/channels/${gid}/members`),
        await mona.patch(`/channels/${gid}`, { name: 'zz' }), await makeAdmin(mona, mona),
      ]) expect(res.status).toBe(404);
      const events = [];
      const off = onChatEvent((e) => { if (e.route) events.push(e); });
      await say(hari, 'after');
      await new Promise((r) => setTimeout(r, 100));
      off();
      expect(events.length).toBeGreaterThan(0);
      const [m, r] = await Promise.all([User.findById(mona.id).lean(), User.findById(ravi.id).lean()]);
      expect(events.some((e) => canAccess(m, e.route))).toBe(false);
      expect(events.every((e) => canAccess(r, e.route))).toBe(true);
    });

    it('a group made before group admins existed is run by its creator', async () => {
      await ChatChannel.updateOne({ _id: gid }, { $unset: { groupAdmins: 1 } });
      expect(await adminNames()).toEqual(['Hari']);
      expect((await makeAdmin(hari, mona)).status).toBe(200);
      expect(await adminNames()).toEqual(['Hari', 'Mona']);
    });
  });

  describe('handing over and leaving', () => {
    it('the only admin hands over, then may leave', async () => {
      expect((await hari.post(`/channels/${gid}/leave`)).status).toBe(409);
      expect((await mona.post(`/channels/${gid}/handover`, { userId: ravi.id })).status).toBe(403);
      expect((await hari.post(`/channels/${gid}/handover`, { userId: hari.id })).status).toBe(400);
      expect((await hari.post(`/channels/${gid}/handover`, { userId: mona.id })).status).toBe(200);
      expect(await adminNames()).toEqual(['Mona']);
      expect((await hari.del(`/channels/${gid}`)).status).toBe(403); // no longer theirs
      expect((await hari.post(`/channels/${gid}/leave`)).status).toBe(200);
      expect(await row(hari)).toBeUndefined();
    });

    it('two admins leaving at the same moment never leave the group without one', async () => {
      await makeAdmin(hari, mona);
      const codes = (await Promise.all([hari.post(`/channels/${gid}/leave`), mona.post(`/channels/${gid}/leave`)])).map((r) => r.status).sort();
      expect(codes).toEqual([200, 409]);
      expect(await adminNames()).toHaveLength(1);
    });

    it('an ordinary member just leaves', async () => {
      expect((await mona.post(`/channels/${gid}/leave`)).status).toBe(200);
    });
  });

  describe('who may post and edit', () => {
    it('only group admins (and the company admin) post when it is set so — any way of sending; reading goes on', async () => {
      const first = (await say(mona, 'before')).body.message;
      expect((await mona.patch(`/channels/${gid}`, { whoPosts: 'admins' })).status).toBe(403);
      expect((await hari.patch(`/channels/${gid}`, { whoPosts: 'admins' })).status).toBe(200);

      expect((await say(mona)).status).toBe(403);
      expect((await mona.post(`/channels/${gid}/messages`, { text: 'reply', threadRoot: first.id })).status).toBe(403);
      expect((await mona.post(`/channels/${gid}/polls`, { question: 'Lunch?', options: ['Yes', 'No'] })).status).toBe(403);
      expect((await mona.post(`/messages/${first.id}/forward`, { channelId: gid })).status).toBe(403);
      expect((await mona.post(`/channels/${gid}/uploads`, { files: [{ name: 'a.png', type: 'image/png', size: 10 }] })).status).toBe(403);
      expect((await row(mona)).canPost).toBe(false);
      expect(await row(mona)).toMatchObject({ canRunGroup: false });
      expect((await mona.get(`/channels/${gid}/messages`)).status).toBe(200);

      expect((await say(hari)).status).toBe(201);
      expect((await say(boss)).status).toBe(201);
      await hari.patch(`/channels/${gid}`, { whoPosts: 'everyone' });
      expect((await say(mona)).status).toBe(201);
    });

    it('members may change the name and description only when the group allows it — never the settings or people', async () => {
      expect((await row(mona)).canEditDetails).toBe(false);
      await hari.patch(`/channels/${gid}`, { whoEdits: 'everyone' });
      expect((await row(mona)).canEditDetails).toBe(true);
      expect((await mona.patch(`/channels/${gid}`, { name: 'renamed-by-mona' })).status).toBe(200);
      expect((await mona.patch(`/channels/${gid}`, { whoPosts: 'admins' })).status).toBe(403);
      expect((await mona.patch(`/channels/${gid}`, { name: 'ok-name', whoEdits: 'admins' })).status).toBe(403);
      expect((await mona.del(`/channels/${gid}/members/${ravi.id}`)).status).toBe(403);
    });

    it('refuses an unknown setting', async () => {
      expect((await hari.patch(`/channels/${gid}`, { whoPosts: 'nobody' })).status).toBe(400);
    });
  });

  describe('deleting and restoring', () => {
    it('the company admin brings a deleted group back with its people and messages', async () => {
      await say(mona, 'keep me');
      expect((await hari.del(`/channels/${gid}`)).status).toBe(200);
      expect((await mona.get(`/channels/${gid}/messages`)).status).toBe(404);
      const list = (await boss.get('/groups/deleted')).body.groups;
      expect(list).toEqual([expect.objectContaining({ id: gid, name: 'leads', memberCount: 3, deletedBy: 'Hari' })]);
      expect((await hari.get('/groups/deleted')).status).toBe(403);
      expect((await hari.post(`/groups/${gid}/restore`)).status).toBe(403);
      expect((await boss.post(`/groups/${gid}/restore`)).body.channel.name).toBe('leads');
      expect((await mona.get(`/channels/${gid}/messages`)).body.messages.map((m) => m.text)).toEqual(['keep me']);
      expect((await boss.post(`/groups/${gid}/restore`)).status).toBe(404); // already back
    });

    it('if the name was used again meanwhile, the restored group gets a number', async () => {
      await hari.del(`/channels/${gid}`);
      await hari.post('/channels', { name: 'leads' });
      expect((await boss.post(`/groups/${gid}/restore`)).body.channel.name).toBe('leads-2');
    });
  });

  it('automatic spaces cannot be deleted, handed over or left, and only the company admin may change them', async () => {
    const team = (await boss.get('/channels')).body.channels.find((c) => c.key === 'team:sales');
    expect(team).toMatchObject({ canEditDetails: true, canManageMembers: true, canRunGroup: true, canLeave: false, canPost: true });
    expect((await hari.get('/channels')).body.channels.find((c) => c.key === 'team:sales'))
      .toMatchObject({ canEditDetails: false, canManageMembers: false, canRunGroup: false, canLeave: false, canPost: true });
    expect((await boss.post(`/channels/${team.id}/handover`, { userId: hari.id })).status).toBe(400);
    expect((await boss.del(`/channels/${team.id}`)).status).toBe(400);
  });

  describe('names', () => {
    it('are kept as typed, and are unique whatever their capitals, spaces and dashes', async () => {
      const made = await hari.post('/channels', { name: '  #Senior   Teams ' });
      expect(made.body.channel.name).toBe('Senior Teams');
      for (const name of ['senior-teams', 'SENIOR TEAMS', 'Senior_Teams', 'Company', 'team report', 'Team-Report', 'GTM']) {
        expect((await hari.post('/channels', { name })).status).toBe(409);
      }
      expect((await hari.post('/channels', { name: 'Senior Teams (2026)' })).status).toBe(201);
      expect((await hari.post('/channels', { name: '- -' })).status).toBe(400);
    });

    it('a group can take its own name in another style; others stay as they are', async () => {
      const res = await hari.patch(`/channels/${gid}`, { name: 'Leads' });
      expect(res.body.channel.name).toBe('Leads');
      expect((await hari.patch(`/channels/${gid}`, { description: 'Weekly' })).body.channel.name).toBe('Leads');
    });
  });
});
