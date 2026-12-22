/**
 * RV Chats (Mobile/rv-chats) — the staff chat phone app — on the server side.
 *
 * What must hold:
 *   - `X-Client: rv-chats` signs in exactly like the Team app: the token pair in
 *     the body, no auth cookies, and Bearer works on the chat API. Customers
 *     still get 403 on every chat route, phone or not.
 *   - PUT/DELETE /chat/push-token: a valid Expo token is saved for the caller;
 *     a token re-registered by someone else MOVES to them (shared phone);
 *     sign-out removes only the caller's own row; junk is a 400.
 *   - A new message pops up on the phones of everyone who can read it except
 *     the sender, following each person's "All / @mentions only / Off" setting,
 *     with the conversation (and thread) in `data` so a tap opens it.
 *   - Works with NO browser-push keys set (phones do not need VAPID).
 *   - Expo saying DeviceNotRegistered removes that phone at once; the daily
 *     clean-up removes phones not seen for 60 days; at most 5 phones per person.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;

const pushed = [];
let goneTokens = new Set();
jest.unstable_mockModule('../services/hr/notify/expoPush.js', () => ({
  EXPO_TOKEN_RE: /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/,
  EXPO_PUSH_URL: 'https://exp.host/--/api/v2/push/send',
  ExpoTransportError: class extends Error {},
  getExpoReceipts: async () => ({}),
  sendExpoPush: async (messages) => {
    pushed.push(...messages);
    return messages.map((m) => (goneTokens.has(m.to) ? { ok: false, gone: true } : { ok: true, id: 't' }));
  },
}));
const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: ChatPushDevice } = await import('../models/ChatPushDevice.js');
const { MAX_DEVICES_PER_USER } = await import('../services/chatPhonePush.js');

const PW = 'SecurePass123!';
const APP = { 'X-Client': 'rv-chats' };
const B = '/api/v1';
const token = (k) => `ExponentPushToken[${k.padEnd(22, 'x')}]`;
const cookieNames = (res) => (res.headers['set-cookie'] || []).map((c) => c.split('=')[0]);
const settle = async () => { for (let i = 0; i < 40 && !pushed.length; i += 1) await new Promise((r) => setTimeout(r, 25)); await new Promise((r) => setTimeout(r, 60)); };

let n = 0;
async function person(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const res = await request(server).post(`${B}/auth/login`).set(APP).send({ email, password: PW });
  expect(res.status).toBe(200);
  const h = { ...APP, Authorization: `Bearer ${res.body.accessToken}` };
  return {
    user, id: String(user._id), login: res,
    get: (u) => request(server).get(`${B}${u}`).set(h),
    post: (u, body = {}) => request(server).post(`${B}${u}`).set(h).send(body),
    put: (u, body = {}) => request(server).put(`${B}${u}`).set(h).send(body),
    del: (u, body = {}) => request(server).delete(`${B}${u}`).set(h).send(body),
  };
}
const staff = (team) => ({ team, isHead: false, active: true });
let cid = 0;
const say = async (who, channelId, body) => {
  const res = await who.post(`/chat/channels/${channelId}/messages`, { clientId: `rvchats-${++cid}-test`, ...body });
  expect(res.status).toBe(201);
  return res.body.message;
};

beforeAll(async () => { await dbHandler.connect(); await ChatPushDevice.init(); });
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(() => { pushed.length = 0; goneTokens = new Set(); });
afterEach(async () => { await dbHandler.clearDatabase(); });

describe('RV Chats sign-in', () => {
  test('"Make a task" on a message: the chat login works on the staff Tasks API, a retry is one task, and customers are refused', async () => {
    const anu = await person('Anu', 'staff', staff('procurement'));
    const ravi = await person('Ravi', 'staff', staff('sales'));
    expect((await anu.get('/staff/tasks/rules')).body.rules.maxDays).toBeTruthy();
    expect((await anu.get('/staff/tasks/assignees')).body.people.map((p) => p.id)).toContain(ravi.id);
    const form = { title: 'Pack order 512', description: 'Pack order 512\n- lamps', priority: 'normal', dueOn: null, assigneeIds: [ravi.id], clientId: 'chat-task-0001' };
    const first = await anu.post('/staff/tasks', form);
    expect(first.status).toBe(201);
    expect(first.body.task.code).toMatch(/^T-\d+$/);
    const again = await anu.post('/staff/tasks', form); // the first answer was lost
    expect(again.status).toBe(200);
    expect(again.body.task.id).toBe(first.body.task.id);

    const buyer = await person('Buyer', 'customer');
    expect((await buyer.post('/staff/tasks', { ...form, clientId: 'chat-task-0002' })).status).toBe(403);
  });

  test('X-Client: rv-chats → token pair in the body, no auth cookies, Bearer reads chat', async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    expect(priya.login.body).toMatchObject({ tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(cookieNames(priya.login)).not.toContain('accessToken');
    expect(cookieNames(priya.login)).not.toContain('refreshToken');
    const res = await priya.get('/chat/channels');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.channels)).toBe(true);
  });

  test('a customer signing in through the app still cannot use chat', async () => {
    const cust = await person('Cust', 'customer');
    expect((await cust.get('/chat/channels')).status).toBe(403);
    expect((await cust.put('/chat/push-token', { token: token('cust'), platform: 'android' })).status).toBe(403);
  });

  test('no token → refused, never 200', async () => {
    // A write with no Bearer and no cookie is stopped by CSRF (403) before auth (401).
    const res = await request(server).put(`${B}/chat/push-token`).set(APP).send({ token: token('x'), platform: 'ios' });
    expect([401, 403]).toContain(res.status);
    expect((await request(server).get(`${B}/chat/channels`).set(APP)).status).toBe(401);
  });
});

describe('PUT / DELETE /chat/push-token', () => {
  test('saves, rejects junk, moves a shared phone, and sign-out removes only your own', async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    const sana = await person('Sana', 'staff', staff('sales'));

    expect((await priya.put('/chat/push-token', { token: 'nope', platform: 'android' })).status).toBe(400);
    expect((await priya.put('/chat/push-token', { token: token('p1'), platform: 'windows' })).status).toBe(400);

    const ok = await priya.put('/chat/push-token', { token: token('p1'), platform: 'android' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ success: true, registered: true });
    // Same launch twice: one row.
    await priya.put('/chat/push-token', { token: token('p1'), platform: 'android' });
    expect(await ChatPushDevice.countDocuments({})).toBe(1);

    // Sana signs in on Priya's phone: the token is hers now.
    await sana.put('/chat/push-token', { token: token('p1'), platform: 'android' });
    const row = await ChatPushDevice.findOne({ token: token('p1') }).lean();
    expect(String(row.user)).toBe(sana.id);

    // Priya signing out elsewhere cannot remove Sana's phone.
    await priya.del('/chat/push-token', { token: token('p1') });
    expect(await ChatPushDevice.countDocuments({})).toBe(1);
    const out = await sana.del('/chat/push-token', { token: token('p1') });
    expect(out.body).toMatchObject({ registered: false });
    expect(await ChatPushDevice.countDocuments({})).toBe(0);
    expect((await sana.del('/chat/push-token', { token: 'junk' })).status).toBe(400);
  });

  test(`keeps at most ${MAX_DEVICES_PER_USER} phones per person (oldest dropped)`, async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    for (let i = 0; i < MAX_DEVICES_PER_USER + 2; i += 1) {
      await priya.put('/chat/push-token', { token: token(`dev${i}`), platform: 'ios' });
      await new Promise((r) => setTimeout(r, 5));
    }
    const left = (await ChatPushDevice.find({ user: priya.user._id }).lean()).map((d) => d.token);
    expect(left).toHaveLength(MAX_DEVICES_PER_USER);
    expect(left).not.toContain(token('dev0'));
    expect(left).toContain(token(`dev${MAX_DEVICES_PER_USER + 1}`));
  });
});

describe('phone pop-ups for new messages', () => {
  let priya; let pavan; let sana; let team;
  beforeEach(async () => {
    priya = await person('Priya', 'staff', staff('procurement'));
    pavan = await person('Pavan', 'staff', staff('procurement'));
    sana = await person('Sana', 'staff', staff('sales'));
    for (const [p, k] of [[priya, 'priya'], [pavan, 'pavan'], [sana, 'sana']]) {
      await p.put('/chat/push-token', { token: token(k), platform: 'android' });
    }
    team = (await priya.get('/chat/channels')).body.channels.find((c) => c.key === 'team:procurement');
    pushed.length = 0;
  });

  test('a team message reaches team-mates only — not the sender, not other teams — with no VAPID keys', async () => {
    await say(priya, team.id, { text: 'Stock check at 4' });
    await settle();
    expect(pushed.map((m) => m.to)).toEqual([token('pavan')]);
    expect(pushed[0]).toMatchObject({
      title: expect.stringContaining('Priya'), body: 'Stock check at 4', channelId: 'chat',
      data: { type: 'chat', channelId: team.id },
    });
  });

  test('a DM pops up for the other person with the conversation to open', async () => {
    const dm = (await priya.post('/chat/dm', { userId: sana.id })).body.channel;
    await say(priya, dm.id, { text: 'hi Sana' });
    await settle();
    expect(pushed.map((m) => m.to)).toEqual([token('sana')]);
    const sent = (await sana.get(`/chat/channels/${dm.id}/messages`)).body.messages.at(-1);
    // The message id lets a tap scroll to the exact message.
    expect(pushed[0].data).toEqual({ type: 'chat', channelId: dm.id, messageId: sent.id, reason: 'message' });
    expect(pushed[0]).toMatchObject({ title: 'Priya', channelId: 'chat' });
  });

  test('the same send retried (same clientId) pops up once', async () => {
    const dm = (await priya.post('/chat/dm', { userId: sana.id })).body.channel;
    const body = { clientId: 'retry-once-test-1', text: 'only once' };
    expect((await priya.post(`/chat/channels/${dm.id}/messages`, body)).status).toBe(201);
    await settle();
    const again = await priya.post(`/chat/channels/${dm.id}/messages`, body);
    expect([200, 201]).toContain(again.status);
    await settle();
    expect(pushed.map((m) => m.to)).toEqual([token('sana')]);
  });

  test('a mention says so in the title and uses the mentions channel', async () => {
    const m = await say(priya, team.id, { text: '@Pavan can you check?', mentions: [pavan.id] });
    await settle();
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      to: token('pavan'), title: 'Priya mentioned you · Procurement', channelId: 'mentions',
      data: { type: 'chat', channelId: team.id, messageId: m.id, reason: 'mention' },
    });
  });

  test('a quoted reply reaches its author even on "@mentions only", as "replied to you"', async () => {
    const mine = await say(pavan, team.id, { text: 'Is the Bosch order in?' });
    await pavan.put(`/chat/channels/${team.id}/notify`, { notify: 'mentions' });
    await settle();
    pushed.length = 0;
    await say(priya, team.id, { text: 'Yes, arrived today', quoteId: mine.id });
    await settle();
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      to: token('pavan'), title: 'Priya replied to you · Procurement', channelId: 'mentions', data: { reason: 'reply' },
    });
  });

  test('a thread reply reaches the thread\'s author on "@mentions only"', async () => {
    const root = await say(pavan, team.id, { text: 'Thread root' });
    await pavan.put(`/chat/channels/${team.id}/notify`, { notify: 'mentions' });
    await settle();
    pushed.length = 0;
    await say(priya, team.id, { text: 'In the thread', threadRoot: root.id });
    await settle();
    expect(pushed.map((m) => m.to)).toEqual([token('pavan')]);
    expect(pushed[0].data).toMatchObject({ threadRoot: root.id, reason: 'reply' });
  });

  test('"Off" still wins over a reply', async () => {
    const mine = await say(pavan, team.id, { text: 'question' });
    await pavan.put(`/chat/channels/${team.id}/notify`, { notify: 'off' });
    await settle();
    pushed.length = 0;
    await say(priya, team.id, { text: 'answer', quoteId: mine.id });
    await settle();
    expect(pushed).toHaveLength(0);
  });

  test('a thread reply carries the thread to open', async () => {
    const root = await say(priya, team.id, { text: 'root' });
    await settle();
    pushed.length = 0;
    await say(priya, team.id, { text: 'reply', threadRoot: root.id });
    await settle();
    expect(pushed.length).toBeGreaterThan(0);
    expect(pushed[0].data).toMatchObject({ channelId: team.id, threadRoot: root.id });
  });

  test('"Off" silences the phone; "@mentions only" pops up only when mentioned', async () => {
    expect((await pavan.put(`/chat/channels/${team.id}/notify`, { notify: 'off' })).status).toBe(200);
    await say(priya, team.id, { text: 'quiet please' });
    await settle();
    expect(pushed).toHaveLength(0);

    await pavan.put(`/chat/channels/${team.id}/notify`, { notify: 'mentions' });
    await say(priya, team.id, { text: 'no mention' });
    await settle();
    expect(pushed).toHaveLength(0);
    await say(priya, team.id, { text: '@Pavan look', mentions: [pavan.id] });
    await settle();
    expect(pushed.map((m) => m.to)).toEqual([token('pavan')]);
  });

  test('a phone Expo says is gone is removed at once', async () => {
    goneTokens = new Set([token('pavan')]);
    await say(priya, team.id, { text: 'ping' });
    await settle();
    expect(await ChatPushDevice.countDocuments({ token: token('pavan') })).toBe(0);
    expect(await ChatPushDevice.countDocuments({ token: token('priya') })).toBe(1);
  });

  test('nobody registered → nothing is sent', async () => {
    await ChatPushDevice.deleteMany({});
    await say(priya, team.id, { text: 'hello' });
    await settle();
    expect(pushed).toHaveLength(0);
  });
});

describe('Pause notifications on a phone', () => {
  test('a paused phone gets no chat pop-up until the pause ends; resuming brings them back; calls are not paused', async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    const sana = await person('Sana', 'staff', staff('sales'));
    await sana.put('/chat/push-token', { token: token('sana'), platform: 'android' });
    const dm = (await priya.post('/chat/dm', { userId: sana.id })).body.channel;

    const until = new Date(Date.now() + 60 * 60_000).toISOString();
    const paused = await sana.put('/chat/push-token/pause', { token: token('sana'), until });
    expect(paused.status).toBe(200);
    expect(paused.body.pausedUntil).toBe(until);
    expect((await sana.get(`/chat/push-token/pause?token=${encodeURIComponent(token('sana'))}`)).body.pausedUntil).toBe(until);

    pushed.length = 0;
    await say(priya, dm.id, { text: 'are you there?' });
    await settle();
    expect(pushed).toHaveLength(0);

    // A call still rings a paused phone (sendToPhones with category 'call').
    const { sendToPhones } = await import('../services/chatPhonePush.js');
    await sendToPhones([{ userId: sana.id, data: { type: 'call' } }], { title: 'Priya is calling', body: '', category: 'call' });
    expect(pushed.map((m) => m.to)).toEqual([token('sana')]);

    pushed.length = 0;
    expect((await sana.put('/chat/push-token/pause', { token: token('sana'), until: null })).body.pausedUntil).toBeNull();
    await say(priya, dm.id, { text: 'now?' });
    await settle();
    expect(pushed.map((m) => m.to)).toEqual([token('sana')]);
  });

  test('refuses a pause in the past, longer than a week, or on someone else\'s phone', async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    const sana = await person('Sana', 'staff', staff('sales'));
    await sana.put('/chat/push-token', { token: token('sana'), platform: 'android' });
    const past = new Date(Date.now() - 1000).toISOString();
    const tooLong = new Date(Date.now() + 8 * 86_400_000).toISOString();
    expect((await sana.put('/chat/push-token/pause', { token: token('sana'), until: past })).status).toBe(400);
    expect((await sana.put('/chat/push-token/pause', { token: token('sana'), until: tooLong })).status).toBe(400);
    expect((await sana.put('/chat/push-token/pause', { token: 'junk', until: null })).status).toBe(400);
    const theirs = await priya.put('/chat/push-token/pause', { token: token('sana'), until: new Date(Date.now() + 60_000).toISOString() });
    expect(theirs.status).toBe(404);
    expect((await ChatPushDevice.findOne({ token: token('sana') }).lean()).pausedUntil).toBeNull();
  });
});

describe('chats list: how far the others have read (✓✓)', () => {
  test('a direct message carries the other person\'s read position; a space carries none', async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    const sana = await person('Sana', 'staff', staff('sales'));
    const dm = (await priya.post('/chat/dm', { userId: sana.id })).body.channel;
    const m = await say(priya, dm.id, { text: 'seen?' });
    const before = (await priya.get('/chat/channels')).body.channels;
    expect(before.find((c) => c.id === dm.id).othersReadSeq).toBe(0);
    expect(before.find((c) => c.kind === 'space').othersReadSeq).toBeNull();

    expect((await sana.post(`/chat/channels/${dm.id}/read`, { seq: m.seq })).status).toBe(200);
    const after = (await priya.get('/chat/channels')).body.channels;
    expect(after.find((c) => c.id === dm.id).othersReadSeq).toBe(m.seq);
  });

  test('a group shows the LOWEST position — seen means seen by everyone', async () => {
    const priya = await person('Priya', 'staff', staff('sales'));
    const sana = await person('Sana', 'staff', staff('sales'));
    const ravi = await person('Ravi', 'staff', staff('sales'));
    const grp = (await priya.post('/chat/dm', { userIds: [sana.id, ravi.id] })).body.channel;
    const m = await say(priya, grp.id, { text: 'all read?' });
    await sana.post(`/chat/channels/${grp.id}/read`, { seq: m.seq });
    expect((await priya.get('/chat/channels')).body.channels.find((c) => c.id === grp.id).othersReadSeq).toBe(0);
    await ravi.post(`/chat/channels/${grp.id}/read`, { seq: m.seq });
    expect((await priya.get('/chat/channels')).body.channels.find((c) => c.id === grp.id).othersReadSeq).toBe(m.seq);
  });
});

describe('daily clean-up', () => {
  test('removes phones not seen for 60 days, keeps the rest', async () => {
    const u = new mongoose.Types.ObjectId();
    await ChatPushDevice.create({ user: u, token: token('fresh'), platform: 'ios' });
    await ChatPushDevice.collection.insertOne({ user: u, token: token('stale'), platform: 'ios', createdAt: new Date(0), updatedAt: new Date(Date.now() - 61 * 864e5) });
    const res = await cronService.runPushCleanupOnce();
    expect(res.chatRemoved).toBe(1);
    expect((await ChatPushDevice.find({}).lean()).map((d) => d.token)).toEqual([token('fresh')]);
  });
});

describe('index script', () => {
  test('builds both indexes once, then reports them as there (dry run builds nothing)', async () => {
    const { buildIndexes } = await import('../scripts/create-chat-push-indexes.js');
    await ChatPushDevice.collection.dropIndexes().catch(() => {});
    const dry = await buildIndexes({ apply: false, log: () => {} });
    expect(dry.map(([, s]) => s)).toEqual(['would build', 'would build']);
    const built = await buildIndexes({ apply: true, log: () => {} });
    expect(built.map(([, s]) => s)).toEqual(['built', 'built']);
    const again = await buildIndexes({ apply: true, log: () => {} });
    expect(again.map(([, s]) => s)).toEqual(['already there', 'already there']);
  });
});
