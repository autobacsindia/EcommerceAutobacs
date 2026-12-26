/**
 * Attendance alarms (owner decisions 2026-12-06): the reasons staff give when
 * the app's alarm rings, the two-breaks-a-day limit, the phone's alarm plan,
 * and the team-head escalation cron.
 *
 * What must hold:
 *   - every answer needs a real reason; "late" needs a future arrival time
 *     (≤ 12 h), "overtime" a length (15 min – 12 h); junk → 400, never stored
 *   - the same answer twice (retry / offline replay) → ONE row, ONE head note
 *   - a left-area alarm is stored unanswered, answered later on the same row
 *   - the head is told about each answer; never the person themself
 *   - HR sees every answer, a head only their team, anyone else 404, no token 401
 *   - a third break in a day is refused (422 break_limit) — before the face
 *     step and inside the punch transaction
 *   - the escalation cron tells the head ONCE per broken promise, never on a
 *     day off / leave / after the punch, and never for a switched-off alarm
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
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: AttendanceReason } = await import('../models/hr/AttendanceReason.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: HrSettings } = await import('../models/hr/HrSettings.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const {
  cleanReasonInput, escalationDue, sendAlarmEscalations, formatMinutes, clockText,
} = await import('../services/hr/attendance/reasonService.js');
const { assertBreakLimit, storePunch } = await import('../services/hr/attendance/punchService.js');
const { quietDays, alarmPlan } = await import('../services/hr/attendance/viewService.js');
const { AttendanceRefusal } = await import('../services/hr/attendance/errors.js');
const { sendClockReminders } = await import('../services/hr/notify/reminders.js');
const { sendMissedPunchReminders } = await import('../services/hr/notify/index.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');

const PW = 'SecurePass123!';
const APP = { 'X-Client': 'autobacs-team' };
const CREATOR = new mongoose.Types.ObjectId();
const ist = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:30`);
const TUE = '2026-12-01';
const SUN = '2026-11-29';
const SHIFT = {
  start: '10:00', end: '18:00', graceMinutes: 10, weeklyOff: [0],
};
const SETTINGS = {
  alarmClockIn: true, alarmClockOut: true, alarmLeftArea: true, alarmBreakOver: true, alarmRepeatMinutes: 5, alarmRepeatTimes: 3,
};
let n = 0;

async function makeUser(name, staff, role = 'staff') {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PW });
  expect(res.status).toBe(200);
  return { user, token: res.body.accessToken };
}
const bearer = (t) => ({ ...APP, Authorization: `Bearer ${t}` });
async function makeEmployee(name, team, { isHead = false, code, role = 'staff' } = {}) {
  const u = await makeUser(name, { team, active: true, isHead }, role);
  n += 1;
  const profile = await EmployeeProfile.create({
    name, user: u.user._id, team, employeeCode: code || `AL-${n}`, status: 'active', createdBy: CREATOR,
  });
  return { ...u, profile };
}
const answer = (x = {}) => ({
  clientId: `alarm-${Math.random().toString(36).slice(2, 12)}`, kind: 'clock_in', choice: 'not_coming', reason: 'Fever since morning', ...x,
});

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
});

// ── Pure rules ───────────────────────────────────────────────────────────────
describe('answer validation', () => {
  const now = ist(TUE, '10:20');
  const bad = (x) => expect(() => cleanReasonInput(answer(x), now)).toThrow();
  test('a real reason is required, junk is refused', () => {
    bad({ reason: '' });
    bad({ reason: ' a ' });
    bad({ reason: 'x'.repeat(501) });
    bad({ clientId: 'short' });
    bad({ kind: 'coffee' });
    bad({ choice: 'overtime' }); // not a clock-in answer
    bad({ choice: null }); // only left_area may be stored unanswered
    expect(cleanReasonInput(answer({ reason: '  Bus   broke down ' }), now).reason).toBe('Bus broke down');
  });
  test('late needs a future arrival within 12 h', () => {
    bad({ choice: 'late' });
    bad({ choice: 'late', expectedAt: ist(TUE, '10:00') });
    bad({ choice: 'late', expectedAt: ist('2026-12-02', '09:00') });
    const ok = cleanReasonInput(answer({ choice: 'late', expectedAt: ist(TUE, '11:30').toISOString() }), now);
    expect(ok.expectedAt).toEqual(ist(TUE, '11:30'));
    expect(ok.date).toBe(TUE);
  });
  test('overtime needs 15 min – 12 h, whole minutes', () => {
    const ot = (m) => answer({ kind: 'clock_out', choice: 'overtime', overtimeMinutes: m });
    expect(() => cleanReasonInput(ot(10), now)).toThrow();
    expect(() => cleanReasonInput(ot(721), now)).toThrow();
    expect(() => cleanReasonInput(ot(30.5), now)).toThrow();
    expect(cleanReasonInput(ot(90), now).overtimeMinutes).toBe(90);
  });
  test('left_area may be stored unanswered; the date is the IST day of the event', () => {
    const r = cleanReasonInput({ clientId: 'leave-12345678', kind: 'left_area', eventAt: '2026-11-30T19:00:00Z' }, ist(TUE, '01:00'));
    expect(r).toMatchObject({ choice: null, reason: '', date: TUE });
  });
  test('event time: a fast phone clock or a stale offline answer is refused', () => {
    bad({ eventAt: ist(TUE, '10:30').toISOString() });
    bad({ eventAt: ist('2026-11-28', '10:00').toISOString() });
  });
  test('formatting', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(120)).toBe('2 h');
    expect(formatMinutes(90)).toBe('1 h 30 min');
    expect(clockText(ist(TUE, '15:05'))).toMatch(/^3:05 pm$/);
  });
});

describe('break limit', () => {
  const p = (type) => ({ type, at: new Date() });
  test('third break_start refused, other punches and "no limit" untouched', () => {
    const two = [p('in'), p('break_start'), p('break_end'), p('break_start'), p('break_end')];
    expect(() => assertBreakLimit(two, 'break_start', 2)).toThrow(AttendanceRefusal);
    try { assertBreakLimit(two, 'break_start', 2); } catch (e) { expect(e.code).toBe('break_limit'); }
    expect(() => assertBreakLimit(two, 'out', 2)).not.toThrow();
    expect(() => assertBreakLimit(two, 'break_start', 0)).not.toThrow();
    expect(() => assertBreakLimit(two.slice(0, 3), 'break_start', 2)).not.toThrow();
  });
});

describe('the phone\'s alarm plan', () => {
  test('quiet days: weekly off, holiday, leave, half leave', () => {
    const q = quietDays('2026-11-28', 4, SHIFT, {
      holidays: new Set(['2026-11-30']), leaveByDate: new Map([['2026-12-01', { halves: 1 }], ['2026-11-28', { halves: 2 }]]),
    });
    expect(q).toEqual({
      '2026-11-28': 'leave', '2026-11-29': 'weekly_off', '2026-11-30': 'holiday', '2026-12-01': 'half_leave',
    });
  });
  test('breaks used and the open break', () => {
    const at = ist(TUE, '13:00');
    const plan = alarmPlan({
      settings: { ...SETTINGS, breaksPerDay: 2, breakMinutes: 30, alarmLeftArea: false },
      shift: SHIFT,
      punches: [{ type: 'in', at: ist(TUE, '10:00') }, { type: 'break_start', at }],
      reasons: [],
      quiet: {},
    });
    expect(plan.breaks).toEqual({
      perDay: 2, minutes: 30, used: 1, startedAt: at,
    });
    expect(plan.enabled).toEqual({
      clockIn: true, clockOut: true, leftArea: false, breakOver: true,
    });
    expect(plan.graceMinutes).toBe(10);
  });
});

describe('escalation rule', () => {
  const base = {
    date: TUE, shift: SHIFT, holidayDates: new Map(), settings: SETTINGS,
  };
  test('clock-in: due after the last ring + 5 min (10:10, 10:15, 10:20 → 10:25)', () => {
    expect(escalationDue({ ...base, kind: 'clock_in', now: ist(TUE, '10:24') })).toMatchObject({ due: false, reason: 'not_yet' });
    expect(escalationDue({ ...base, kind: 'clock_in', now: ist(TUE, '10:25') })).toMatchObject({ due: true });
    expect(escalationDue({ ...base, kind: 'clock_in', now: ist(TUE, '14:00') })).toMatchObject({ due: false, reason: 'stale' });
  });
  test('clock-in: quiet after a punch, a "not coming" answer, on leave or a day off', () => {
    const now = ist(TUE, '10:30');
    expect(escalationDue({ ...base, kind: 'clock_in', now, punch: { count: 1, last: 'in' } }).reason).toBe('punched');
    expect(escalationDue({ ...base, kind: 'clock_in', now, answers: [{ kind: 'clock_in', choice: 'not_coming', answeredAt: now }] }).reason).toBe('answered');
    expect(escalationDue({ ...base, kind: 'clock_in', now, leaveHalves: 1 }).reason).toBe('leave');
    expect(escalationDue({ ...base, kind: 'clock_in', date: SUN, now: ist(SUN, '10:30') }).reason).toBe('weekly_off');
    expect(escalationDue({ ...base, settings: { ...SETTINGS, alarmClockIn: false }, kind: 'clock_in', now }).reason).toBe('switched_off');
  });
  test('clock-in: "late until 11:30" moves the deadline, a new promise is a new round', () => {
    const late = { kind: 'clock_in', choice: 'late', expectedAt: ist(TUE, '11:30'), answeredAt: ist(TUE, '10:12') };
    expect(escalationDue({ ...base, kind: 'clock_in', now: ist(TUE, '11:00'), answers: [late] }).reason).toBe('not_yet');
    const r = escalationDue({ ...base, kind: 'clock_in', now: ist(TUE, '11:45'), answers: [late] });
    expect(r).toMatchObject({ due: true, round: ist(TUE, '11:30').toISOString() });
  });
  test('clock-out: due 20 min after shift end; overtime pushes it; "forgot" ends it', () => {
    const open = { count: 1, last: 'in' };
    expect(escalationDue({ ...base, kind: 'clock_out', now: ist(TUE, '18:20'), punch: open }).due).toBe(true);
    expect(escalationDue({ ...base, kind: 'clock_out', now: ist(TUE, '18:20'), punch: { count: 2, last: 'out' } }).reason).toBe('not_open');
    const ot = { kind: 'clock_out', choice: 'overtime', overtimeMinutes: 60, answeredAt: ist(TUE, '18:02') };
    expect(escalationDue({ ...base, kind: 'clock_out', now: ist(TUE, '19:10'), punch: open, answers: [ot] }).reason).toBe('not_yet');
    expect(escalationDue({ ...base, kind: 'clock_out', now: ist(TUE, '19:22'), punch: open, answers: [ot] }).due).toBe(true);
    const forgot = { kind: 'clock_out', choice: 'forgot', answeredAt: ist(TUE, '18:05') };
    expect(escalationDue({ ...base, kind: 'clock_out', now: ist(TUE, '18:30'), punch: open, answers: [forgot] }).reason).toBe('answered');
  });
});

// ── API ──────────────────────────────────────────────────────────────────────
describe('POST /hr/me/attendance-reasons', () => {
  const URL = '/api/v1/hr/me/attendance-reasons';
  test('no token → 401; no employee profile → not 2xx', async () => {
    // CSRF answers a Bearer-less POST before auth does: 401 or 403, never 2xx.
    expect([401, 403]).toContain((await request(server).post(URL).set(APP).send(answer())).status);
    const loner = await makeUser('No Profile', { team: 'sales', active: true });
    expect((await request(server).post(URL).set(bearer(loner.token)).send(answer())).status).toBeGreaterThanOrEqual(400);
  });

  test('saved once; a replay returns the same row and tells the head once', async () => {
    const head = await makeEmployee('Hari Head', 'sales', { isHead: true });
    const e = await makeEmployee('Ravi', 'sales');
    const body = answer();
    const first = await request(server).post(URL).set(bearer(e.token)).send(body);
    expect(first.status).toBe(201);
    expect(first.body.reason).toMatchObject({ kind: 'clock_in', choice: 'not_coming', reason: 'Fever since morning' });
    const again = await request(server).post(URL).set(bearer(e.token)).send(body);
    expect(again.status).toBe(200);
    expect(again.body.replay).toBe(true);
    expect(await AttendanceReason.countDocuments()).toBe(1);
    const notes = await HrNotification.find({ type: 'attendance_reason' }).lean();
    expect(notes).toHaveLength(1);
    expect(String(notes[0].employee)).toBe(String(head.profile._id));
    expect(notes[0].title).toBe('Ravi: not coming in');
    expect(notes[0].body).toBe('"Fever since morning"');
  });

  test('junk → 400 and nothing stored', async () => {
    const e = await makeEmployee('Junk', 'sales');
    const res = await request(server).post(URL).set(bearer(e.token)).send(answer({ choice: 'late' }));
    expect(res.status).toBe(400);
    expect(await AttendanceReason.countDocuments()).toBe(0);
  });

  test('left area: stored unanswered, answered later on the same row; a head who is the person gets nothing', async () => {
    const head = await makeEmployee('Lone Head', 'operations', { isHead: true });
    const clientId = 'leftarea-0001';
    const pending = await request(server).post(URL).set(bearer(head.token)).send({ clientId, kind: 'left_area' });
    expect(pending.status).toBe(201);
    expect(pending.body.reason.choice).toBeNull();
    expect((await AttendanceReason.findOne({ clientId }).lean()).pending).toBe(true);
    const done = await request(server).post(URL).set(bearer(head.token)).send({
      clientId, kind: 'left_area', choice: 'official_work', reason: 'Bank for the deposit',
    });
    expect(done.status).toBe(200);
    expect(done.body.reason).toMatchObject({ choice: 'official_work', reason: 'Bank for the deposit' });
    const row = await AttendanceReason.findOne({ clientId }).lean();
    expect(row.pending).toBe(false);
    expect(await AttendanceReason.countDocuments()).toBe(1);
    expect(await HrNotification.countDocuments()).toBe(0); // never notify yourself
    // the same id reused for another kind → 409
    expect((await request(server).post(URL).set(bearer(head.token)).send({ ...answer(), clientId })).status).toBe(409);
  });
});

describe('GET /hr/attendance-reasons', () => {
  const URL = '/api/v1/hr/attendance-reasons';
  test('HR all, head own team (paged), staff 404, no token 401', async () => {
    const hr = await makeUser('Hema HR', { team: 'hr', active: true });
    const head = await makeEmployee('Sales Head', 'sales', { isHead: true });
    const a = await makeEmployee('Asha', 'sales');
    const b = await makeEmployee('Bala', 'operations');
    for (const e of [a, a, b]) {
      expect((await request(server).post('/api/v1/hr/me/attendance-reasons').set(bearer(e.token)).send(answer())).status).toBe(201);
    }
    const all = await request(server).get(URL).set(bearer(hr.token));
    expect(all.status).toBe(200);
    expect(all.body.items).toHaveLength(3);
    expect(all.body.items[0].employee).toMatchObject({ name: expect.any(String), team: expect.any(String) });

    const mine = await request(server).get(`${URL}?limit=1`).set(bearer(head.token));
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((x) => x.employee.name)).toEqual(['Asha']);
    expect(mine.body.nextCursor).toBeTruthy();
    const page2 = await request(server).get(`${URL}?limit=1&cursor=${mine.body.nextCursor}`).set(bearer(head.token));
    expect(page2.body.items.map((x) => x.employee.name)).toEqual(['Asha']);
    expect(page2.body.items[0].id).not.toBe(mine.body.items[0].id);
    expect(page2.body.nextCursor).toBeNull();

    expect((await request(server).get(URL).set(bearer(a.token))).status).toBe(404);
    expect((await request(server).get(URL).set(APP)).status).toBe(401);
    expect((await request(server).get(`${URL}?date=yesterday`).set(bearer(hr.token))).status).toBe(400);
    expect((await request(server).get(`${URL}?cursor=zzz`).set(bearer(hr.token))).status).toBe(400);
  });
});

describe('status carries the alarm plan', () => {
  test('GET /hr/me/attendance/status → alarms block with the settings', async () => {
    await HrSettings.create({ key: 'default', breaksPerDay: 2, breakMinutes: 30, alarmLeftArea: false });
    const e = await makeEmployee('Plan Person', 'sales');
    const res = await request(server).get('/api/v1/hr/me/attendance/status').set(bearer(e.token));
    expect(res.status).toBe(200);
    expect(res.body.alarms).toMatchObject({
      enabled: { clockIn: true, clockOut: true, leftArea: false, breakOver: true },
      repeatMinutes: 5,
      repeatTimes: 3,
      breaks: { perDay: 2, minutes: 30, used: 0, startedAt: null },
      answers: [],
    });
    expect(typeof res.body.alarms.quietDays).toBe('object');
    expect(res.body.shift.graceMinutes).toEqual(expect.any(Number));
    // The app's live clock: the server's time, and how much break time counts as worked.
    expect(res.body.shift.breakAllowanceMinutes).toBe(60);
    expect(Math.abs(Date.parse(res.body.now) - Date.now())).toBeLessThan(60_000);
  });
});

describe('break limit inside the punch transaction', () => {
  test('a third app break_start is refused even past the pre-check', async () => {
    const e = await makeEmployee('Breaker', 'sales');
    const day = '2026-12-01';
    const mk = (type, hhmm) => ({
      employee: e.profile._id, clientPunchId: `p-${type}-${hhmm.replace(':', '')}`, type, at: ist(day, hhmm), receivedAt: ist(day, hhmm), date: day, source: 'app', status: 'accepted',
    });
    await AttendancePunch.insertMany([mk('in', '10:00'), mk('break_start', '13:00'), mk('break_end', '13:30'), mk('break_start', '16:00'), mk('break_end', '16:20')]);
    await expect(storePunch(e.profile, mk('break_start', '17:00'), { breaksPerDay: 2 })).rejects.toMatchObject({ code: 'break_limit' });
    expect(await AttendancePunch.countDocuments({ type: 'break_start' })).toBe(2);
    // HR's manual punches are not limited by the app rule
    await expect(storePunch(e.profile, { ...mk('break_start', '17:01'), source: 'hr_manual' }, { breaksPerDay: 2 })).resolves.toBeTruthy();
  });
});

describe('escalation cron', () => {
  test('not clocked in: head told once; a second run sends nothing', async () => {
    const head = await makeEmployee('Cron Head', 'sales', { isHead: true });
    await makeEmployee('Late Lata', 'sales');
    // head clocked in, so only Lata is missing
    await AttendancePunch.create({
      employee: head.profile._id, clientPunchId: 'head-in-0001', type: 'in', at: ist(TUE, '09:55'), receivedAt: ist(TUE, '09:55'), date: TUE, source: 'app', status: 'accepted',
    });
    const now = ist(TUE, '10:30');
    const r1 = await sendAlarmEscalations(now);
    expect(r1.escalated).toBe(1);
    const notes = await HrNotification.find({ type: 'attendance_unanswered' }).lean();
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe("Late Lata hasn't clocked in");
    expect(String(notes[0].employee)).toBe(String(head.profile._id));
    const r2 = await sendAlarmEscalations(ist(TUE, '10:35'));
    expect(r2.escalated).toBe(0);
    expect(await HrNotification.countDocuments({ type: 'attendance_unanswered' })).toBe(1);
  });

  test('left area unanswered: head told once, after the repeats', async () => {
    const head = await makeEmployee('Area Head', 'operations', { isHead: true });
    const e = await makeEmployee('Wanderer', 'operations');
    await AttendanceReason.create({
      employee: e.profile._id, team: 'operations', clientId: 'left-000001', date: TUE, kind: 'left_area', eventAt: ist(TUE, '15:00'), pending: true,
    });
    // head + wanderer both clocked in (so the clock-in rule stays quiet)
    for (const x of [head, e]) {
      await AttendancePunch.create({
        employee: x.profile._id, clientPunchId: `in-${x.profile._id}`, type: 'in', at: ist(TUE, '10:00'), receivedAt: ist(TUE, '10:00'), date: TUE, source: 'app', status: 'accepted',
      });
    }
    expect((await sendAlarmEscalations(ist(TUE, '15:10'))).leftArea).toBe(0);
    expect((await sendAlarmEscalations(ist(TUE, '15:16'))).leftArea).toBe(1);
    expect((await sendAlarmEscalations(ist(TUE, '15:21'))).leftArea).toBe(0);
    const notes = await HrNotification.find({ type: 'attendance_unanswered' }).lean();
    expect(notes.map((x) => x.title)).toEqual(['Wanderer left the work site']);
  });
});

describe('admins are never chased about attendance (they may still punch)', () => {
  test('status: an admin login gets every alarm off; staff keep theirs', async () => {
    const admin = await makeEmployee('Boss Admin', 'sales', { role: 'admin' });
    const staff = await makeEmployee('Staff Sam', 'sales');
    const a = await request(server).get('/api/v1/hr/me/attendance/status').set(bearer(admin.token));
    expect(a.status).toBe(200);
    expect(a.body.alarms.enabled).toEqual({ clockIn: false, clockOut: false, leftArea: false, breakOver: false });
    // punching is still offered to the admin
    expect(a.body.today.allowedTypes).toContain('in');
    const s = await request(server).get('/api/v1/hr/me/attendance/status').set(bearer(staff.token));
    expect(s.body.alarms.enabled).toEqual({ clockIn: true, clockOut: true, leftArea: true, breakOver: true });
  });

  test('pure plan: exempt turns every alarm off', () => {
    const p = alarmPlan({ settings: SETTINGS, shift: SHIFT, punches: [], reasons: [], quiet: {}, exempt: true });
    expect(Object.values(p.enabled)).toEqual([false, false, false, false]);
  });

  test('clock-in reminder push: staff get one, the admin none', async () => {
    const admin = await makeEmployee('Boss Two', 'sales', { role: 'admin' });
    const staff = await makeEmployee('Staff Two', 'sales');
    await sendClockReminders(ist(TUE, '10:30'));
    const notes = await HrNotification.find({ type: 'clock_in_reminder' }).lean();
    expect(notes.map((x) => String(x.employee))).toEqual([String(staff.profile._id)]);
    expect(notes.some((x) => String(x.employee) === String(admin.profile._id))).toBe(false);
  });

  test('escalation: the head is told about staff, never about an admin', async () => {
    await makeEmployee('Head Three', 'sales', { isHead: true });
    await makeEmployee('Boss Three', 'sales', { role: 'admin' });
    await makeEmployee('Staff Three', 'sales');
    await sendAlarmEscalations(ist(TUE, '10:30'));
    const titles = (await HrNotification.find({ type: 'attendance_unanswered' }).lean()).map((x) => x.title);
    expect(titles).toContain("Staff Three hasn't clocked in");
    expect(titles.some((t) => t.startsWith('Boss Three'))).toBe(false);
  });

  test('"you did not clock out" push skips the admin', async () => {
    const admin = await makeEmployee('Boss Four', 'sales', { role: 'admin' });
    const staff = await makeEmployee('Staff Four', 'sales');
    const MON = '2026-11-30';
    await AttendanceDay.create([admin, staff].map((x) => ({ employee: x.profile._id, date: MON, month: '2026-11', status: 'present', autoClosed: true })));
    await sendMissedPunchReminders(ist(TUE, '10:30'));
    const notes = await HrNotification.find({ type: 'missed_punch' }).lean();
    expect(notes.map((x) => String(x.employee))).toEqual([String(staff.profile._id)]);
  });
});
