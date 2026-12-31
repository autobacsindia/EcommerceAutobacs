/**
 * Whoever runs a group (the company admin, or one of its group admins) may
 * delete any person's message in it, however old (owner, 2026-12-31).
 * Weighted toward who may NOT, and toward the words staying readable somewhere.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import ChatMessage from '../models/ChatMessage.js';
import { postSystemMessage, CHAT_EDIT_WINDOW_MS } from '../services/chatService.js';
import { onChatEvent } from '../services/chatEvents.js';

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
  return { id: String(user._id), get: (url) => agent.get(`${BASE}/chat${url}`), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') };
}
const staff = (team, isHead = false) => ({ team, isHead, active: true });
const until = async (check) => { for (let i = 0; i < 40; i += 1) { if (await check()) return; await new Promise((r) => { setTimeout(r, 25); }); } throw new Error('timed out'); };

describe('Team chat — deleting other people’s messages in a group', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let boss, hari, mona, ravi, olu, group;
  const send = async (who, text, extra = {}, channel = group) => {
    const res = await who.post(`/channels/${channel}/messages`, { text, ...extra });
    expect(res.status).toBe(201);
    return res.body.message.id;
  };
  const remove = async (who, id) => (await who.del(`/messages/${id}`)).status;
  const find = async (who, id, channel = group) => (await who.get(`/channels/${channel}/messages`)).body.messages.find((m) => m.id === id);
  const age = (id) => ChatMessage.collection.updateOne(
    { _id: ChatMessage.castObject({ _id: id })._id },
    { $set: { createdAt: new Date(Date.now() - CHAT_EDIT_WINDOW_MS - 86_400_000) } },
  );

  beforeEach(async () => {
    boss = await person('Boss', 'admin');
    hari = await person('Hari', 'staff', staff('sales', true)); // makes the group, so its group admin
    mona = await person('Mona', 'staff', staff('sales'));
    ravi = await person('Ravi', 'staff', staff('accounts'));
    olu = await person('Olu', 'staff', staff('operations', true));
    group = (await hari.post('/channels', { name: 'Launch', memberIds: [mona.id, ravi.id] })).body.channel.id;
  });

  it.each([['a group admin', () => hari], ['the company admin', () => boss]])('%s can, even long after it was sent', async (_l, who) => {
    const id = await send(ravi, 'customer number 98470');
    await age(id);
    expect(await remove(who(), id)).toBe(200);
    expect(await find(mona, id)).toMatchObject({ deleted: true, deletedByAdmin: true, text: '' });
    expect(await remove(who(), id)).toBe(200); // twice is still a success
  });

  it('a member and a moderator cannot, nor someone outside, nor a former group admin', async () => {
    const id = await send(ravi, 'stays');
    await hari.put(`/channels/${group}/moderators/${mona.id}`, { on: true });
    expect(await remove(mona, id)).toBe(403);
    expect(await remove(olu, id)).toBe(404);
    await hari.put(`/channels/${group}/admins/${mona.id}`, { on: true });
    await hari.put(`/channels/${group}/admins/${mona.id}`, { on: false });
    expect(await remove(mona, id)).toBe(403);
    expect(await find(ravi, id)).toMatchObject({ deleted: false, text: 'stays' });
  });

  it('running one group gives nothing in another', async () => {
    const other = (await olu.post('/channels', { name: 'Stores', memberIds: [hari.id, ravi.id] })).body.channel.id;
    const id = await send(ravi, 'elsewhere', {}, other);
    expect(await remove(hari, id)).toBe(403);
  });

  it('never in a direct message, not even for the company admin', async () => {
    const dm = (await boss.post('/dm', { userId: ravi.id })).body.channel.id;
    expect(await remove(boss, await send(ravi, 'private', {}, dm))).toBe(403);
    const theirs = (await ravi.post('/dm', { userId: mona.id })).body.channel.id;
    expect(await remove(boss, await send(ravi, 'private too', {}, theirs))).toBe(404);
  });

  it('never an automatic update, and never editing someone’s words', async () => {
    const posted = await postSystemMessage('company', 'Order paid');
    expect(await remove(boss, posted.id)).toBe(403);
    const id = await send(ravi, 'my words');
    expect((await hari.patch(`/messages/${id}`, { text: 'changed' })).status).toBe(403);
    expect((await boss.patch(`/messages/${id}`, { text: 'changed' })).status).toBe(403);
  });

  it('taking back your own does not read as removed by an admin', async () => {
    const mine = await send(ravi, 'oops');
    expect(await remove(ravi, mine)).toBe(200);
    const admins = await send(hari, 'old notice');
    await age(admins);
    expect(await remove(hari, admins)).toBe(200);
    for (const id of [mine, admins]) expect((await find(mona, id)).deletedByAdmin).toBeUndefined();
    expect(await AuditLog.countDocuments({ 'details.change': 'message_removed' })).toBe(0);
  });

  it('the words go from quotes and the live event; only the company admin still reads them, and who removed it', async () => {
    const id = await send(ravi, 'secret 98470');
    const reply = await send(mona, 'noted', { quoteId: id });
    const events = [];
    const off = onChatEvent((e) => events.push(e));
    await remove(hari, id);
    await until(() => events.some((e) => e.type === 'message_deleted'));
    off?.();
    expect(events.find((e) => e.type === 'message_deleted')).toMatchObject({ messageId: id, byAdmin: true });
    expect(JSON.stringify(events)).not.toContain('98470');
    expect((await find(mona, reply)).quote).toMatchObject({ deleted: true, preview: '' });
    const forStaff = await find(ravi, id);
    expect(forStaff.text).toBe('');
    expect(forStaff.deletedBy).toBeUndefined();
    expect(await find(boss, id)).toMatchObject({ text: 'secret 98470', deletedByAdmin: true, deletedBy: hari.id });
  });

  it('is in the change history with whose message it was, never what it said', async () => {
    const id = await send(ravi, 'secret 98470');
    await remove(hari, id); await remove(hari, id);
    await until(async () => (await AuditLog.countDocuments({ 'details.change': 'message_removed' })) > 0);
    const rows = await AuditLog.find({ 'details.change': 'message_removed' }).lean();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('98470');
    const { entries } = (await hari.get(`/channels/${group}/history`)).body;
    expect(entries[0]).toMatchObject({ by: 'Hari', text: 'deleted a message from Ravi' });
  });
});
