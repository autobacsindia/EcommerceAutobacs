/**
 * What HR and admins may change about attendance: a day's clock-ins (attendance/dayEdit.js),
 * whose shift starts when (workPlan.js), several people at once (bulkSetup.js), who need
 * not clock in, and which alerts reach them (notify/alertChoices.js).
 *
 * What must hold, for a day's clock-ins:
 *   - HR and admins only; an employee and a team head are refused; HR not their own day
 *   - the first entry is kept, marked with who and why; the history shows old → new
 *   - a day that would make no sense is refused and nothing at all changes
 *   - a retried save changes nothing twice; two people at once → the second is told
 *   - a payroll-locked month: the day is flagged, the lock stays
 * and for the rest: a change never alters a day before it starts.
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

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: HrShift } = await import('../models/hr/HrShift.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { markMonthLocked } = await import('../services/hr/attendance/index.js');
const { istInstant, istDate, addDays, weekday } = await import('../services/hr/attendance/time.js');
const { recomputeDays } = await import('../services/hr/attendance/dayService.js');
const { monthView } = await import('../services/hr/attendance/viewService.js');
const { computeDay } = await import('../services/hr/attendance/dayRules.js');
const workPlan = await import('../services/hr/attendance/workPlan.js');
const { sendMissedPunchReminders, deliverNotification, notifyEmployee } = await import('../services/hr/notify/index.js');
const { notifyHeads } = await import('../services/hr/attendance/reasonService.js');

const server = app.listen(0, '127.0.0.1');
const PW = 'SecurePass123!';
const API = '/api/v1/hr';
const DATE = '2026-12-15'; // a Tuesday, when the office was 10:00–18:00
const at = (hhmm, date = DATE) => istInstant(date, hhmm).toISOString();

let n = 0;
async function person(name, role, staff) {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  const send = (m) => (u, body) => agent[m](`${API}${u}`).set('X-XSRF-TOKEN', csrf).send(body);
  const profile = (await EmployeeProfile.create({
    name, user: user._id, team: staff?.team || '', status: 'active', employeeCode: `EMP-${n}`, createdBy: user._id, joinDate: '2020-01-01',
  })).toObject();
  return { user, profile, get: (u) => agent.get(`${API}${u}`), post: send('post'), put: send('put'), patch: send('patch') };
}
const team = (t, x = {}) => ({ team: t, active: true, ...x });
const saveId = () => `e-${new mongoose.Types.ObjectId()}`;

let admin; let hr; let alice; let head;
beforeAll(async () => { await Promise.all((await loadHrModels()).map((M) => M.init())); });
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});
beforeEach(async () => {
  admin = await person('Admin', 'admin');
  hr = await person('Hema', 'staff', team('hr'));
  alice = await person('Alice', 'staff', team('sales'));
  head = await person('Head', 'staff', team('sales', { isHead: true }));
});

/** Alice's day as she clocked it: in 10:40 (late), out 18:05. */
async function clocked(who = alice, times = { in: '10:40', out: '18:05' }) {
  const rows = [];
  for (const [type, t] of Object.entries(times)) {
    rows.push(await AttendancePunch.create({
      employee: who.profile._id, user: who.user._id, clientPunchId: saveId(), type, at: at(t), receivedAt: at(t), date: DATE, source: 'app', status: 'accepted',
    }));
  }
  return rows;
}
const url = (who = alice, date = DATE) => `/employees/${who.profile._id}/attendance/${date}`;
const edit = (actor, changes, x = {}, who = alice) => actor.put(url(who, x.date), { changes, reason: 'Phone was broken', clientEditId: saveId(), ...x });

