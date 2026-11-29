/**
 * Staff tasks in the Autobacs Team app.
 *
 * The app reuses the panel's own task API (/api/v1/staff/tasks) with its Bearer
 * login — no second task system. What must hold:
 *   - the app's Bearer login reaches /staff/tasks with the same per-task rules
 *     as the panel; no token / a garbage token is 401, never 200
 *   - "given you a task" and "mentioned you" also go to the phone (HrNotification
 *     + one queued job each), path /tasks/<id>
 *   - same event twice (a retried comment with the same clientId) → one push
 *   - the actor never pushes themself; a login with no HR profile, or an exited
 *     profile, gets nothing; a status change does not push
 *   - a push failure never breaks the task change
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const jobs = [];
const mockQueue = { add: (name, data, opts) => { jobs.push({ name, data, opts }); return Promise.resolve({}); } };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: StaffTaskInbox } = await import('../models/StaffTaskInbox.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const notify = await import('../services/hr/notify/index.js');
const { default: employeeRepository } = await import('../repositories/hr/employeeRepository.js');

const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });

const PW = 'SecurePass123!';
const APP = { 'X-Client': 'autobacs-team' };
const TASKS = '/api/v1/staff/tasks';
const CREATOR = new mongoose.Types.ObjectId();
const DUE = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
let n = 0;

async function person(name, staff, { profile = 'active' } = {}) {
  n += 1;
  const email = `tp${n}@autobacs.test`;
  const user = await User.create({
    name, email, role: 'staff', phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
    staff: { active: true, isHead: false, ...staff },
  });
  if (profile) await EmployeeProfile.create({ name, user: user._id, employeeCode: `TP-${n}`, status: profile, createdBy: CREATOR });
  const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PW });
  expect(res.status).toBe(200);
  return { user, id: String(user._id), auth: { ...APP, Authorization: `Bearer ${res.body.accessToken}` } };
}

const pushes = (type) => HrNotification.find(type ? { type } : {}).lean();
/** The push is fire-and-forget after the reply: wait (bounded) for it to land. */
async function settle(check) {
  for (let i = 0; i < 50; i += 1) {
    if (await check()) return;
    await new Promise((r) => { setTimeout(r, 20); });
  }
}

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all((await loadHrModels()).map((M) => M.init()));
  await StaffTask.syncIndexes();
  await StaffTaskInbox.syncIndexes();
});
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
  jobs.length = 0;
});

describe('the app uses the panel task API', () => {
  test('no token or a garbage token is 401, never 200', async () => {
    expect((await request(server).get(`${TASKS}?view=mine`).set(APP)).status).toBe(401);
    expect((await request(server).get(`${TASKS}?view=mine`).set({ ...APP, Authorization: 'Bearer nope' })).status).toBe(401);
  });

  test('Bearer login lists my tasks (cursor page) and keeps the per-task rules', async () => {
    const head = await person('Priya', { team: 'operations', isHead: true });
    const arun = await person('Arun', { team: 'operations' });
    const other = await person('Olga', { team: 'procurement' });
    const made = await request(server).post(TASKS).set(head.auth).send({ title: 'Fit seat covers', dueOn: DUE, assigneeIds: [arun.id] });
    expect(made.status).toBe(201);
    const id = made.body.task.id;

    const mine = await request(server).get(`${TASKS}?view=mine&state=open`).set(arun.auth);
    expect(mine.status).toBe(200);
    expect(mine.body.tasks.map((t) => t.id)).toEqual([id]);
    expect(mine.body).toHaveProperty('nextCursor', null);

    // Someone outside the task and its team cannot open it — same as the panel.
    expect((await request(server).get(`${TASKS}/${id}`).set(other.auth)).status).toBe(404);

    // The assignee moves it on from the app.
    const task = (await request(server).get(`${TASKS}/${id}`).set(arun.auth)).body.task;
    const moved = await request(server).patch(`${TASKS}/${id}`).set(arun.auth).send({ rev: task.rev, status: 'in_progress' });
    expect(moved.status).toBe(200);
    expect(moved.body.task.status).toBe('in_progress');
  });
});

