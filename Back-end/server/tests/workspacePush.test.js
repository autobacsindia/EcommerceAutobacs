/**
 * RV Workspace (Mobile/rv-workspace) phone notifications, server side.
 *
 * What must hold:
 *   - PUT/DELETE /staff/workspace/push-token: a valid Expo token is saved for the
 *     caller; re-registered by someone else it MOVES (shared phone); sign-out
 *     removes only your own; junk is a 400; a customer is refused; no login → never 200.
 *   - A task given to someone writes ONE notification-centre line and ONE push,
 *     with the task's app path in `data`, the unread badge, the Android channel.
 *     The same event again (retry) writes and pushes nothing.
 *   - @mention → its own line ("mentioned you"), never also "commented".
 *   - A muted group still lands in the centre but is not pushed.
 *   - The older Team app hears about a task only for people with NO Workspace phone.
 *   - Reading a line (one, or all up to the newest shown) also reads the panel's
 *     Inbox line; a line arriving after "upTo" stays unread; others' lines are 404.
 *   - Follow-up alerts: a `remind` is a line only; `due` pushes; replay pushes nothing.
 *   - Expo DeviceNotRegistered removes the phone; daily clean-up removes stale phones.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const pushed = [];
let goneTokens = new Set();
const teamAppCalls = [];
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
const realHrNotify = await import('../services/hr/notify/index.js');
jest.unstable_mockModule('../services/hr/notify/index.js', () => ({
  ...realHrNotify,
  notifyTaskInbox: async (rows) => { teamAppCalls.push(rows); return { queued: 0 }; },
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: WorkspacePushDevice } = await import('../models/WorkspacePushDevice.js');
const { default: WorkspaceNotification } = await import('../models/WorkspaceNotification.js');
const { default: WorkspacePushPref } = await import('../models/WorkspacePushPref.js');
const { default: StaffTaskInbox } = await import('../models/StaffTaskInbox.js');
const ws = await import('../services/workspacePush/index.js');
const { describe: describeKind, pathFor } = await import('../services/workspacePush/kinds.js');
const { workspaceRows } = await import('../services/followUp/workspaceChannel.js');

const PW = 'SecurePass123!';
const APP = { 'X-Client': 'rv-workspace' };
const B = '/api/v1';
const token = (k) => `ExponentPushToken[${k.padEnd(22, 'x')}]`;
const settle = async (min = 1) => {
  for (let i = 0; i < 40 && pushed.length < min; i += 1) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 80));
};

let n = 0;
async function person(name, role = 'staff', staff = { team: 'operations', isHead: false, active: true }) {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff: role === 'customer' ? undefined : staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const res = await request(server).post(`${B}/auth/login`).set(APP).send({ email, password: PW });
  expect(res.status).toBe(200);
  const h = { ...APP, Authorization: `Bearer ${res.body.accessToken}` };
  return {
    user, id: String(user._id),
    get: (u) => request(server).get(`${B}${u}`).set(h),
    post: (u, body = {}) => request(server).post(`${B}${u}`).set(h).send(body),
    put: (u, body = {}) => request(server).put(`${B}${u}`).set(h).send(body),
    patch: (u, body = {}) => request(server).patch(`${B}${u}`).set(h).send(body),
    del: (u, body = {}) => request(server).delete(`${B}${u}`).set(h).send(body),
  };
}

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([WorkspacePushDevice.init(), WorkspaceNotification.init(), WorkspacePushPref.init(), StaffTaskInbox.init()]);
});
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(() => { pushed.length = 0; goneTokens = new Set(); teamAppCalls.length = 0; });
afterEach(async () => { await dbHandler.clearDatabase(); });

describe('PUT / DELETE /staff/workspace/push-token', () => {
  test('saves, rejects junk, moves a shared phone, sign-out removes only your own', async () => {
    const ravi = await person('Ravi');
    const asha = await person('Asha');
    expect((await ravi.put('/staff/workspace/push-token', { token: 'nope', platform: 'android' })).status).toBe(400);
    expect((await ravi.put('/staff/workspace/push-token', { token: token('r1'), platform: 'windows' })).status).toBe(400);

    const ok = await ravi.put('/staff/workspace/push-token', { token: token('r1'), platform: 'android' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ success: true, registered: true });
    await ravi.put('/staff/workspace/push-token', { token: token('r1'), platform: 'android' });
    expect(await WorkspacePushDevice.countDocuments({})).toBe(1);

    await asha.put('/staff/workspace/push-token', { token: token('r1'), platform: 'android' });
    expect(String((await WorkspacePushDevice.findOne({}).lean()).user)).toBe(asha.id);

    await ravi.del('/staff/workspace/push-token', { token: token('r1') });
    expect(await WorkspacePushDevice.countDocuments({})).toBe(1);
    await asha.del('/staff/workspace/push-token', { token: token('r1') });
    expect(await WorkspacePushDevice.countDocuments({})).toBe(0);
  });

  test('keeps at most MAX_DEVICES_PER_USER phones per person', async () => {
    const ravi = await person('Ravi');
    for (let i = 0; i < ws.MAX_DEVICES_PER_USER + 2; i += 1) {
      await ravi.put('/staff/workspace/push-token', { token: token(`r${i}`), platform: 'ios' });
    }
    expect(await WorkspacePushDevice.countDocuments({ user: ravi.user._id })).toBe(ws.MAX_DEVICES_PER_USER);
  });

  test('a customer is refused; no login is never 200', async () => {
    const cust = await person('Cust', 'customer');
    expect((await cust.get('/staff/workspace/notifications')).status).toBe(403);
    expect((await request(server).get(`${B}/staff/workspace/notifications`).set(APP)).status).toBe(401);
    const res = await request(server).put(`${B}/staff/workspace/push-token`).set(APP).send({ token: token('x'), platform: 'ios' });
    expect([401, 403]).toContain(res.status);
  });
});

describe('task events → one line and one push', () => {
  test('a task given: line + push with path, badge, channel; Team app skipped for Workspace users', async () => {
    const giver = await person('Giver');
    const ravi = await person('Ravi');
    const asha = await person('Asha'); // no Workspace phone
    await ravi.put('/staff/workspace/push-token', { token: token('ravi'), platform: 'ios' });

    const res = await giver.post('/staff/tasks', { title: 'Fit the dash cam', assigneeIds: [ravi.id, asha.id], dueOn: null });
    expect(res.status).toBe(201);
    const taskId = res.body.task.id;
    await settle();

    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      to: token('ravi'), title: 'Giver gave you a task', channelId: 'tasks', badge: 1,
      data: { kind: 'assigned', path: `/tasks/${taskId}` },
    });
    expect(pushed[0].body).toContain('Fit the dash cam');
    // Both get a centre line (Asha has none of the app yet but will see it when she installs).
    expect(await WorkspaceNotification.countDocuments({ kind: 'assigned' })).toBe(2);
    expect((await WorkspaceNotification.findOne({ user: ravi.user._id }).lean()).pushed).toBe(true);
    // The older Team app hears only about Asha.
    const teamUsers = teamAppCalls.flat().map((r) => String(r.user));
    expect(teamUsers).toContain(asha.id);
    expect(teamUsers).not.toContain(ravi.id);

    const list = await ravi.get('/staff/workspace/notifications');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ unread: 1, nextCursor: null });
    expect(list.body.items[0]).toMatchObject({ kind: 'assigned', group: 'assigned', read: false, path: `/tasks/${taskId}`, by: 'Giver' });
  });

  test('the same event again writes and pushes nothing (idempotent)', async () => {
    const ravi = await person('Ravi');
    await ravi.put('/staff/workspace/push-token', { token: token('ravi'), platform: 'android' });
    const row = { user: ravi.user._id, key: 't:abc:r2:assigned', kind: 'assigned', task: new mongoose.Types.ObjectId(), number: 7, title: 'X', byName: 'G' };
    const a = await ws.notifyWorkspace([row, row]);
    const b = await ws.notifyWorkspace([row]);
    expect(a).toMatchObject({ written: 1, pushed: 1 });
    expect(b).toMatchObject({ written: 0, pushed: 0 });
    expect(pushed).toHaveLength(1);
    expect(await WorkspaceNotification.countDocuments({})).toBe(1);
  });

  test('@mention gets "mentioned you", not also "commented"', async () => {
    const giver = await person('Giver');
    const ravi = await person('Ravi');
    await ravi.put('/staff/workspace/push-token', { token: token('ravi'), platform: 'android' });
    const t = (await giver.post('/staff/tasks', { title: 'Call customer', assigneeIds: [ravi.id] })).body.task;
    await settle();
    pushed.length = 0;
    const c = await giver.post(`/staff/tasks/${t.id}/comments`, { text: 'please check', mentions: [ravi.id], clientId: 'c-1-abcdefgh' });
    expect(c.status).toBe(201);
    await settle();
    expect(pushed.map((p) => p.data.kind)).toEqual(['mention']);
    expect(pushed[0]).toMatchObject({ title: 'Giver mentioned you', channelId: 'mentions' });
  });

  test('a muted group lands in the centre but is not pushed; settings validate', async () => {
    const ravi = await person('Ravi');
    await ravi.put('/staff/workspace/push-token', { token: token('ravi'), platform: 'android' });
    expect((await ravi.put('/staff/workspace/notification-settings', { muted: ['nope'] })).status).toBe(400);
    const set = await ravi.put('/staff/workspace/notification-settings', { muted: ['assigned', 'assigned'] });
    expect(set.status).toBe(200);
    expect(set.body.groups.find((g) => g.key === 'assigned').muted).toBe(true);
    expect(set.body.groups.find((g) => g.key === 'mentions').muted).toBe(false);

    const r = await ws.notifyWorkspace([{ user: ravi.user._id, key: 'k1', kind: 'assigned', task: new mongoose.Types.ObjectId(), number: 1, title: 'T' }]);
    expect(r).toMatchObject({ written: 1, pushed: 0 });
    expect(pushed).toHaveLength(0);
    expect(r.reached.has(ravi.id)).toBe(true);
  });
});

describe('the admin only hears what needs the admin', () => {
  test('team task traffic is a line only for an admin; approvals and @mentions still pop up; staff unchanged', async () => {
    const boss = await person('Boss', 'admin');
    const ravi = await person('Ravi');
    await boss.put('/staff/workspace/push-token', { token: token('boss'), platform: 'android' });
    await ravi.put('/staff/workspace/push-token', { token: token('ravi'), platform: 'android' });
    const task = new mongoose.Types.ObjectId();
    const row = (u, kind, i) => ({ user: u.user._id, key: `t:adm:${i}:${kind}`, kind, task, number: 9, title: 'Fit the dash cam', byName: 'Asha', text: 'x' });
    const quiet = ['assigned', 'comment', 'status', 'due_late', 'due_escalated', 'followup_due', 'soup_summary'];
    const loud = ['approval_requested', 'mention'];
    const r = await ws.notifyWorkspace([
      ...[...quiet, ...loud].map((k, i) => row(boss, k, i)),
      row(ravi, 'assigned', 99),
    ]);
    expect(r.written).toBe(quiet.length + loud.length + 1);
    const bossKinds = pushed.filter((m) => m.to === token('boss')).map((m) => m.data.kind).sort();
    expect(bossKinds).toEqual([...loud].sort());
    expect(pushed.filter((m) => m.to === token('ravi')).map((m) => m.data.kind)).toEqual(['assigned']);
    // Every line is still in the admin's list.
    expect(await WorkspaceNotification.countDocuments({ user: boss.user._id })).toBe(quiet.length + loud.length);
    // The admin still counts as reached, so the older Team app does not pop up instead.
    expect(r.reached.has(boss.id)).toBe(true);
  });
});

describe('reading', () => {
  test('read one / read all mirror to the panel Inbox; later lines stay unread; others are 404', async () => {
    const ravi = await person('Ravi');
    const asha = await person('Asha');
    const mk = (key) => ({ user: ravi.user._id, key, kind: 'comment', task: new mongoose.Types.ObjectId(), number: 3, title: 'T', byName: 'G', text: 'hi' });
    for (const key of ['k1', 'k2']) {
      await StaffTaskInbox.create({ user: ravi.user._id, key, kind: 'comment', task: new mongoose.Types.ObjectId(), number: 3, title: 'T' });
      await ws.notifyWorkspace([mk(key)]);
    }
    const page = (await ravi.get('/staff/workspace/notifications')).body;
    expect(page.unread).toBe(2);
    const [newest, older] = page.items;

    expect((await asha.patch(`/staff/workspace/notifications/${older.id}`, { read: true })).status).toBe(404);
    const one = await ravi.patch(`/staff/workspace/notifications/${older.id}`, { read: true });
    expect(one.body).toMatchObject({ read: true, unread: 1 });
    expect((await ravi.get('/staff/workspace/notifications/unread')).body).toMatchObject({ unread: 1 });
    expect((await StaffTaskInbox.findOne({ key: 'k1' }).lean()).state).toBe('read');

    await StaffTaskInbox.create({ user: ravi.user._id, key: 'k3', kind: 'comment', task: new mongoose.Types.ObjectId(), number: 3, title: 'T' });
    await ws.notifyWorkspace([mk('k3')]); // arrives after the screen loaded
    const all = await ravi.post('/staff/workspace/notifications/read-all', { upTo: newest.id });
    expect(all.body).toMatchObject({ marked: 1, unread: 1 });
    expect((await StaffTaskInbox.findOne({ key: 'k2' }).lean()).state).toBe('read');
    expect((await StaffTaskInbox.findOne({ key: 'k3' }).lean()).state).toBe('unread');
    expect((await ravi.get('/staff/workspace/notifications?state=unread')).body.items.map((i) => i.id)).toHaveLength(1);
  });

  test('pages are bounded with a cursor', async () => {
    const ravi = await person('Ravi');
    const rows = Array.from({ length: ws.PAGE_SIZE + 3 }, (_, i) => ({ user: ravi.user._id, key: `k${i}`, kind: 'status', task: new mongoose.Types.ObjectId(), number: i, title: 'T', text: 'Done' }));
    await ws.notifyWorkspace(rows);
    const p1 = (await ravi.get('/staff/workspace/notifications')).body;
    expect(p1.items).toHaveLength(ws.PAGE_SIZE);
    const p2 = (await ravi.get(`/staff/workspace/notifications?cursor=${p1.nextCursor}`)).body;
    expect(p2.items).toHaveLength(3);
    expect(p2.nextCursor).toBeNull();
    expect((await ravi.get('/staff/workspace/notifications?cursor=junk')).status).toBe(400);
  });
});

describe('follow-ups, hot soup and phones', () => {
  test('remind is a line only, due pushes, replay pushes nothing', async () => {
    const ravi = await person('Ravi');
    await ravi.put('/staff/workspace/push-token', { token: token('ravi'), platform: 'android' });
    const order = new mongoose.Types.ObjectId();
    const alert = (level) => ({
      level, kind: 'followup_due', cycle: new Date('2026-12-01T05:00:00Z'), recipients: [{ _id: ravi.user._id, role: 'staff' }],
      delay: { key: 'd1', order }, title: '#1234 · Dispatch is due', text: 'Ship it today', push: { title: '#1234 · Dispatch is due', body: 'Ship it today' },
    });
    const { workspaceChannel, inboxKey } = await import('../services/followUp/channels.js');
    expect(await workspaceChannel.send(alert('remind'))).toBe(0);
    expect(pushed).toHaveLength(0);
    expect(await workspaceChannel.send(alert('due'))).toBe(1);
    expect(await workspaceChannel.send(alert('due'))).toBe(0);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({ channelId: 'reminders', data: { path: `/orders/${order}` } });
    expect(await WorkspaceNotification.countDocuments({})).toBe(2);
    expect(workspaceRows(alert('due'), inboxKey('d1', 'due', alert('due').cycle))[0].key).toMatch(/^fu:/);
  });

  test('paths and kinds: soup, job, unknown kind', () => {
    expect(pathFor({ kind: 'soup_summary' })).toBe('/hot-soup');
    const p = new mongoose.Types.ObjectId();
    expect(pathFor({ kind: 'project_added', project: p })).toBe(`/jobs/${p}`);
    expect(pathFor({ kind: 'followup_due' })).toBe('/delays');
    expect(describeKind({ kind: 'brand_new_kind' })).toBeNull();
  });

  test('DeviceNotRegistered drops the phone; stale phones are cleaned up', async () => {
    const ravi = await person('Ravi');
    await ravi.put('/staff/workspace/push-token', { token: token('gone'), platform: 'android' });
    await ravi.put('/staff/workspace/push-token', { token: token('stale'), platform: 'ios' });
    goneTokens.add(token('gone'));
    await ws.notifyWorkspace([{ user: ravi.user._id, key: 'k', kind: 'due_late', task: new mongoose.Types.ObjectId(), number: 1, title: 'T', text: 'late' }]);
    expect(await WorkspacePushDevice.countDocuments({ token: token('gone') })).toBe(0);

    await WorkspacePushDevice.collection.updateOne({ token: token('stale') }, { $set: { updatedAt: new Date(Date.now() - 61 * 86400_000) } });
    expect(await ws.removeStaleDevices()).toEqual({ removed: 1 });
  });
});