test('HR changes a time: the day follows, the first entry is kept with who and why, and Alice is told', async () => {
  const [first] = await clocked();
  const r = await edit(hr, [{ id: String(first._id), at: at('10:02') }]);
  expect(r.status).toBe(200);
  expect(r.body.day).toMatchObject({ status: 'present', isLate: false, lateMark: false });

  const old = await AttendancePunch.findById(first._id).lean();
  expect(old).toMatchObject({ status: 'rejected', source: 'app' });
  expect(old.at.toISOString()).toBe(at('10:40'));
  expect(String(old.reviewedBy)).toBe(String(hr.user._id));
  expect(old.reviewNote).toMatch(/Phone was broken/);
  const now = await AttendancePunch.findOne({ employee: alice.profile._id, type: 'in', status: 'accepted' }).lean();
  expect(now).toMatchObject({ source: 'hr_manual' });
  expect(now.at.toISOString()).toBe(at('10:02'));

  const log = await HrAuditLog.findOne({ action: 'attendance.day_corrected' }).lean();
  expect(log).toMatchObject({ reason: 'Phone was broken', actorRole: 'hr', changes: [{ field: 'in', from: at('10:40'), to: at('10:02') }] });
  expect(await HrNotification.countDocuments({ employee: alice.profile._id, type: 'correction_decided' })).toBe(1);
});

test('the admin takes a whole wrong day off: absent, and both entries still stored', async () => {
  const rows = await clocked();
  const r = await edit(admin, rows.map((p) => ({ id: String(p._id), remove: true })));
  expect(r.status).toBe(200);
  expect(r.body.day.status).toBe('absent');
  expect(await AttendancePunch.countDocuments({ employee: alice.profile._id, status: 'rejected' })).toBe(2);
});

test('change, remove and add in one save', async () => {
  const [inn, out] = await clocked();
  const r = await edit(hr, [
    { id: String(inn._id), at: at('10:00') }, { id: String(out._id), remove: true },
    { type: 'break_start', at: at('13:00'), breakKind: 'lunch' }, { type: 'break_end', at: at('13:30') }, { type: 'out', at: at('18:30') },
  ]);
  expect(r.status).toBe(200);
  expect(r.body.day).toMatchObject({ breakMinutes: 30, workedMinutes: 510 });
});

test('who may not: an employee, a team head, HR on their own day. The admin may fix their own', async () => {
  const [mine] = await clocked();
  const change = [{ id: String(mine._id), at: at('10:00') }];
  expect((await edit(alice, change)).status).toBe(403);
  expect((await edit(head, change)).status).toBe(403);
  const [hrs] = await clocked(hr);
  expect((await edit(hr, [{ id: String(hrs._id), at: at('10:00') }], {}, hr)).status).toBe(403);
  expect((await AttendancePunch.findById(hrs._id)).status).toBe('accepted');
  const [adm] = await clocked(admin);
  expect((await edit(admin, [{ id: String(adm._id), at: at('10:00') }], {}, admin)).status).toBe(200);
  expect((await request(server).put(`${API}${url()}`).send({ changes: change })).status).not.toBe(200);
});

test('a day that makes no sense is refused whole: nothing changes, nothing is logged', async () => {
  const [inn, out] = await clocked();
  for (const changes of [
    [{ id: String(inn._id), remove: true }], // a clock-out with no clock-in
    [{ id: String(out._id), at: at('09:00') }], // out before in
    [{ type: 'in', at: at('12:00') }], // in twice
  ]) expect((await edit(hr, changes)).status).toBe(409);
  for (const [changes, x] of [
    [[], {}], ['no', {}], [[{ type: 'in', at: at('09:00', '2026-12-18') }], {}], [[{ type: 'in' }], {}],
    [[{ id: String(inn._id), at: at('10:00') }], { reason: ' ' }], [[{ id: String(inn._id), at: at('10:00') }], { clientEditId: 'x' }],
    [[{ id: String(inn._id), at: at('10:40') }], {}], // the same time
    [[{ type: 'in', at: at('10:00', '2099-01-01') }], { date: '2099-01-01' }],
  ]) expect((await edit(hr, changes, x)).status).toBe(400);
  expect(await AttendancePunch.countDocuments({ status: 'accepted' })).toBe(2);
  expect(await AttendancePunch.countDocuments()).toBe(2);
  expect(await HrAuditLog.countDocuments({ action: 'attendance.day_corrected' })).toBe(0);
});

test("another person's entry, and one held for a check, cannot be changed here", async () => {
  await clocked();
  const [other] = await clocked(head);
  expect((await edit(hr, [{ id: String(other._id), at: at('10:00') }])).status).toBe(409);
  await AttendancePunch.updateOne({ _id: other._id }, { $set: { status: 'pending_review' } });
  const r = await edit(hr, [{ id: String(other._id), at: at('10:00') }], {}, head);
  expect(r.status).toBe(409);
  expect(r.body.message || r.body.error).toMatch(/waiting for a check/);
});

