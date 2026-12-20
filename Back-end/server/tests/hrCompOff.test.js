/**
 * Comp-off (services/hr/leave/compOff.js).
 *
 * What must hold:
 *   - a full day worked on a weekly off / holiday earns 1 day, a short one ½, less nothing
 *   - the grant is idempotent per employee + worked day: re-runs (also in parallel) add nothing
 *   - attendance corrected / removed → a NEGATIVE ledger row (reversal), the grant row stays
 *   - unused credit lapses after compOffExpiryDays (HR setting), once, even when run again
 *   - apply / approve refuse leave the credits don't cover (none, already reserved,
 *     after the expiry, before the worked day)
 *   - HR grants / revokes by hand with a reason; staff cannot; replay = one row
 *   - the year-end close never carries or lapses comp-off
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
const { default: LeaveLedgerEntry } = await import('../models/hr/LeaveLedgerEntry.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { istToday, addDays, weekdayOf } = await import('../services/hr/leave/calendar.js');
const compOff = await import('../services/hr/leave/compOff.js');
const { yearEndClose } = await import('../services/hr/leave/balances.js');

const PW = 'SecurePass123!';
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
const cid = () => `c-${new mongoose.Types.ObjectId()}`;

const TODAY = istToday();
/** The nearest working day (not Sunday, the default weekly off) on/after `d`. */
const workday = (d) => (weekdayOf(d) === 0 ? addDays(d, 1) : d);
const at = (date) => new Date(`${date}T06:30:00Z`); // 12:00 IST that day

// ── Pure maths ────────────────────────────────────────────────────────────────
describe('comp-off maths', () => {
  const shift = { halfDayMinMinutes: 270, absentBelowMinutes: 120 };
  test('a full day earns 1 day, a short day ½, a token visit nothing; only off-day work counts', () => {
    expect(compOff.earnedHalves({ status: 'holiday_worked', workedMinutes: 480 }, shift)).toBe(2);
    expect(compOff.earnedHalves({ status: 'holiday_worked', workedMinutes: 270 }, shift)).toBe(2);
    expect(compOff.earnedHalves({ status: 'holiday_worked', workedMinutes: 200 }, shift)).toBe(1);
    expect(compOff.earnedHalves({ status: 'holiday_worked', workedMinutes: 60 }, shift)).toBe(0);
    expect(compOff.earnedHalves({ status: 'present', workedMinutes: 600 }, shift)).toBe(0);
  });

  test('leave uses credits earned before it, valid on its dates, earliest-expiring first', () => {
    const credits = compOff.creditsByDate([
      { workDate: '2027-01-03', reason: 'grant', compOffSource: 'attendance', deltaHalfDays: 2 },
      { workDate: '2027-01-10', reason: 'grant', compOffSource: 'attendance', deltaHalfDays: 2 },
    ]);
    const { credits: list, shortBy } = compOff.allocate(credits, [
      { id: 'a', from: '2027-01-12', to: '2027-01-12', halfDays: 2 },
      { id: 'b', from: '2027-02-20', to: '2027-02-20', halfDays: 2 }, // after the 3 Jan credit expired (60 d → 4 Mar is fine)
      { id: 'c', from: '2027-01-05', to: '2027-01-05', halfDays: 2 }, // before the 10 Jan credit was earned
    ], 60);
    // c (earliest leave) takes 3 Jan; a takes 10 Jan; b has nothing left.
    expect(list.map((c) => [c.workDate, c.used, c.left])).toEqual([['2027-01-03', 2, 0], ['2027-01-10', 2, 0]]);
    expect(Object.fromEntries(shortBy)).toEqual({ b: 2 });
    expect(compOff.allocate(credits, [{ id: 'x', from: '2027-03-15', to: '2027-03-15', halfDays: 1 }], 60).shortBy.get('x')).toBe(1);
  });

  test('a manual grant covers the day, a manual revoke does not let attendance grow back', () => {
    expect(compOff.attendanceTarget(2, 0)).toBe(2);
    expect(compOff.attendanceTarget(2, 2)).toBe(0);
    expect(compOff.attendanceTarget(2, 1)).toBe(1);
    expect(compOff.attendanceTarget(2, -2)).toBe(2); // the revoke row itself takes it back
  });
});