describe('phone pushes', () => {
  test('a new task pushes the assignee once, never the giver', async () => {
    const head = await person('Priya', { team: 'operations', isHead: true });
    const arun = await person('Arun', { team: 'operations' });
    const res = await request(server).post(TASKS).set(head.auth).send({ title: 'Fit seat covers', dueOn: DUE, assigneeIds: [arun.id, head.id], shared: true });
    expect(res.status).toBe(201);
    await settle(() => jobs.length > 0);

    const rows = await pushes('task_assigned');
    expect(rows).toHaveLength(1);
    expect(String(rows[0].employee)).toBe(String((await EmployeeProfile.findOne({ user: arun.user._id }))._id));
    expect(rows[0].path).toBe(`/tasks/${res.body.task.id}`);
    expect(rows[0].title).toBe('New task from Priya');
    expect(rows[0].body).toContain('Fit seat covers');
    expect(jobs.filter((j) => j.name === notify.HR_PUSH_JOB)).toHaveLength(1);
  });

  test('a mention pushes once; the same comment retried pushes nothing new; a status change does not push', async () => {
    const head = await person('Priya', { team: 'operations', isHead: true });
    const arun = await person('Arun', { team: 'operations' });
    const id = (await request(server).post(TASKS).set(head.auth).send({ title: 'Wrap bonnet', dueOn: DUE, assigneeIds: [arun.id] })).body.task.id;
    await settle(() => jobs.length > 0);
    await HrNotification.deleteMany({});

    // The assignee mentions the giver (people on the task — the panel's rule).
    const body = { text: 'Priya, part missing', clientId: 'app-cmt-0001', mentions: [head.id] };
    const first = await request(server).post(`${TASKS}/${id}/comments`).set(arun.auth).send(body);
    expect(first.status).toBe(201);
    const again = await request(server).post(`${TASKS}/${id}/comments`).set(arun.auth).send(body);
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    await settle(async () => (await pushes('task_mentioned')).length > 0);

    const rows = await pushes('task_mentioned');
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Arun mentioned you');

    const t = (await request(server).get(`${TASKS}/${id}`).set(arun.auth)).body.task;
    expect((await request(server).patch(`${TASKS}/${id}`).set(arun.auth).send({ rev: t.rev, status: 'done' })).status).toBe(200);
    await new Promise((r) => { setTimeout(r, 200); });
    expect(await HrNotification.countDocuments({ type: { $nin: ['task_mentioned'] } })).toBe(0);
  });

  test('no HR profile, or an exited one: the task is given, nothing is pushed', async () => {
    const head = await person('Priya', { team: 'operations', isHead: true });
    const noProfile = await person('Nobody', { team: 'operations' }, { profile: null });
    const left = await person('Left', { team: 'operations' }, { profile: 'exited' });
    const res = await request(server).post(TASKS).set(head.auth).send({ title: 'Count stock', dueOn: DUE, assigneeIds: [noProfile.id, left.id], shared: true });
    expect(res.status).toBe(201);
    await new Promise((r) => { setTimeout(r, 200); });
    expect(await pushes()).toHaveLength(0);
    expect(await StaffTaskInbox.countDocuments({ kind: 'assigned' })).toBe(2);
  });

  test('a push failure never breaks the task change', async () => {
    const head = await person('Priya', { team: 'operations', isHead: true });
    const arun = await person('Arun', { team: 'operations' });
    const spy = jest.spyOn(employeeRepository, 'findByUsers').mockRejectedValueOnce(new Error('db down'));
    const res = await request(server).post(TASKS).set(head.auth).send({ title: 'Polish', dueOn: DUE, assigneeIds: [arun.id] });
    expect(res.status).toBe(201);
    await new Promise((r) => { setTimeout(r, 200); });
    expect(await pushes()).toHaveLength(0);
    spy.mockRestore();
  });

  test('notifyTaskInbox ignores other kinds and bad rows', async () => {
    const arun = await person('Arun', { team: 'operations' });
    const task = new mongoose.Types.ObjectId();
    const r = await notify.notifyTaskInbox([
      { user: arun.user._id, key: 'k1', kind: 'status', task, number: 1, title: 'x' },
      { user: arun.user._id, key: '', kind: 'assigned', task, number: 1, title: 'x' },
      null,
      { user: arun.user._id, key: 'k2', kind: 'assigned', task, number: 7, title: 'Fit', byName: 'Priya', text: 'due today' },
    ]);
    expect(r.queued).toBe(1);
    const [row] = await pushes();
    expect(row.body).toBe('T-7 · Fit · due today');
  });
});
