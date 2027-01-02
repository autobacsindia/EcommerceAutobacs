/**
 * Resignation / exit (services/hr/exit/exitService.js).
 *
 * What must hold:
 *   - HR/admin only (employee, team head → 403/404; no token → 401); own record refused
 *   - record → employee 'notice' + exitDate; a retried save gives the same case, no second one
 *   - money: the last month is paid by payroll, pro-rated to the last day; any
 *     amount in the request body is ignored
 *   - the last day cannot move into/out of a month whose payroll is locked (409)
 *   - withdraw → back to 'active', exitDate cleared; the case is kept (no delete)
 *   - complete → only on/after the last day; employee 'exited'; twice = one change
 *   - stale rev → 409; every change writes an audit row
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
const real = await import('../services/hr/attendance/index.js');
jest.unstable_mockModule('../services/hr/payroll/attendanceSource.js', () => ({
  monthAttendanceSummary: async () => ({
    daysInMonth: 31, payableDays: 31, lopDays: 0, marks: 0, marksLopDays: 0, lateCount: 0, earlyCount: 0,
    absentUnapproved: 0, unresolvedDays: 0, shiftMinutes: 540,
  }),
  markMonthLocked: real.markMonthLocked,
  markMonthUnlocked: real.markMonthUnlocked,
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: ExitCase } = await import('../models/hr/ExitCase.js');
const { default: Payslip } = await import('../models/hr/Payslip.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { default: PayrollRun } = await import('../models/hr/PayrollRun.js');
const { notEmployedDays, countedFrom } = await import('../services/hr/attendance/employment.js');
const exitService = await import('../services/hr/exit/exitService.js');

const PW = 'SecurePass123!';
const MONTH = '2025-10';
const R = (rupees) => Math.round(rupees * 100);
let n = 0;
async function signIn(email) {
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    get: (u) => agent.get(u),
    post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf),
    patch: (u) => agent.patch(u).set('X-XSRF-TOKEN', csrf),
  };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });

describe('HR exit flow', () => {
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

  let hr; let alice; let head; let aliceP; let hrP;
  beforeEach(async () => {
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    hr = await makeUser('Hema HR', 'staff', team('hr'));
    alice = await makeUser('Alice', 'staff', team('sales'));
    head = await makeUser('Sales Head', 'staff', team('sales', { isHead: true }));
    const mk = async (who) => {
      const r = await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2024-01-01' });
      expect(r.status).toBe(201);
      return r.body.employee;
    };
    aliceP = await mk(alice);
    hrP = await mk(hr);
    await EmployeeProfile.updateMany({}, { $set: { status: 'active' } });
  });

  const resign = (body = {}, who = hr, emp = aliceP) => who.agent.post(`/api/v1/hr/employees/${emp.id}/exit`)
    .send({ type: 'resignation', resignedOn: '2025-09-15', lastDay: '2025-10-15', reason: 'Moving city', ...body });
  const profile = () => EmployeeProfile.findById(aliceP.id).lean();
  const comp = (code, rupees) => ({ code, label: code, monthlyPaise: R(rupees) });
  const addSalary = async () => {
    const s = await hr.agent.post(`/api/v1/hr/employees/${aliceP.id}/salary`)
      .send({ effectiveFrom: '2025-01', reason: 'Joining salary', components: [comp('basic', 15500), comp('hra', 6200), comp('special', 9300)] });
    expect(s.status).toBe(201);
  };

  test('no token → 401; employee and team head cannot record or list exits', async () => {
    expect((await request(server).get('/api/v1/hr/exits')).status).toBe(401);
    for (const who of [alice, head]) {
      expect((await who.agent.get('/api/v1/hr/exits')).status).toBe(403);
      expect([403, 404]).toContain((await resign({}, who)).status);
    }
    expect(await ExitCase.countDocuments()).toBe(0);
  });

  test('HR cannot record their own exit', async () => {
    const r = await resign({}, hr, hrP);
    expect(r.status).toBe(403);
    expect(await ExitCase.countDocuments()).toBe(0);
  });

  test('bad input → 400 and nothing changes', async () => {
    for (const body of [
      { lastDay: '' }, { lastDay: '2025-02-30' }, { lastDay: '2025-09-01' }, // before resigning
      { lastDay: '2026-06-01' }, // over 180 days of notice
      { type: 'fired' }, { assets: 'laptop' }, { assets: [{ label: '' }] },
    ]) {
      const r = await resign(body);
      expect([JSON.stringify(body), r.status]).toEqual([JSON.stringify(body), 400]);
    }
    expect((await profile()).status).toBe('active');
  });

  test('record → notice + last day; a retried save returns the same case; audit row written', async () => {
    const r = await resign({ assets: [{ label: 'Laptop' }, { label: 'ID card', returned: true }] });
    expect(r.status).toBe(201);
    expect(r.body.exit).toMatchObject({ status: 'accepted', open: true, lastDay: '2025-10-15', noticeDays: 30, assets: [{ label: 'Laptop', returned: false }, { label: 'ID card', returned: true }] });
    expect(await profile()).toMatchObject({ status: 'notice', exitDate: '2025-10-15' });
    const again = await resign();
    expect([again.status, again.body.exit.id]).toEqual([201, r.body.exit.id]);
    expect(await ExitCase.countDocuments()).toBe(1);
    // A different exit while one is open is refused.
    expect((await resign({ lastDay: '2025-10-20' })).status).toBe(409);
    expect(await HrAuditLog.countDocuments({ action: 'exit.recorded' })).toBe(1);
    const list = await hr.agent.get('/api/v1/hr/exits');
    expect(list.body.items).toEqual([expect.objectContaining({ id: r.body.exit.id, employeeName: 'Alice' })]);
    expect((await hr.agent.get(`/api/v1/hr/employees/${aliceP.id}/exit`)).body.exit.id).toBe(r.body.exit.id);
  });

  test('money: the last month is paid only up to the last day; amounts in the request are ignored', async () => {
    await addSalary();
    expect((await resign({ settlementPaise: R(999999), netPaise: 1 })).status).toBe(201);
    expect((await hr.agent.post(`/api/v1/hr/payroll/${MONTH}/prepare`).send({})).status).toBe(201);
    const slip = await Payslip.findOne({ employee: aliceP.id, month: MONTH }).lean();
    // ₹31,000 over 31 days, last day the 15th → 16 days not employed = ₹16,000 off.
    expect(slip.lines.find((l) => l.code === 'not_employed').amountPaise).toBe(R(16000));
    expect(slip.netPaise).toBe(slip.grossPaise - slip.deductionsPaise);
    expect(slip.netPaise).toBeLessThanOrEqual(R(15000));
  });

  test('the last day cannot move while that month\'s payroll is locked', async () => {
    await addSalary();
    const c = (await resign()).body.exit;
    expect((await hr.agent.post(`/api/v1/hr/payroll/${MONTH}/prepare`).send({})).status).toBe(201);
    const run = (await hr.agent.get(`/api/v1/hr/payroll/${MONTH}`)).body.run;
    const locked = await hr.agent.post(`/api/v1/hr/payroll/${MONTH}/lock`).send({ rev: run.rev });
    expect([locked.status, locked.body.message]).toEqual([200, undefined]);
    const move = await hr.agent.patch(`/api/v1/hr/exits/${c.id}`).send({ rev: c.rev, lastDay: '2025-11-05', reason: 'Asked to stay longer' });
    expect(move.status).toBe(409);
    expect((await hr.agent.post(`/api/v1/hr/exits/${c.id}/withdraw`).send({ rev: c.rev, reason: 'Stays on' })).status).toBe(409);
    expect(await profile()).toMatchObject({ status: 'notice', exitDate: '2025-10-15' });
  });

  test('change the last day and tick assets; stale rev → 409', async () => {
    const c = (await resign({ assets: [{ label: 'Laptop' }] })).body.exit;
    const moved = await hr.agent.patch(`/api/v1/hr/exits/${c.id}`).send({ rev: c.rev, lastDay: '2025-10-25', reason: 'Handover needs longer' });
    expect([moved.status, moved.body.exit.lastDay, moved.body.exit.noticeDays]).toEqual([200, '2025-10-25', 40]);
    expect((await profile()).exitDate).toBe('2025-10-25');
    expect((await hr.agent.patch(`/api/v1/hr/exits/${c.id}`).send({ rev: c.rev, assets: [{ label: 'Laptop', returned: true }] })).status).toBe(409);
    const ticked = await hr.agent.patch(`/api/v1/hr/exits/${c.id}`).send({ rev: moved.body.exit.rev, assets: [{ label: 'Laptop', returned: true }] });
    expect([ticked.status, ticked.body.exit.assets[0].returned]).toEqual([200, true]);
    expect((await hr.agent.patch(`/api/v1/hr/exits/${c.id}`).send({ rev: ticked.body.exit.rev, lastDay: '2025-10-26' })).status).toBe(400); // reason needed
    expect(await HrAuditLog.countDocuments({ action: 'exit.updated' })).toBe(2);
  });

  test('withdraw → active again, last day cleared, case kept; twice is a no-op', async () => {
    const c = (await resign()).body.exit;
    expect((await hr.agent.post(`/api/v1/hr/exits/${c.id}/withdraw`).send({ rev: c.rev })).status).toBe(400); // needs a reason
    const w = await hr.agent.post(`/api/v1/hr/exits/${c.id}/withdraw`).send({ rev: c.rev, reason: 'Decided to stay' });
    expect([w.status, w.body.exit.status, w.body.exit.open, w.body.replay]).toEqual([200, 'withdrawn', false, false]);
    expect(await profile()).toMatchObject({ status: 'active', exitDate: null });
    const again = await hr.agent.post(`/api/v1/hr/exits/${c.id}/withdraw`).send({ rev: c.rev, reason: 'Decided to stay' });
    expect([again.status, again.body.replay]).toEqual([200, true]);
    expect(await ExitCase.countDocuments()).toBe(1);
    expect(await HrAuditLog.countDocuments({ action: 'exit.withdrawn' })).toBe(1);
    // They can resign again later: a new case.
    expect((await resign({ resignedOn: '2025-11-01', lastDay: '2025-11-30' })).status).toBe(201);
    expect(await ExitCase.countDocuments()).toBe(2);
  });

  test('complete only on or after the last day; then exited, read-only; twice = one change', async () => {
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 5.5 * 3600_000 + 30 * 86_400_000).toISOString().slice(0, 10);
    const c = (await hr.agent.post(`/api/v1/hr/employees/${aliceP.id}/exit`)
      .send({ resignedOn: today, lastDay: later, reason: 'Still serving notice' })).body;
    const early = await hr.agent.post(`/api/v1/hr/exits/${c.exit.id}/complete`).send({ rev: c.exit.rev });
    expect(early.status).toBe(422);
    const withdraw = await hr.agent.post(`/api/v1/hr/exits/${c.exit.id}/withdraw`).send({ rev: c.exit.rev, reason: 'Reset for test' });
    expect(withdraw.status).toBe(200);

    const x = (await resign()).body.exit;
    const done = await hr.agent.post(`/api/v1/hr/exits/${x.id}/complete`).send({ rev: x.rev });
    expect([done.status, done.body.exit.status, done.body.exit.open]).toEqual([200, 'settled', false]);
    expect(await profile()).toMatchObject({ status: 'exited', exitDate: '2025-10-15' });
    const twice = await hr.agent.post(`/api/v1/hr/exits/${x.id}/complete`).send({ rev: x.rev });
    expect([twice.status, twice.body.replay]).toEqual([200, true]);
    expect(await HrAuditLog.countDocuments({ action: 'exit.completed' })).toBe(1);
    expect((await hr.agent.post(`/api/v1/hr/exits/${x.id}/withdraw`).send({ rev: done.body.exit.rev, reason: 'Too late' })).status).toBe(409);
    expect((await hr.agent.get('/api/v1/hr/exits')).body.items).toEqual([]);
    expect((await hr.agent.get('/api/v1/hr/exits?status=all')).body.items).toHaveLength(2);
  });

  test('came back: the time away is a gap, never absent or paid; the past stays; employees and heads are refused', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP.id }, { $set: { status: 'exited', exitDate: '2025-10-10' } });
    const before = await profile();
    const back = (who, body = {}) => who.agent.post(`/api/v1/hr/employees/${aliceP.id}/rejoin`).send({ rejoinDate: '2025-10-21', reason: 'Joined us again', ...body });
    expect((await back(alice)).status).toBe(403);
    expect((await back(head)).status).toBe(403);
    for (const bad of [{ rejoinDate: '2025-10-10' }, { rejoinDate: '2099-01-01' }, { rejoinDate: 'x' }, { reason: '' }]) expect((await back(hr, bad)).status).toBe(400);
    expect((await profile()).status).toBe('exited');

    const r = await back(hr);
    expect(r.status).toBe(200);
    expect(r.body.employee).toMatchObject({ status: 'active', exitDate: null, joinDate: before.joinDate, gaps: [{ from: '2025-10-11', to: '2025-10-20' }] });
    expect((await back(hr)).status).toBe(409);
    expect(await HrAuditLog.countDocuments({ action: 'employee.rejoined', reason: 'Joined us again' })).toBe(1);

    const now = await profile();
    expect(notEmployedDays('2025-10', now)).toBe(10);
    expect(notEmployedDays('2025-09', now)).toBe(notEmployedDays('2025-09', before));
    expect(notEmployedDays('2025-12', now)).toBe(0);
    expect(countedFrom(now)).toBe('2025-10-21');
    const view = await alice.agent.get(`/api/v1/hr/employees/${aliceP.id}/attendance?month=2025-10`);
    expect(view.status).toBe(200);
    const day = (d) => view.body.days.find((x) => x.date === d);
    expect(day('2025-10-15').outsideEmployment).toBe(true);
    expect(day('2025-10-22').outsideEmployment).toBeUndefined();
  });

  test('coming back into a month payroll has locked is refused', async () => {
    await EmployeeProfile.updateOne({ _id: aliceP.id }, { $set: { status: 'exited', exitDate: '2025-10-10' } });
    await PayrollRun.create({ month: '2025-11', status: 'locked', createdBy: hr.user._id, preparedBy: hr.user._id });
    const r = await hr.agent.post(`/api/v1/hr/employees/${aliceP.id}/rejoin`).send({ rejoinDate: '2025-11-03', reason: 'Joined us again' });
    expect(r.status).toBe(409);
    expect((await profile()).status).toBe('exited');
  });

  test('unknown or malformed exit id → 404', async () => {
    expect((await hr.agent.post('/api/v1/hr/exits/nope/withdraw').send({ rev: 0, reason: 'x x x' })).status).toBe(404);
    expect((await hr.agent.post(`/api/v1/hr/exits/${new mongoose.Types.ObjectId()}/complete`).send({ rev: 0 })).status).toBe(404);
  });

  test('two saves at once → one case', async () => {
    const [a, b] = await Promise.all([resign(), resign({ lastDay: '2025-10-20' })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await ExitCase.countDocuments()).toBe(1);
    expect(exitService.shapeExit(null)).toBeNull();
  });
});
