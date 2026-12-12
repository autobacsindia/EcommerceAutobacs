/**
 * Sprocket's attendance and leave tools (services/sprocket/hrTools.js), on an
 * in-memory Mongo with the REAL HR services, so the access rules under test
 * are the HR module's own. No model involved: the tools are called directly.
 *
 * What must hold:
 *   - my_attendance: only the caller's own record; today's clock-in and late
 *     minutes, the month's late days and forgotten clock-outs, leave balance in
 *     DAYS; no HR profile → notSetUp (never a crash, never someone else's)
 *   - team_attendance missed_clock_out (the owner's own question): HR sees
 *     everyone, a head only their team, an ordinary member is refused
 *   - day: late / not in / on leave for HR; a future date is refused
 *   - on_leave: an ordinary member sees their own team only, never a reason
 *   - leave_requests: HR's inbox; a member is refused
 *   - person: a head sees their own team member, not another team's
 *   - month_late: counts late days per person
 *   - nothing returned carries salary, phone, PAN or a leave reason
 *   - each role is offered only the tools its data allows; HR tools for all
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrShift } = await import('../models/hr/HrShift.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { default: LeaveType } = await import('../models/hr/LeaveType.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: LeaveLedgerEntry } = await import('../models/hr/LeaveLedgerEntry.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { istInstant } = await import('../services/hr/attendance/time.js');
const { runTool, RefBook, toolsFor, validateInput } = await import('../services/sprocket/tools.js');

// Thursday 10 December 2026, 3 pm IST. Yesterday was a Wednesday: both working days.
const TODAY = '2026-12-10';
const YESTERDAY = '2026-12-09';
const NOW = istInstant(TODAY, '15:00');
const CREATOR = new mongoose.Types.ObjectId();

let n = 0;
async function user(name, staff, role = 'staff') {
  n += 1;
  const u = await User.create({
    name, email: `hr${n}@autobacs.test`, phone: '9876543210', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  return User.findById(u._id).lean(); // what `protect` hands the services
}
async function employee(u, team, extra = {}) {
  n += 1;
  return EmployeeProfile.create({
    name: u.name, user: u._id, team, employeeCode: `SP-${n}`, status: 'active', createdBy: CREATOR, phone: '9123456780', ...extra,
  });
}
async function punch(p, date, type, hhmm) {
  n += 1;
  const at = istInstant(date, hhmm);
  return AttendancePunch.create({
    employee: p._id, clientPunchId: `c-${n}`, type, at, receivedAt: at, date, status: 'accepted',
  });
}
const day = (p, date, x = {}) => AttendanceDay.create({
  employee: p._id, date, month: date.slice(0, 7), status: 'present', ...x,
});

/** Runs a tool as `u` and returns the parsed JSON plus the raw text. */
async function ask(u, name, input = {}) {
  const r = await runTool(name, input, { user: u, refs: new RefBook(), now: NOW });
  return { ...JSON.parse(r.content), raw: r.content, isError: r.isError };
}

let leaveType; let hr; let salesHead; let asha; let bala; let chitra; let omar; let noProfile;
let ashaP; let balaP; let chitraP; let omarP;

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all((await loadHrModels()).map((M) => M.init()));
});
afterAll(async () => { await dbHandler.closeDatabase(); });

beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
  await HrShift.create({
    name: 'Office', start: '10:00', end: '18:00', graceMinutes: 10, weeklyOff: [0], isDefault: true, createdBy: CREATOR,
  });
  leaveType = await LeaveType.create({ code: 'CL', name: 'Casual leave', createdBy: CREATOR });

  hr = await user('Hema HR', { team: 'hr' });
  salesHead = await user('Zed Head', { team: 'sales', isHead: true });
  asha = await user('Asha Nair', { team: 'sales', subRole: 'lead' });
  bala = await user('Bala Krishnan', { team: 'sales', subRole: 'lead' });
  chitra = await user('Chitra Menon', { team: 'sales', subRole: 'executive' });
  omar = await user('Omar Ali', { team: 'accounts' });
  noProfile = await user('New Joiner', { team: 'developer' });
  await employee(salesHead, 'sales');
  ashaP = await employee(asha, 'sales');
  balaP = await employee(bala, 'sales');
  chitraP = await employee(chitra, 'sales');
  omarP = await employee(omar, 'accounts');

  // Today: Asha in late at 10:25; Bala on time; Chitra on approved leave; Omar not in.
  await punch(ashaP, TODAY, 'in', '10:25');
  await day(ashaP, TODAY, { firstIn: istInstant(TODAY, '10:25'), isLate: true, lateMinutes: 25, lateMark: true });
  await punch(balaP, TODAY, 'in', '09:55');
  await LeaveRequest.create({
    number: 'LV-1', employee: chitraP._id, leaveType: leaveType._id, from: TODAY, to: '2026-12-11', halfDays: 4, year: 2026,
    days: [{ date: TODAY, halves: 2 }, { date: '2026-12-11', halves: 2 }], paid: true, reason: 'secret dentist visit',
    clientRequestId: 'cr-1', status: 'approved', requestedBy: CREATOR,
  });

  // Yesterday: Asha and Omar forgot to clock out (auto-closed at 6 pm); Bala clocked out.
  await day(ashaP, YESTERDAY, {
    firstIn: istInstant(YESTERDAY, '10:40'), lastOut: istInstant(YESTERDAY, '18:00'), isLate: true, lateMinutes: 40, lateMark: true, autoClosed: true,
  });
  await day(omarP, YESTERDAY, { firstIn: istInstant(YESTERDAY, '09:58'), lastOut: istInstant(YESTERDAY, '18:00'), autoClosed: true });
  await day(balaP, YESTERDAY, { firstIn: istInstant(YESTERDAY, '09:59'), lastOut: istInstant(YESTERDAY, '18:05') });

  // Asha's leave: 12 days granted (24 half-days), 2 used, a pending 1-day request with a private reason.
  await LeaveLedgerEntry.create({ employee: ashaP._id, leaveType: leaveType._id, year: 2026, deltaHalfDays: 24, reason: 'grant', key: 'g-asha' });
  await LeaveLedgerEntry.create({ employee: ashaP._id, leaveType: leaveType._id, year: 2026, deltaHalfDays: -4, reason: 'use', key: 'u-asha' });
  await LeaveRequest.create({
    number: 'LV-2', employee: ashaP._id, leaveType: leaveType._id, from: '2026-12-18', to: '2026-12-18', halfDays: 2, year: 2026,
    days: [{ date: '2026-12-18', halves: 2 }], paid: true, reason: 'private family matter',
    clientRequestId: 'cr-2', status: 'pending_hr', requestedBy: asha._id,
  });
});

const FORBIDDEN = /dentist|family matter|9876543210|9123456780|salary|panEnc|accountEnc/i;

describe('my_attendance — own record only', () => {
  it('today, the month and the leave balance in days', async () => {
    const r = await ask(asha, 'my_attendance');
    expect(r.today).toMatchObject({ date: TODAY, clockedIn: true, stillClockedIn: true, minutesLate: 25, shift: '10:00–18:00' });
    expect(r.today.firstIn).toMatch(/10:25/);
    expect(r.month.month).toBe('2026-12');
    expect(r.month.lateOn.map((d) => d.date)).toEqual(expect.arrayContaining([YESTERDAY, TODAY]));
    expect(r.month.forgotToClockOutOn.map((d) => d.date)).toEqual([YESTERDAY]);
    expect(r.leaveBalances).toEqual([{ leaveType: 'Casual leave', availableDays: 9, usedDays: 2, pendingDays: 1 }]);
    expect(r.recentLeaveRequests[0]).toMatchObject({ number: 'LV-2', days: 1, status: 'waiting for HR' });
    expect(r.raw).not.toMatch(FORBIDDEN);
  });

  it('never shows anyone else: Bala sees his own on-time day', async () => {
    const r = await ask(bala, 'my_attendance');
    expect(r.today.minutesLate).toBeUndefined(); // no stored day row for Bala today
    expect(r.month.lateOn).toEqual([]);
    expect(r.raw).not.toMatch(/Asha/);
  });

  it('no HR profile → notSetUp, not an error', async () => {
    const r = await ask(noProfile, 'my_attendance');
    expect(r.notSetUp).toBe(true);
    expect(r.isError).toBeUndefined();
  });

  it('a month that has not started is refused', async () => {
    expect((await ask(asha, 'my_attendance', { month: '2027-01' })).badInput).toBe(true);
  });
});

describe('team_attendance — missed clock-out', () => {
  it('HR sees everyone who forgot yesterday', async () => {
    const r = await ask(hr, 'team_attendance', { view: 'missed_clock_out' });
    expect(r.date).toBe(YESTERDAY);
    expect(r.count).toBe(2);
    expect(r.forgotToClockOut.map((p) => p.name).sort()).toEqual(['Asha Nair', 'Omar Ali']);
    expect(r.forgotToClockOut.every((p) => p.ref)).toBe(true); // HR can open /hr/employees
    expect(r.raw).not.toMatch(FORBIDDEN);
  });

  it('a team head sees only their own team, with no HR links', async () => {
    const r = await ask(salesHead, 'team_attendance', { view: 'missed_clock_out', date: YESTERDAY });
    expect(r.forgotToClockOut.map((p) => p.name)).toEqual(['Asha Nair']);
    expect(r.forgotToClockOut[0].ref).toBeUndefined();
  });

  it('an ordinary member is refused', async () => {
    expect((await ask(bala, 'team_attendance', { view: 'missed_clock_out' })).notAllowed).toBe(true);
  });

  it('HR can narrow it to one team', async () => {
    const r = await ask(hr, 'team_attendance', { view: 'missed_clock_out', team: 'accounts' });
    expect(r.forgotToClockOut.map((p) => p.name)).toEqual(['Omar Ali']);
  });
});