// ── API + ledger ──────────────────────────────────────────────────────────────
describe('comp-off API', () => {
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

  let hr; let alice; let bob; let aliceP; let bobP; let comp;

  beforeEach(async () => {
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    hr = await makeUser('Hema HR', 'staff', { team: 'hr', active: true });
    alice = await makeUser('Alice', 'staff', { team: 'sales', active: true });
    bob = await makeUser('Bob', 'staff', { team: 'sales', active: true });
    const mk = async (who) => (await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2025-01-01' })).body.employee;
    aliceP = await mk(alice);
    bobP = await mk(bob);
    expect((await hr.agent.post('/api/v1/hr/leave-types/seed-defaults')).status).toBe(200);
    comp = (await hr.agent.get('/api/v1/hr/leave-types')).body.items.find((t) => t.code === 'COMP');
    expect(comp).toMatchObject({ accrual: 'comp_off', annualQuotaHalfDays: 0 });
  });

  const workedOn = (emp, date, minutes, extra = {}) => AttendanceDay.create({
    employee: emp.id, date, month: date.slice(0, 7), status: 'holiday_worked', workedMinutes: minutes, ...extra,
  });
  const rowsOf = (emp) => LeaveLedgerEntry.find({ employee: emp.id, leaveType: comp.id }).sort({ _id: 1 }).lean();
  const summary = async (who) => (await who.agent.get('/api/v1/hr/me/comp-off')).body;
  const applyComp = (who, from, to = from, extra = {}) => who.agent.post('/api/v1/hr/me/leave').send({
    clientRequestId: cid(), leaveType: comp.id, from, to, ...extra,
  });
  const hrApprove = async (r) => hr.agent.post(`/api/v1/hr/leave/${r.id}/decide`).send({ decision: 'approved', rev: r.rev });

  describe('earning from attendance', () => {
    test('a full worked off-day is credited once, however often (and however concurrently) the job runs', async () => {
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      const first = await compOff.runCompOff();
      expect(first).toMatchObject({ granted: 2, reversed: 0, lapsed: 0 });
      await Promise.all([compOff.runCompOff(), compOff.runCompOff()]);
      expect((await compOff.runCompOff()).granted).toBe(0);
      const rows = await rowsOf(aliceP);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        deltaHalfDays: 2, reason: 'grant', workDate: d, compOffSource: 'attendance',
      });
      const s = await summary(alice);
      expect(s).toMatchObject({ enabled: true, expiryDays: 60, balance: 2, available: 2 });
      expect(s.credits).toEqual([expect.objectContaining({
        workDate: d, expiresOn: addDays(d, 60), earned: 2, left: 2, expired: false,
      })]);
      // Bob worked nothing: no rows.
      expect(await rowsOf(bobP)).toHaveLength(0);
    });

    test('a short day earns ½; a token visit nothing; a day under face review waits', async () => {
      await workedOn(aliceP, addDays(TODAY, -4), 200);
      await workedOn(bobP, addDays(TODAY, -4), 60);
      await workedOn(bobP, addDays(TODAY, -5), 480, { needsReview: true });
      await compOff.runCompOff();
      expect((await rowsOf(aliceP)).map((r) => r.deltaHalfDays)).toEqual([1]);
      expect(await rowsOf(bobP)).toHaveLength(0);
      // Review decided → credited on the next run.
      await AttendanceDay.updateOne({ employee: bobP.id, date: addDays(TODAY, -5) }, { $set: { needsReview: false } });
      await compOff.runCompOff();
      expect((await rowsOf(bobP)).map((r) => r.deltaHalfDays)).toEqual([2]);
    });

    test('today (still in progress) and days older than the expiry window are not credited', async () => {
      await workedOn(aliceP, TODAY, 480);
      await workedOn(aliceP, addDays(TODAY, -61), 480);
      await compOff.runCompOff();
      expect(await rowsOf(aliceP)).toHaveLength(0);
    });

    test('attendance corrected → reversed with a NEGATIVE row (nothing deleted); corrected back → credited again', async () => {
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      // HR corrects the day: the punches were wrong, nobody worked.
      await AttendanceDay.updateOne({ employee: aliceP.id, date: d }, { $set: { status: 'weekly_off', workedMinutes: 0 } });
      expect((await compOff.runCompOff()).reversed).toBe(2);
      let rows = await rowsOf(aliceP);
      expect(rows.map((r) => [r.deltaHalfDays, r.reason])).toEqual([[2, 'grant'], [-2, 'grant']]);
      expect((await summary(alice)).balance).toBe(0);
      expect((await compOff.runCompOff()).reversed).toBe(0); // idempotent
      // Corrected again to a half day.
      await AttendanceDay.updateOne({ employee: aliceP.id, date: d }, { $set: { status: 'holiday_worked', workedMinutes: 200 } });
      await compOff.runCompOff();
      rows = await rowsOf(aliceP);
      expect(rows.map((r) => r.deltaHalfDays)).toEqual([2, -2, 1]);
      expect(new Set(rows.map((r) => r.key)).size).toBe(3);
      expect((await summary(alice)).balance).toBe(1);
    });
  });

  describe('expiry', () => {
    test('unused credit lapses after the expiry days, once; what leave used is not lapsed', async () => {
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      // Take ½ day of it (a working day within the window).
      const leaveDay = workday(addDays(TODAY, 2));
      const r = await applyComp(alice, leaveDay, leaveDay, { firstHalfOnly: true });
      expect(r.status).toBe(201);
      expect((await hrApprove(r.body.request)).status).toBe(200);
      // 62 days after the worked day.
      const later = at(addDays(d, 62));
      const out = await compOff.runCompOff({ now: later });
      expect(out.lapsed).toBe(1);
      expect((await compOff.runCompOff({ now: later })).lapsed).toBe(0);
      const rows = await rowsOf(aliceP);
      expect(rows.filter((x) => x.reason === 'lapse').map((x) => x.deltaHalfDays)).toEqual([-1]);
      expect(rows.reduce((s, x) => s + x.deltaHalfDays, 0)).toBe(0); // +2 −1 use −1 lapse
      const s = (await alice.agent.get(`/api/v1/hr/me/comp-off`)).body;
      expect(s.credits[0]).toMatchObject({ earned: 2, used: 1, lapsed: 1, left: 0 });
    });

    test('the expiry is an HR setting', async () => {
      const cur = (await hr.agent.get('/api/v1/hr/settings')).body.settings;
      expect(cur.compOffExpiryDays).toBe(60);
      const res = await hr.agent.patch('/api/v1/hr/settings').send({ rev: cur.rev || 0, compOffExpiryDays: 10, reason: 'shorter' });
      expect(res.status).toBe(200);
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      expect((await summary(alice)).credits[0].expiresOn).toBe(addDays(d, 10));
      expect((await compOff.runCompOff({ now: at(addDays(d, 11)) })).lapsed).toBe(2);
      expect((await alice.agent.patch('/api/v1/hr/settings').send({ compOffExpiryDays: 300 })).status).toBe(403);
    });
  });

  describe('applying', () => {
    test('no credit → 422; with credit it applies and pending reserves it; more than left → 422', async () => {
      const day1 = workday(addDays(TODAY, 2));
      const day2 = workday(addDays(day1, 1));
      const none = await applyComp(alice, day1);
      expect(none.status).toBe(422);
      expect(none.body.message).toMatch(/Not enough Comp-off/);

      await workedOn(aliceP, addDays(TODAY, -3), 480);
      await compOff.runCompOff();
      const ok = await applyComp(alice, day1);
      expect(ok.status).toBe(201);
      expect(await summary(alice)).toMatchObject({ balance: 2, pending: 2, available: 0 });
      // Nothing left for a second day while the first is pending.
      expect((await applyComp(alice, day2)).status).toBe(422);
      // The leave-balances screen shows the same (all years, not the request year).
      const bal = (await alice.agent.get('/api/v1/hr/me/leave/balances')).body.items.find((i) => i.leaveType.code === 'COMP');
      expect(bal).toMatchObject({ balance: 2, pending: 2, available: 0, granted: 2 });
      // Approved → one 'use' row.
      expect((await hrApprove(ok.body.request)).status).toBe(200);
      expect((await rowsOf(aliceP)).filter((r) => r.reason === 'use').map((r) => r.deltaHalfDays)).toEqual([-2]);
      expect((await summary(alice)).balance).toBe(0);
    });

    test('leave after the credit expires, or before the worked day, is refused', async () => {
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      const tooLate = workday(addDays(d, 61));
      const res = await applyComp(alice, tooLate);
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/within 60 days/);
      const before = workday(addDays(d, -3));
      expect((await applyComp(alice, before)).status).toBe(422);
    });

    test('approve re-checks: a credit revoked while the request waited → 422, no use row', async () => {
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      const r = await applyComp(alice, workday(addDays(TODAY, 2)));
      expect(r.status).toBe(201);
      // The day turns out to be wrong; the reversal lands while the leave waits.
      await AttendanceDay.updateOne({ employee: aliceP.id, date: d }, { $set: { status: 'weekly_off', workedMinutes: 0 } });
      await compOff.runCompOff();
      const dec = await hrApprove(r.body.request);
      expect(dec.status).toBe(422);
      expect((await rowsOf(aliceP)).filter((x) => x.reason === 'use')).toHaveLength(0);
    });
  });

  describe('HR by hand', () => {
    const grant = (who, emp, body) => who.agent.post(`/api/v1/hr/employees/${emp.id}/comp-off`).send({ clientRequestId: cid(), reason: 'Worked at the customer site', ...body });

    test('HR grants with a reason; a replay is one row; staff cannot; one day earns at most 1 day', async () => {
      const d = addDays(TODAY, -2);
      const id = cid();
      const a = await grant(hr, aliceP, { workDate: d, halfDays: 2, clientRequestId: id });
      expect(a.status).toBe(201);
      expect(a.body.summary).toMatchObject({ balance: 2 });
      const again = await grant(hr, aliceP, { workDate: d, halfDays: 2, clientRequestId: id });
      expect([again.status, again.body.replay]).toEqual([200, true]);
      expect(await rowsOf(aliceP)).toHaveLength(1);
      expect((await grant(hr, aliceP, { workDate: d, halfDays: 1 })).status).toBe(422); // over 1 day
      expect((await grant(alice, aliceP, { workDate: d, halfDays: 2 })).status).toBe(403);
      expect((await grant(hr, aliceP, { workDate: d, halfDays: 2, reason: '' })).status).toBe(400);
      expect((await grant(hr, aliceP, { workDate: addDays(TODAY, 3), halfDays: 2 })).status).toBe(400);
      // Attendance for the same day later does NOT pay it twice.
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      expect((await summary(alice)).balance).toBe(2);
    });

    test('revoke takes back only what is unused, with a negative row', async () => {
      const d = addDays(TODAY, -3);
      await workedOn(aliceP, d, 480);
      await compOff.runCompOff();
      const r = await applyComp(alice, workday(addDays(TODAY, 2)), workday(addDays(TODAY, 2)), { firstHalfOnly: true });
      expect(r.status).toBe(201);
      expect((await grant(hr, aliceP, { workDate: d, halfDays: -2, reason: 'Wrong day' })).status).toBe(422);
      const ok = await grant(hr, aliceP, { workDate: d, halfDays: -1, reason: 'Was only half a day' });
      expect(ok.status).toBe(201);
      expect((await rowsOf(aliceP)).map((x) => [x.deltaHalfDays, x.compOffSource])).toEqual([[2, 'attendance'], [-1, 'manual']]);
      // The revoke stays: a re-run does not re-grant the attendance part.
      await compOff.runCompOff();
      expect((await summary(alice)).balance).toBe(1);
    });

    test('HR sees every employee\'s balance; staff cannot list them or read another person\'s', async () => {
      await workedOn(aliceP, addDays(TODAY, -3), 480);
      await compOff.runCompOff();
      const list = await hr.agent.get('/api/v1/hr/comp-off/balances');
      expect(list.status).toBe(200);
      expect(list.body.items).toEqual([expect.objectContaining({ employeeId: aliceP.id, balance: 2 })]);
      expect((await alice.agent.get('/api/v1/hr/comp-off/balances')).status).toBe(403);
      expect((await bob.agent.get(`/api/v1/hr/employees/${aliceP.id}/comp-off`)).status).toBe(404);
      expect((await hr.agent.get(`/api/v1/hr/employees/${aliceP.id}/comp-off`)).body.balance).toBe(2);
      expect((await request(server).get('/api/v1/hr/me/comp-off')).status).toBe(401);
    });
  });

  test('the year-end close never carries or lapses comp-off', async () => {
    await workedOn(aliceP, addDays(TODAY, -3), 480);
    await compOff.runCompOff();
    const y = Number(addDays(TODAY, -3).slice(0, 4));
    // Close is refused until the year is over, so run it as on 2 January of the next year.
    await yearEndClose(y, { now: new Date(`${y + 1}-01-02T06:00:00Z`) });
    expect((await rowsOf(aliceP)).map((r) => r.reason)).toEqual(['grant']);
  });

  test('a type cannot be switched to or from comp-off', async () => {
    const res = await hr.agent.patch(`/api/v1/hr/leave-types/${comp.id}`).send({ rev: comp.rev, accrual: 'yearly_upfront' });
    expect(res.status).toBe(400);
    expect((await hr.agent.post('/api/v1/hr/leave-types').send({ code: 'CO2', name: 'Second comp', accrual: 'comp_off' })).status).toBe(409);
  });
});
