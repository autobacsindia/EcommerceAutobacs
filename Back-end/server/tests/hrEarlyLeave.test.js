/**
 * "Leave early" requests (services/hr/leave/earlyLeave.js).
 *
 * What must hold:
 *   - approved, and out at the approved time or later → no early mark; out before it → the mark stays
 *   - nothing else changes: a late mark stays, a short day is still a half day
 *   - at most 2 hours early and twice a month, even with parallel submits; HR can change both
 *   - double submit → ONE request; one request per day; asked before leaving, never after
 *   - one answer decides it: the head, or HR while the head is away; decided once
 *   - nobody answers their own (except an admin); others cannot see it (404)
 *   - cancelling an approved one brings the mark back
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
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
const { default: EarlyLeaveRequest } = await import('../models/hr/EarlyLeaveRequest.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { applyEarlyLeave, cancelEarlyLeave, decideEarlyLeave } = await import('../services/hr/leave/earlyLeave.js');
const { recomputeDays } = await import('../services/hr/attendance/index.js');
const { shiftOn } = await import('../services/hr/attendance/time.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { computeDay, FALLBACK_SHIFT } = await import('../services/hr/attendance/dayRules.js');
const { monthAttendanceSummary } = await import('../services/hr/attendance/index.js');
const { istToday, addDays } = await import('../services/hr/leave/calendar.js');

const PW = 'SecurePass123!';
let n = 0;
async function signIn(email) {
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect([res.status, res.status === 200 ? '' : JSON.stringify(res.body)]).toEqual([200, '']);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    get: (u) => agent.get(u),
    post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf),
  };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });
const cid = () => `c-${new mongoose.Types.ObjectId()}`;
const weekdayOf = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** A working day (not Sunday) `back` or more days before today (IST). */
const pastWorkday = (back = 2) => {
  let d = addDays(istToday(), -back);
  while (weekdayOf(d) === 0) d = addDays(d, -1);
  return d;
};
/** A working day at least `ahead` days ahead. */
const futureWorkday = (ahead = 5) => {
  let d = addDays(istToday(), ahead);
  while (weekdayOf(d) === 0) d = addDays(d, 1);
  return d;
};