describe('team_attendance — a day, leave and requests', () => {
  it('day: who is late, not in and on leave today', async () => {
    const r = await ask(hr, 'team_attendance', { view: 'day' });
    expect(r.date).toBe(TODAY);
    expect(r.late).toEqual([expect.objectContaining({ name: 'Asha Nair', minutesLate: 25 })]);
    expect(r.onLeave.map((p) => p.name)).toEqual(['Chitra Menon']);
    expect(r.notIn.map((p) => p.name)).toEqual(expect.arrayContaining(['Omar Ali']));
    expect(r.notIn.map((p) => p.name)).not.toContain('Bala Krishnan');
  });

  it('a future date is refused', async () => {
    expect((await ask(hr, 'team_attendance', { view: 'day', date: '2026-12-25' })).badInput).toBe(true);
  });

  it('on_leave: a member sees their own team, never the reason', async () => {
    const r = await ask(omar, 'team_attendance', { view: 'on_leave' });
    expect(r.whoCanBeSeen).toBe('your team');
    expect(r.onLeave).toEqual([]); // Chitra is in sales, Omar in accounts
    const s = await ask(bala, 'team_attendance', { view: 'on_leave' });
    expect(s.onLeave).toEqual([expect.objectContaining({ name: 'Chitra Menon', days: 2, from: TODAY, to: '2026-12-11' })]);
    expect(s.raw).not.toMatch(FORBIDDEN);
  });

  it('leave_requests: HR sees the request without its reason; a member is refused', async () => {
    const r = await ask(hr, 'team_attendance', { view: 'leave_requests' });
    expect(r.requests).toEqual([expect.objectContaining({ name: 'Asha Nair', number: 'LV-2', days: 1 })]);
    expect(r.raw).not.toMatch(FORBIDDEN);
    expect((await ask(bala, 'team_attendance', { view: 'leave_requests' })).notAllowed).toBe(true);
  });

  it('month_late: late days per person', async () => {
    const r = await ask(hr, 'team_attendance', { view: 'month_late', month: '2026-12' });
    expect(r.mostLate[0]).toMatchObject({ name: 'Asha Nair', lateDays: 2, totalMinutesLate: 65, lateMarks: 2 });
    expect(r.peopleLateAtLeastOnce).toBe(1);
  });
});

describe('team_attendance — one person', () => {
  it('a head sees their own team member\'s month and leave', async () => {
    const r = await ask(salesHead, 'team_attendance', { view: 'person', name: 'asha' });
    expect(r.name).toBe('Asha Nair');
    expect(r.month.lateDays).toBe(2);
    expect(r.leaveBalances[0].availableDays).toBe(9);
    expect(r.raw).not.toMatch(FORBIDDEN);
  });

  it('a head cannot see another team\'s person', async () => {
    const r = await ask(salesHead, 'team_attendance', { view: 'person', name: 'Omar' });
    expect(r.notFound).toBe(true);
    expect(r.raw).not.toMatch(/autoClosed|lateDays/);
  });

  it('a name that matches two people asks which one', async () => {
    const asha2 = await user('Asha Varma', { team: 'accounts' });
    await employee(asha2, 'accounts');
    const r = await ask(hr, 'team_attendance', { view: 'person', name: 'Asha' });
    expect(r.ambiguous).toBe(true);
    expect(r.matches).toHaveLength(2);
  });
});

describe('which tools each person is offered', () => {
  const names = (u) => toolsFor(u).map((t) => t.name);
  it('everyone gets their own and team attendance', async () => {
    for (const u of [hr, salesHead, asha, omar, noProfile]) {
      expect(names(u)).toEqual(expect.arrayContaining(['my_attendance', 'team_attendance']));
    }
  });
  it('leads only for GTM, the admin and the marketing head; team view only for heads and the admin', async () => {
    const admin = await user('Owner', null, 'admin');
    expect(names(omar)).not.toContain('my_leads');
    expect(names(omar)).not.toContain('team_issues');
    expect(names(asha)).toContain('my_leads');
    expect(names(asha)).not.toContain('team_issues');
    expect(names(salesHead)).toEqual(expect.arrayContaining(['my_leads', 'team_issues']));
    expect(names(admin)).toEqual(expect.arrayContaining(['my_leads', 'team_issues']));
    // Same role → the very same array, so the prompt prefix caches.
    expect(toolsFor(asha)).toBe(toolsFor(bala));
  });
  it('a view that does not exist is never run', () => {
    expect(validateInput('team_attendance', { view: 'salaries' })).toBeNull();
    expect(validateInput('team_attendance', {})).toBeNull();
  });
});