test('a retried save changes nothing twice; a second person with the old screen is told to reload', async () => {
  const [inn] = await clocked();
  const body = { changes: [{ id: String(inn._id), at: at('10:00') }], reason: 'Phone was broken', clientEditId: saveId() };
  const [a, b] = await Promise.all([hr.put(url(), body), hr.put(url(), body)]);
  expect([a.status, b.status].sort()).toEqual([200, 200]);
  expect((await hr.put(url(), body)).body.replay).toBe(true);
  expect((await edit(admin, body.changes)).status).toBe(409);
  expect(await AttendancePunch.countDocuments({ type: 'in', status: 'accepted' })).toBe(1);
  expect(await HrAuditLog.countDocuments({ action: 'attendance.day_corrected' })).toBe(1);
  expect(await HrNotification.countDocuments({ type: 'correction_decided' })).toBe(1);
});

test('a month payroll has locked: the day is corrected and flagged for arrears, still locked', async () => {
  const [inn] = await clocked();
  expect((await edit(hr, [{ id: String(inn._id), at: at('10:30') }])).status).toBe(200);
  await markMonthLocked('2026-12');
  const live = await AttendancePunch.findOne({ type: 'in', status: 'accepted' });
  const r = await edit(hr, [{ id: String(live._id), at: at('10:00') }]);
  expect(r.status).toBe(200);
  expect(r.body.day).toMatchObject({ payrollLocked: true, changedAfterLock: true });
  expect((await AttendanceDay.findOne({ date: DATE })).payrollLocked).toBe(true);
});

// ── Shifts by date ───────────────────────────────────────────────────────────
const TODAY = () => istDate(new Date());
const fresh = (who) => EmployeeProfile.findById(who.profile._id).lean();
const patch = async (actor, who, body) => actor.patch(`/employees/${who.profile._id}`, { rev: (await fresh(who)).rev, ...body });
const newShift = async (x = {}) => (await hr.post('/shifts', { name: 'Early', start: '07:00', end: '15:00', weeklyOff: [], ...x })).body.shift;
const dayOf = (who, date) => AttendanceDay.findOne({ employee: who.profile._id, date }).lean();

test('a shift from a chosen day: days before it keep the hours they were worked under, even when recalculated', async () => {
  await clocked();
  await recomputeDays(alice.profile._id, DATE, DATE);
  const before = await dayOf(alice, DATE);
  expect(before).toMatchObject({ isLate: true, lateMinutes: 40 });

  const shift = await newShift();
  const from = addDays(TODAY(), 3);
  const r = await patch(hr, alice, { shift: shift.id, shiftFrom: from, reason: 'New roster' });
  expect(r.status).toBe(200);
  expect(r.body.employee).toMatchObject({ shift: null, shiftChanges: [{ from, shift: shift.id }] });
  const saved = await fresh(alice);
  expect(workPlan.shiftIdOn(saved, addDays(from, -1))).toBe('');
  expect(workPlan.shiftIdOn(saved, from)).toBe(shift.id);

  await recomputeDays(alice.profile._id, DATE, DATE);
  expect(await dayOf(alice, DATE)).toMatchObject({ isLate: true, lateMinutes: 40, shift: null });
  const log = await HrAuditLog.findOne({ action: 'employee.updated' }).lean();
  expect(log.changes).toEqual([{ field: 'shift', from: 'Company hours', to: `Early (07:00–15:00) from ${from}` }]);
});

test('an older screen that sends the same shift with every save changes nothing, and keeps what is planned', async () => {
  const shift = await newShift();
  await patch(hr, alice, { shift: shift.id, shiftFrom: addDays(TODAY(), 3) });
  const r = await patch(hr, alice, { shift: null, designation: 'Advisor' });
  expect(r.status).toBe(200);
  expect(r.body.employee.shiftChanges).toHaveLength(1);
  expect((await patch(hr, alice, { shift: null })).status).toBe(200);
});