// ── Pure day rules ───────────────────────────────────────────────────────────
describe('computeDay with an approved leaving time', () => {
  const date = '2027-03-01'; // Monday, 09:00–17:00
  const today = '2027-03-31';
  const punch = (type, hhmmss) => ({ type, at: new Date(`${date}T${hhmmss}+05:30`), status: 'accepted', source: 'app' });
  const day = (inAt, outAt, extra) => computeDay({ date, today, punches: [punch('in', inAt), punch('out', outAt)], ...extra });

  test('out at or after the approved time: no early mark, still shown as left early', () => {
    expect(day('09:00:00', '15:30:00').earlyMark).toBe(true);
    for (const out of ['15:30:00', '15:30:40', '16:10:00']) {
      expect(day('09:00:00', out, { earlyOut: '15:30' })).toMatchObject({ status: 'present', isEarly: true, earlyMark: false, earlyAllowed: true });
    }
  });

  test('out before the approved time keeps the mark', () => {
    expect(day('09:00:00', '15:29:59', { earlyOut: '15:30' })).toMatchObject({ earlyMark: true, earlyAllowed: false });
  });

  test('a late mark stays, a short day is still a half day, and staying to the end is a normal day', () => {
    expect(day('09:40:00', '15:30:00', { earlyOut: '15:30' })).toMatchObject({ status: 'present', lateMark: true, earlyMark: false });
    expect(day('12:00:00', '15:30:00', { earlyOut: '15:30' }).status).toBe('half_day');
    expect(day('09:00:00', '17:00:00', { earlyOut: '15:30' })).toMatchObject({ status: 'present', isEarly: false, earlyMark: false, earlyAllowed: false });
    expect(computeDay({ date, today, earlyOut: '15:30' }).status).toBe('absent');
  });

  test('a night shift: the approved time is the next morning', () => {
    const shift = { ...FALLBACK_SHIFT, start: '22:00', end: '06:00' };
    const punches = [
      { type: 'in', at: new Date('2027-03-01T22:00:00+05:30'), status: 'accepted' },
      { type: 'out', at: new Date('2027-03-02T05:00:00+05:30'), status: 'accepted' },
    ];
    expect(computeDay({ date, today, shift, punches }).earlyMark).toBe(true);
    expect(computeDay({ date, today, shift, punches, earlyOut: '05:00' }).earlyMark).toBe(false);
    expect(computeDay({ date, today, shift, punches, earlyOut: '05:30' }).earlyMark).toBe(true);
  });
});
describe('Leave early API', () => {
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

  let admin; let hr; let hr2; let alice; let bob; let head; let otherHead;
  let aliceP; let bobP; let hrP;

  beforeEach(async () => {
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    admin = await makeUser('Admin', 'admin');
    hr = await makeUser('Hema HR', 'staff', team('hr'));
    hr2 = await makeUser('Hari HR', 'staff', team('hr'));
    alice = await makeUser('Alice', 'staff', team('sales'));
    bob = await makeUser('Bob', 'staff', team('sales'));
    head = await makeUser('Sales Head', 'staff', team('sales', { isHead: true }));
    otherHead = await makeUser('Proc Head', 'staff', team('procurement', { isHead: true }));
    const mk = async (who) => (await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2025-01-01' })).body.employee;
    aliceP = await mk(alice);
    bobP = await mk(bob);
    await mk(head);
    hrP = await mk(hr);
  });

  /** `mins` before that day's closing time, 'HH:mm'. */
  const before = (date, mins) => {
    const [h, m] = shiftOn(date, FALLBACK_SHIFT).end.split(':').map(Number);
    const t = h * 60 + m - mins;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  const DAY = futureWorkday();
  const ask = (who, body = {}) => {
    const date = body.date || DAY;
    return who.agent.post('/api/v1/hr/me/early-leave').send({
      clientRequestId: cid(), date, leaveAt: before(date, 90), reason: "Doctor's appointment", ...body,
    });
  };
  const decide = (who, r, decision = 'approved', note = '') => who.agent.post(`/api/v1/hr/early-leave/${r.id}/decide`).send({ decision, rev: r.rev, note });
  const profile = () => EmployeeProfile.findById(aliceP.id).lean();
  // Fixed days for rules that depend on the clock: Mon 1 – Wed 10 March 2027, 9 AM – 5 PM.
  const MORNING = new Date('2027-03-01T10:00:00+05:30');
  const askAt = async (date, leaveAt, now = MORNING, extra = {}) => applyEarlyLeave(alice.user, await profile(), {
    clientRequestId: cid(), date, leaveAt, reason: 'Bank work', ...extra,
  }, { now });

  test('no token → 401, never 200', async () => {
    for (const p of ['me/early-leave', 'me/early-leave/options', 'early-leave/inbox']) {
      expect((await request(server).get(`/api/v1/hr/${p}`)).status).toBe(401);
    }
  });

  test('double submit, one after another and at the same time, gives ONE request and one alert', async () => {
    const body = { clientRequestId: cid() };
    const results = await Promise.all([1, 2, 3].map(() => ask(alice, body)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect((await ask(alice, body)).body.replay).toBe(true);
    expect(await EarlyLeaveRequest.countDocuments({})).toBe(1);
    expect(results[0].body.request).toMatchObject({ status: 'pending_head', minutesEarly: 90 });
    const alerts = await HrNotification.find({ type: 'approval_waiting' }).lean();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toBe('Leave early waiting for your answer');
    expect(alerts[0].body).toMatch(/^Alice asked to leave at \d+:30 PM: /);
    // It can show on a locked phone, so never the reason.
    expect(alerts[0].body).not.toMatch(/Doctor/);
  });

  test('parallel different requests: one a day, and never more than two in a month', async () => {
    const same = await Promise.allSettled([askAt('2027-03-02', '15:30'), askAt('2027-03-02', '16:00')]);
    expect(same.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(same.find((r) => r.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    const more = await Promise.allSettled(['2027-03-03', '2027-03-04', '2027-03-05'].map((d) => askAt(d, '15:30')));
    expect(more.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of more.filter((x) => x.status === 'rejected')) expect(r.reason.message).toMatch(/used your 2 early leavings/);
    expect(await EarlyLeaveRequest.countDocuments({})).toBe(2);
    // Another month has its own two.
    expect((await askAt('2027-04-01', '15:30', new Date('2027-03-31T10:00:00+05:30'))).replay).toBe(false);
  });

  test('a rejected or cancelled one gives the turn back', async () => {
    const a = (await askAt('2027-03-02', '15:30')).request;
    await askAt('2027-03-03', '15:30');
    await expect(askAt('2027-03-04', '15:30')).rejects.toMatchObject({ statusCode: 422 });
    await decideEarlyLeave(head.user, a.id, { decision: 'rejected', note: 'Busy day', rev: a.rev });
    const c = (await askAt('2027-03-04', '15:30')).request;
    await cancelEarlyLeave(alice.user, c.id, { now: MORNING });
    expect((await askAt('2027-03-04', '16:00')).replay).toBe(false);
  });

  test('the server checks the time: 2 hours at most, not within the free minutes, not passed, not a past day', async () => {
    const d = '2027-03-01';
    await expect(askAt(d, '14:59')).rejects.toThrow(/at most 120 minutes early.*half-day leave/);
    await expect(askAt(d, '08:00')).rejects.toMatchObject({ statusCode: 422 });
    await expect(askAt(d, '18:00')).rejects.toMatchObject({ statusCode: 422 });
    await expect(askAt(d, '16:50')).rejects.toThrow(/without asking/);
    await expect(askAt(d, '15:30', new Date('2027-03-01T15:30:00+05:30'))).rejects.toThrow(/already passed/);
    await expect(askAt('2027-02-26', '15:30')).rejects.toThrow(/Ask before you leave/);
    await expect(askAt('2027-04-05', '15:30')).rejects.toThrow(/30 days ahead/);
    await expect(askAt('2027-03-07', '15:30')).rejects.toThrow(/day off/); // Sunday
    await expect(askAt(d, '3:30 PM')).rejects.toMatchObject({ statusCode: 400 });
    await expect(askAt('2027-02-30', '15:30')).rejects.toMatchObject({ statusCode: 400 });
    await expect(askAt(d, '15:30', MORNING, { reason: ' ' })).rejects.toMatchObject({ statusCode: 400 });
    expect(await EarlyLeaveRequest.countDocuments({})).toBe(0);
    expect((await askAt(d, '15:00')).request.minutesEarly).toBe(120);
  });

  test('HR changes both limits; 0 a month switches it off', async () => {
    const save = async (body) => {
      const { settings } = (await hr.agent.get('/api/v1/hr/settings')).body;
      const patch = await import('../services/hr/settings.js');
      return patch.updateHrSettings(hr.user, body, { rev: settings.rev });
    };
    expect((await hr.agent.get('/api/v1/hr/settings')).body.settings).toMatchObject({ earlyLeaveMaxMinutes: 120, earlyLeavePerMonth: 2 });
    await save({ earlyLeaveMaxMinutes: 60, earlyLeavePerMonth: 1 });
    await expect(askAt('2027-03-02', '15:30')).rejects.toThrow(/at most 60 minutes/);
    await askAt('2027-03-02', '16:00');
    await expect(askAt('2027-03-03', '16:00')).rejects.toThrow(/used your 1 early leaving for/);
    await save({ earlyLeavePerMonth: 0 });
    await expect(askAt('2027-04-01', '16:30', new Date('2027-03-31T10:00:00+05:30'))).rejects.toThrow(/not switched on/);
    await expect(save({ earlyLeaveMaxMinutes: 999 })).rejects.toBeTruthy();
  });

  test('the form is told what it may offer', async () => {
    const get = async () => (await alice.agent.get(`/api/v1/hr/me/early-leave/options?date=${DAY}`)).body.options;
    expect(await get()).toMatchObject({ ok: true, why: '', maxMinutes: 120, perMonth: 2, used: 0, request: null, end: shiftOn(DAY, FALLBACK_SHIFT).end });
    const r = (await ask(alice)).body.request;
    expect(await get()).toMatchObject({ ok: false, used: 1, request: { id: r.id, status: 'pending_head' } });
    expect((await alice.agent.get('/api/v1/hr/me/early-leave/options')).status).toBe(200);
    expect((await alice.agent.get('/api/v1/hr/me/early-leave/options?date=soon')).status).toBe(400);
  });

  test('the head\'s one answer decides it; replay, stale rev and a second person change nothing', async () => {
    const r = (await ask(alice)).body.request;
    expect((await decide(head, { ...r, rev: 7 })).status).toBe(409);
    expect((await decide(otherHead, r)).status).toBe(404);
    expect((await decide(bob, r)).status).toBe(404);
    expect((await decide(alice, r)).status).toBe(404);
    const both = await Promise.all([decide(head, r), decide(hr, r)]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    const winner = both[0].status === 200 ? head : hr;
    expect((await decide(winner, r)).body.replay).toBe(true);
    const row = await EarlyLeaveRequest.findById(r.id).lean();
    expect(row).toMatchObject({ status: 'approved' });
    expect(row.decisions).toHaveLength(1);
    const told = await HrNotification.find({ type: 'early_leave_decided' }).lean();
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ title: 'Leave early approved', path: '/leave' });
    expect(await HrAuditLog.countDocuments({ entityId: row._id })).toBe(2);
    const seen = (await alice.agent.get('/api/v1/hr/me/notifications')).body.items?.find((n) => n.type === 'early_leave_decided');
    expect(seen?.openPath).toBe(`/request/early_leave/${r.id}`);
  });

  test('HR sees and answers a request that still waits for the head; a rejection needs a reason', async () => {
    const r = (await ask(alice)).body.request;
    const inbox = async (who) => (await who.agent.get('/api/v1/hr/early-leave/inbox'));
    expect((await inbox(head)).body.items.map((i) => i.id)).toEqual([r.id]);
    expect((await inbox(hr)).body.items[0]).toMatchObject({ id: r.id, employeeName: 'Alice' });
    expect((await inbox(otherHead)).body.items).toHaveLength(0);
    expect((await inbox(bob)).status).toBe(403);
    expect((await decide(hr, r, 'rejected')).status).toBe(400);
    expect((await decide(hr, r, 'rejected', 'Stock count today')).body.request.status).toBe('rejected');
    expect((await inbox(head)).body.items).toHaveLength(0);
  });

  test('HR cannot answer their own; an admin can. A head\'s own goes to HR', async () => {
    const mine = (await ask(hr)).body.request;
    expect(mine.status).toBe('pending_hr');
    expect((await decide(hr, mine)).status).toBe(403);
    expect((await decide(admin, mine)).status).toBe(200);
    const heads = (await ask(head)).body.request;
    expect(heads.status).toBe('pending_hr');
    expect((await decide(head, heads)).status).toBe(404);
    expect((await decide(hr, heads)).status).toBe(200);
    void hrP;
  });

  test('others cannot read or cancel it', async () => {
    const r = (await ask(alice)).body.request;
    expect((await bob.agent.get(`/api/v1/hr/early-leave/${r.id}`)).status).toBe(404);
    expect((await bob.agent.post(`/api/v1/hr/me/early-leave/${r.id}/cancel`).send({})).status).toBe(404);
    expect((await bob.agent.post(`/api/v1/hr/early-leave/${r.id}/cancel`).send({})).status).toBe(403);
    expect((await bob.agent.get(`/api/v1/hr/employees/${aliceP.id}/early-leave`)).status).toBe(404);
    expect((await alice.agent.get(`/api/v1/hr/early-leave/${r.id}`)).body.request.id).toBe(r.id);
    expect((await hr.agent.get(`/api/v1/hr/employees/${aliceP.id}/early-leave`)).body.items).toHaveLength(1);
    expect((await alice.agent.post(`/api/v1/hr/me/early-leave/${r.id}/cancel`).send({})).body.request.status).toBe('cancelled');
    expect((await alice.agent.post(`/api/v1/hr/me/early-leave/${r.id}/cancel`).send({})).body.replay).toBe(true);
    void bobP;
  });

  test('a day with leave or afternoon on-duty cannot have it; a home day can', async () => {
    const od = (body) => alice.agent.post('/api/v1/hr/me/on-duty').send({ clientRequestId: cid(), reason: 'Customer site', ...body });
    const d2 = futureWorkday(9);
    expect((await od({ from: DAY, session: 'full' })).status).toBe(201);
    expect((await ask(alice)).status).toBe(422);
    expect((await od({ from: d2, session: 'full', kind: 'work_from_home' })).status).toBe(201);
    expect((await ask(alice, { date: d2 })).status).toBe(201);
  });

  test('attendance: approving after they left takes the mark off, cancelling puts it back', async () => {
    const date = pastWorkday(3);
    const { start } = shiftOn(date, FALLBACK_SHIFT);
    const leaveAt = before(date, 90);
    const punch = (type, hhmm) => {
      const at = new Date(`${date}T${hhmm}:00+05:30`);
      return { employee: aliceP.id, clientPunchId: cid(), type, at, receivedAt: at, date, source: 'app', status: 'accepted' };
    };
    const r = (await askAt(date, leaveAt, new Date(`${date}T${start}:00+05:30`))).request;
    await AttendancePunch.insertMany([punch('in', start), punch('out', leaveAt)]);
    await recomputeDays(aliceP.id, date, date);
    const row = () => AttendanceDay.findOne({ employee: aliceP.id, date }).lean();
    const marks = async () => (await monthAttendanceSummary(aliceP.id, date.slice(0, 7))).earlyCount;
    expect(await row()).toMatchObject({ status: 'present', earlyMark: true });
    expect(await marks()).toBe(1);

    expect((await decide(head, r)).status).toBe(200);
    expect(await row()).toMatchObject({ status: 'present', isEarly: true, earlyMark: false, earlyAllowed: true });
    expect(await marks()).toBe(0);
    const detail = (await alice.agent.get(`/api/v1/hr/me/attendance/${date}`)).body;
    expect((detail.detail || detail).leaveEarly).toHaveLength(1);

    // The time has come, so only HR can cancel it now.
    expect((await alice.agent.post(`/api/v1/hr/me/early-leave/${r.id}/cancel`).send({})).status).toBe(422);
    expect((await hr.agent.post(`/api/v1/hr/early-leave/${r.id}/cancel`).send({ reason: 'Mistake' })).status).toBe(200);
    expect(await row()).toMatchObject({ earlyMark: true, earlyAllowed: false });
  });
});
