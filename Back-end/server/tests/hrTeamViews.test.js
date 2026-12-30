/**
 * Team views + clock reminders, end to end on an in-memory Mongo.
 *
 * What must hold:
 *   - no token → 401 on every team route (auth failure is never 200)
 *   - today: HR sees everyone, a head their team + direct reports, a manager
 *     their reports, an ordinary employee → 403; counts are over the whole scope
 *   - today/people: right names per group, cursor pages without gaps/dupes, bad input → 400
 *   - calendar: approved leave only, own team only for an employee, never the reason
 *   - reminders: due → one push per person per day; second run → none; skipped on
 *     weekly off, holiday, leave, punched, exited, manual attendance, setting off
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
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrShift } = await import('../models/hr/HrShift.js');
const { default: HrHoliday } = await import('../models/hr/HrHoliday.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: LeaveType } = await import('../models/hr/LeaveType.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: HrSettings } = await import('../models/hr/HrSettings.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { sendClockReminders } = await import('../services/hr/notify/reminders.js');
const { istDate, istInstant } = await import('../services/hr/attendance/time.js');
const { appCapabilities } = await import('../routes/hr/app.js');

const PW = 'SecurePass123!';
const APP = { 'X-Client': 'autobacs-team' };
const CREATOR = new mongoose.Types.ObjectId();
let n = 0;

async function makeUser(name, staff, role = 'staff') {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, email, id: String(user._id) };
}
async function login(email) {
  const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PW });
  expect(res.status).toBe(200);
  return { ...APP, Authorization: `Bearer ${res.body.accessToken}` };
}
const team = (t, x = {}) => ({ team: t, active: true, ...x });
async function person(name, t, x = {}, staffX = {}) {
  const u = await makeUser(name, team(t, staffX));
  n += 1;
  const p = await EmployeeProfile.create({
    name, user: u.id, team: t, employeeCode: `TV-${n}`, status: 'active', createdBy: CREATOR, ...x,
  });
  return { ...u, p };
}
async function punch(p, date, type, hhmm, status = 'accepted') {
  n += 1;
  const at = istInstant(date, hhmm);
  return AttendancePunch.create({
    employee: p._id, clientPunchId: `c-${n}`, type, at, receivedAt: at, date, status,
  });
}
let leaveType;
async function leave(p, dates, status = 'approved', halves = 2) {
  n += 1;
  return LeaveRequest.create({
    number: `LV-${n}`, employee: p._id, leaveType: leaveType._id, from: dates[0], to: dates[dates.length - 1],
    halfDays: dates.length * halves, year: Number(dates[0].slice(0, 4)), days: dates.map((date) => ({ date, halves })),
    paid: true, reason: 'secret dentist visit', clientRequestId: `cr-${n}`, status, requestedBy: CREATOR,
  });
}

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all((await loadHrModels()).map((M) => M.init()));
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
  leaveType = await LeaveType.create({ code: 'CL', name: 'Casual leave', createdBy: CREATOR });
});

test('no token → 401 on every team route', async () => {
  for (const path of ['/api/v1/hr/team/today', '/api/v1/hr/team/today/people?group=present', '/api/v1/hr/team/calendar?from=2026-12-01&to=2026-12-07']) {
    const r = await request(server).get(path);
    expect(r.status).toBe(401);
  }
});

test('capabilities: canSeeToday for HR and heads only', () => {
  expect(appCapabilities({ role: 'admin' })).toMatchObject({ canSeeToday: true, isAdmin: true });
  expect(appCapabilities({ role: 'staff', staff: { active: true, team: 'hr' } }).isAdmin).toBe(false);
  expect(appCapabilities({ role: 'staff', staff: { active: true, team: 'hr' } }).canSeeToday).toBe(true);
  expect(appCapabilities({ role: 'staff', staff: { active: true, team: 'sales', isHead: true } }).canSeeToday).toBe(true);
  expect(appCapabilities({ role: 'staff', staff: { active: true, team: 'sales' } }).canSeeToday).toBe(false);
});

// ── Today dashboard ───────────────────────────────────────────────────────────
describe('today dashboard', () => {
  let today; let hr; let head; let staffA; let staffB; let staffC; let staffD; let other; let report;
  beforeEach(async () => {
    today = istDate(new Date());
    // All-day shift, no weekly off: the test does not depend on what day it runs.
    await HrShift.create({
      name: 'All day', start: '00:00', end: '23:59', graceMinutes: 10, weeklyOff: [], isDefault: true, createdBy: CREATOR,
    });
    hr = await makeUser('Hema HR', team('hr'));
    head = await person('Zed Head', 'sales', {}, { isHead: true });
    staffA = await person('Asha', 'sales'); // on time, still in
    staffB = await person('Bala', 'sales'); // late, clocked out
    staffC = await person('Chitra', 'sales'); // on leave
    staffD = await person('Dev', 'sales'); // not in
    other = await person('Omar', 'accounts'); // other team, not in
    report = await person('Ravi', 'accounts', { manager: head.user._id }); // reports to the head
    await EmployeeProfile.create({ name: 'Gone', team: 'sales', employeeCode: 'TV-X', status: 'exited', createdBy: CREATOR });
    await punch(staffA.p, today, 'in', '00:05');
    await punch(staffB.p, today, 'in', '00:30');
    await punch(staffB.p, today, 'out', '00:40');
    await punch(report.p, today, 'in', '00:01', 'pending_review'); // waiting for HR still counts as in
    await leave(staffC.p, [today]);
  });

  test('HR: counts over everyone current', async () => {
    const r = await request(server).get('/api/v1/hr/team/today').set(await login(hr.email));
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(r.body.total).toBe(7); // head + A..D + Omar + Ravi; exited excluded
    expect(r.body.counts).toMatchObject({
      present: 2, clocked_out: 1, late: 1, on_leave: 1, not_in: 3, off: 0,
    });
  });

  test('HR team filter', async () => {
    const r = await request(server).get('/api/v1/hr/team/today?team=accounts').set(await login(hr.email));
    expect(r.body.total).toBe(2);
  });

  test('head: own team + direct reports, team filter ignored', async () => {
    const r = await request(server).get('/api/v1/hr/team/today?team=accounts').set(await login(head.email));
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(6); // 5 sales incl. the head + Ravi; not Omar
  });

  test('plain manager sees only their reports; plain employee → 403', async () => {
    const mgr = await person('Mona', 'accounts');
    await EmployeeProfile.updateOne({ _id: other.p._id }, { $set: { manager: mgr.user._id } });
    const m = await request(server).get('/api/v1/hr/team/today').set(await login(mgr.email));
    expect(m.status).toBe(200);
    expect(m.body.total).toBe(1);
    const e = await request(server).get('/api/v1/hr/team/today').set(await login(staffD.email));
    expect(e.status).toBe(403);
    const p = await request(server).get('/api/v1/hr/team/today/people?group=not_in').set(await login(staffD.email));
    expect(p.status).toBe(403);
  });

  test('people per group, and cursor pages with no gaps or duplicates', async () => {
    const h = await login(hr.email);
    const late = await request(server).get('/api/v1/hr/team/today/people?group=late').set(h);
    expect(late.body.items.map((i) => i.name)).toEqual(['Bala']);
    expect(late.body.items[0]).toMatchObject({ status: 'clocked_out', late: true });

    const names = [];
    let cursor = null;
    for (let i = 0; i < 5; i += 1) {
      const q = `/api/v1/hr/team/today/people?group=not_in&limit=1${cursor ? `&cursor=${cursor}` : ''}`;
      const r = await request(server).get(q).set(h);
      expect(r.status).toBe(200);
      names.push(...r.body.items.map((x) => x.name));
      cursor = r.body.nextCursor;
      if (!cursor) break;
    }
    expect(names).toEqual(['Dev', 'Omar', 'Zed Head']);
  });

  test('bad group / cursor → 400', async () => {
    const h = await login(hr.email);
    expect((await request(server).get('/api/v1/hr/team/today/people?group=nope').set(h)).status).toBe(400);
    expect((await request(server).get('/api/v1/hr/team/today/people?group=present&cursor=zzz').set(h)).status).toBe(400);
  });
});

// ── Team calendar ─────────────────────────────────────────────────────────────
describe('team calendar', () => {
  const FROM = '2026-12-01';
  const TO = '2026-12-31';
  let hr; let asha; let bala; let omar;
  beforeEach(async () => {
    hr = await makeUser('Hema HR', team('hr'));
    asha = await person('Asha', 'sales');
    bala = await person('Bala', 'sales');
    omar = await person('Omar', 'accounts');
    await leave(bala.p, ['2026-12-03', '2026-12-04']);
    await leave(bala.p, ['2026-12-10'], 'pending_head');
    await leave(omar.p, ['2026-12-03']);
    await leave(asha.p, ['2026-12-20'], 'approved', 1);
    await HrHoliday.create({ date: '2026-12-25', year: 2026, name: 'Christmas', createdBy: CREATOR });
  });

  test('employee sees own team approved leave only, never the reason', async () => {
    const r = await request(server).get(`/api/v1/hr/team/calendar?from=${FROM}&to=${TO}`).set(await login(asha.email));
    expect(r.status).toBe(200);
    expect(r.body.scope).toBe('employee');
    expect(r.body.leave.map((l) => `${l.name}:${l.date}:${l.half}`)).toEqual([
      'Bala:2026-12-03:false', 'Bala:2026-12-04:false', 'Asha:2026-12-20:true',
    ]);
    // A teammate is only "Away"; the kind of leave is between them, their head and HR.
    expect(r.body.leave[0].leaveType).toBe('Away');
    expect(r.body.leave.find((l) => l.name === 'Asha')).toMatchObject({ me: true, leaveType: 'Casual leave' });
    expect(r.body.holidays).toEqual([{ date: '2026-12-25', name: 'Christmas', allSites: true }]);
    expect(JSON.stringify(r.body)).not.toMatch(/dentist|reason/i);
  });

  test('HR sees everyone', async () => {
    const r = await request(server).get(`/api/v1/hr/team/calendar?from=${FROM}&to=${TO}`).set(await login(hr.email));
    expect(r.body.scope).toBe('hr');
    expect(r.body.leave.map((l) => l.name).sort()).toEqual(['Asha', 'Bala', 'Bala', 'Omar']);
  });

  test('range checks → 400', async () => {
    const h = await login(asha.email);
    expect((await request(server).get('/api/v1/hr/team/calendar?from=2026-12-01&to=2027-02-15').set(h)).status).toBe(400);
    expect((await request(server).get('/api/v1/hr/team/calendar?from=2026-12-05&to=2026-12-01').set(h)).status).toBe(400);
    expect((await request(server).get('/api/v1/hr/team/calendar?from=bad&to=2026-12-01').set(h)).status).toBe(400);
  });

  test('a staff login with no HR profile → 404; a customer → 403', async () => {
    const lone = await makeUser('Lone', team('sales'));
    expect((await request(server).get(`/api/v1/hr/team/calendar?from=${FROM}&to=${TO}`).set(await login(lone.email))).status).toBe(404);
    const cust = await makeUser('Cust', undefined, 'customer');
    expect((await request(server).get(`/api/v1/hr/team/calendar?from=${FROM}&to=${TO}`).set(await login(cust.email))).status).toBe(403);
  });
});

// ── Clock reminders ───────────────────────────────────────────────────────────
describe('clock reminders', () => {
  const TUE = '2026-12-01';
  const at = (hhmm, date = TUE) => new Date(`${date}T${hhmm}:00+05:30`);
  let p;
  beforeEach(async () => {
    await HrShift.create({
      name: 'Day', start: '10:00', end: '19:00', graceMinutes: 10, weeklyOff: [0], isDefault: true, createdBy: CREATOR,
    });
    p = {
      late: await person('Late Lata', 'sales'),
      punched: await person('Punched Puja', 'sales'),
      onLeave: await person('Leave Lal', 'sales'),
      manual: await person('Manual Mani', 'sales', { manualAttendance: true }),
      exited: await person('Exited Ezra', 'sales', { status: 'exited' }),
    };
    await punch(p.punched.p, TUE, 'in', '09:58');
    await leave(p.onLeave.p, [TUE]);
  });
  const sent = async () => (await HrNotification.find({}).lean()).map((x) => `${x.type}:${String(x.employee)}`).sort();

  test('clock-in: only the one who has not punched; once per day', async () => {
    expect((await sendClockReminders(at('10:24'))).queued).toBe(0);
    const r = await sendClockReminders(at('10:25'));
    expect(r.queued).toBe(1);
    expect(await sent()).toEqual([`clock_in_reminder:${p.late.p._id}`]);
    const n1 = await HrNotification.findOne({}).lean();
    expect(n1).toMatchObject({ key: `clock_in:${p.late.p._id}:${TUE}`, title: "You haven't clocked in", path: '/' });
    expect(jobs).toHaveLength(1);
    const again = await sendClockReminders(at('10:30'));
    expect(again).toMatchObject({ queued: 0, duplicate: 1 });
    expect(jobs).toHaveLength(1);
  });

  test('two runs at once still make one reminder', async () => {
    const [a, b] = await Promise.all([sendClockReminders(at('10:30')), sendClockReminders(at('10:30'))]);
    expect(a.queued + b.queued).toBe(1);
    expect(await HrNotification.countDocuments({})).toBe(1);
  });

  test('clock-out: only while the day is still open, 1 h after shift end', async () => {
    await punch(p.late.p, TUE, 'in', '11:00');
    await punch(p.late.p, TUE, 'out', '19:00');
    expect((await sendClockReminders(at('19:59'))).queued).toBe(0);
    await sendClockReminders(at('20:00'));
    expect(await sent()).toEqual([`clock_out_reminder:${p.punched.p._id}`]);
  });

  test('still "Joining": reminded to clock out once clocked in, never to clock in', async () => {
    const joining = await person('Joining Jaya', 'sales', { status: 'onboarding' });
    const idle = await person('Joining Idle', 'sales', { status: 'onboarding' });
    await sendClockReminders(at('10:25'));
    expect(await sent()).toEqual([`clock_in_reminder:${p.late.p._id}`]);
    await punch(joining.p, TUE, 'in', '11:00');
    await sendClockReminders(at('20:00'));
    await sendClockReminders(at('20:05')); // once only
    const outs = (await sent()).filter((x) => x.startsWith('clock_out'));
    expect(outs).toEqual([`clock_out_reminder:${joining.p._id}`, `clock_out_reminder:${p.punched.p._id}`].sort());
    expect((await sent()).join()).not.toContain(String(idle.p._id));
  });

  test('nothing on a weekly off or a holiday', async () => {
    expect((await sendClockReminders(at('11:00', '2026-12-06'))).queued).toBe(0); // Sunday
    await HrHoliday.create({ date: TUE, year: 2026, name: 'Fest', createdBy: CREATOR });
    expect((await sendClockReminders(at('11:00'))).queued).toBe(0);
  });

  test('stale: a run hours late sends nothing', async () => {
    expect((await sendClockReminders(at('16:00'))).queued).toBe(0);
  });

  test('HR switches: off → nothing; settings API accepts the switches', async () => {
    await HrSettings.create({ key: 'default', clockInReminder: false, clockOutReminder: false });
    expect(await sendClockReminders(at('10:30'))).toMatchObject({ queued: 0, kinds: [] });

    await HrSettings.deleteMany({});
    const hr = await makeUser('Hema HR', team('hr'));
    const h = await login(hr.email);
    const res = await request(server).patch('/api/v1/hr/settings').set(h).send({ clockInReminder: false });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ clockInReminder: false, clockOutReminder: true });
    const staffRes = await request(server).patch('/api/v1/hr/settings').set(await login(p.late.email)).send({ clockInReminder: true });
    expect(staffRes.status).toBe(403);
    expect((await sendClockReminders(at('10:30'))).kinds).toEqual(['out']);
  });
});