test('starting too far back, a closed shift, and HR moving their own past days are refused', async () => {
  const shift = await newShift();
  expect((await patch(hr, alice, { shift: shift.id, shiftFrom: addDays(TODAY(), -60) })).status).toBe(400);
  expect((await patch(hr, alice, { shift: shift.id, shiftFrom: 'soon' })).status).toBe(400);
  expect((await patch(hr, hr, { shift: shift.id, shiftFrom: addDays(TODAY(), -3) })).status).toBe(403);
  await HrShift.updateOne({ _id: shift.id }, { $set: { active: false } });
  expect((await patch(hr, alice, { shift: shift.id })).status).toBe(400);
  expect((await fresh(alice)).shiftChanges).toBeUndefined();
});

test('new times on a shift in use: the days before today keep the old times', async () => {
  const shift = await newShift({ start: '10:00', end: '18:00' });
  await EmployeeProfile.updateOne({ _id: alice.profile._id }, { $set: { shift: shift.id } });
  await clocked();
  await recomputeDays(alice.profile._id, DATE, DATE);
  const before = await dayOf(alice, DATE);
  const r = await hr.patch(`/shifts/${shift.id}`, { rev: 0, start: '11:00', end: '19:00' });
  expect(r.status).toBe(200);
  expect((await hr.patch(`/shifts/${shift.id}`, { rev: 1, start: '11:30' })).status).toBe(200);
  await recomputeDays(alice.profile._id, DATE, DATE);
  const after = await dayOf(alice, DATE);
  for (const f of ['status', 'lateMinutes', 'isLate', 'lateMark', 'earlyMark', 'workedMinutes']) expect(after[f]).toEqual(before[f]);
  const stored = await HrShift.findById(shift.id).lean();
  expect(stored.earlier).toHaveLength(1);
  expect(workPlan.shiftAsOf(stored, TODAY()).start).toBe('11:30');
  expect(workPlan.shiftAsOf(stored, addDays(TODAY(), -1)).start).toBe('10:00');
});

test('several people at once: each saved and logged; one who left is named; employees and heads are refused', async () => {
  const shift = await newShift();
  await EmployeeProfile.updateOne({ _id: head.profile._id }, { $set: { status: 'exited' } });
  const body = { employeeIds: [alice, head, hr].map((p) => String(p.profile._id)), set: { shift: shift.id, anywhereAllowed: true }, reason: 'Event week' };
  expect((await alice.post('/employees/attendance-setup', body)).status).toBe(403);
  expect((await head.post('/employees/attendance-setup', body)).status).toBe(403);
  const r = await admin.post('/employees/attendance-setup', body);
  expect(r.status).toBe(200);
  expect(r.body.saved).toHaveLength(2);
  expect(r.body.failed).toEqual([expect.objectContaining({ name: 'Head' })]);
  expect(await HrAuditLog.countDocuments({ action: 'employee.updated', reason: 'Event week' })).toBe(2);
  expect((await admin.post('/employees/attendance-setup', { ...body, set: { bank: { ifsc: 'X' } } })).status).toBe(400);
  expect((await admin.post('/employees/attendance-setup', { ...body, employeeIds: [] })).status).toBe(400);
});

// ── No clock-in needed ───────────────────────────────────────────────────────
test('an admin excused from clocking in: present from today, yesterday untouched; only an admin login may be', async () => {
  expect((await patch(admin, alice, { clockNeeded: false })).status).toBe(409);
  expect((await patch(alice, alice, { clockNeeded: false })).status).toBe(403);
  expect((await patch(hr, admin, { clockNeeded: false })).status).toBe(403);
  const r = await patch(admin, admin, { clockNeeded: false });
  expect(r.status).toBe(200);
  expect(r.body.employee.clockNeeded).toBe(false);
  // The app is told, so it does not ask them to clock in; everyone else still does.
  expect((await admin.get('/me/attendance/status')).body.clockNeeded).toBe(false);
  expect((await alice.get('/me/attendance/status')).body.clockNeeded).toBe(true);

  const p = await fresh(admin);
  // A Tuesday and the day before the start, worked out without any clock-in.
  const start = '2026-12-15';
  const free = { ...p, noClock: [{ from: start, to: null }] };
  const day = (date) => computeDay({ date, today: '2026-12-31', noClock: workPlan.noClockOn(free, date) });
  expect(day(start)).toMatchObject({ status: 'present', lateMark: false, earlyMark: false, needsReview: false });
  expect(day('2026-12-14').status).toBe('absent');
  expect(day('2026-12-20').status).toBe('weekly_off');
  const view = await monthView(free, '2026-12', new Date('2026-12-31T12:00:00Z'));
  expect(view.summary).toMatchObject({ presentDays: 15, absentDays: 12 });

  // Needed again from tomorrow.
  expect((await patch(admin, admin, { clockNeeded: true })).body.employee.clockNeeded).toBe(true);
  const after = await fresh(admin);
  expect(workPlan.noClockOn(after, TODAY())).toBe(true);
  expect(workPlan.noClockOn(after, addDays(TODAY(), 1))).toBe(false);
});

// ── Notifications ────────────────────────────────────────────────────────────
test('attendance chases neither admins nor HR, still everyone else, and whoever asked for it', async () => {
  const yesterday = addDays(TODAY(), -1);
  const forgot = (who) => AttendanceDay.create({ employee: who.profile._id, date: yesterday, month: yesterday.slice(0, 7), status: 'present', autoClosed: true });
  await Promise.all([admin, hr, alice].map(forgot));
  const told = async () => (await HrNotification.find({ type: 'missed_punch' }).lean()).map((x) => String(x.employee)).sort();
  await sendMissedPunchReminders();
  expect(await told()).toEqual([String(alice.profile._id)]);

  const alarms = async (who) => (await who.get('/me/attendance/status')).body;
  const off = { clockIn: false, clockOut: false, leftArea: false, breakOver: false };
  for (const who of [admin, hr]) expect(await alarms(who)).toMatchObject({ anywhereAllowed: true, alarms: { enabled: off } });
  expect(await alarms(alice)).toMatchObject({ anywhereAllowed: false, alarms: { enabled: { clockIn: true } } });

  expect((await hr.put(`/employees/${hr.profile._id}/alerts`, { clock: true })).body.alerts).toMatchObject({ clock: true, team: false });
  await sendMissedPunchReminders();
  expect(await told()).toEqual([String(alice.profile._id), String(hr.profile._id)].sort());
  expect((await alarms(hr)).alarms.enabled.clockIn).toBe(true);
});

test('who may set the choices: an admin anyone’s, HR their own, nobody else any', async () => {
  const url2 = (who) => `/employees/${who.profile._id}/alerts`;
  expect((await hr.get(url2(hr))).body.alerts).toEqual({ clock: false, team: false, tasks: true, news: true });
  expect((await admin.put(url2(hr), { team: true })).status).toBe(200);
  expect((await hr.put(url2(admin), { team: true })).status).toBe(403);
  expect((await alice.put(url2(alice), { news: false })).status).toBe(403);
  expect((await head.put(url2(alice), { news: false })).status).toBe(403);
  expect((await admin.put(url2(alice), { news: false })).status).toBe(409);
  expect((await admin.put(url2(hr), { team: 'yes' })).status).toBe(400);
  expect(await HrAuditLog.countDocuments({ action: 'employee.alerts' })).toBe(1);
});

test('a choice switched off keeps the phone quiet but the list complete; a waiting request always goes out', async () => {
  await admin.put(`/employees/${hr.profile._id}/alerts`, { news: false });
  const send = async (type) => {
    const r = await notifyEmployee({ employeeId: hr.profile._id, type, key: `${type}-${saveId()}`, title: 'T', body: 'B' });
    return (await deliverNotification(r.id)).status;
  };
  expect(await send('announcement')).toBe('muted');
  expect(await send('approval_waiting')).toBe('no_device'); // tried: this test person has no phone
  expect(await HrNotification.countDocuments({ employee: hr.profile._id })).toBe(2);
});

test('an unanswered alarm goes to the head, and to an admin only when they asked', async () => {
  const note = (key, watchers) => notifyHeads(alice.profile, { key, type: 'attendance_unanswered', title: 'T', body: 'B', watchers });
  expect((await note('a', [])).sent).toBe(1);
  expect((await note('b', [admin.profile])).sent).toBe(2);
});
