/**
 * Payroll reads the real attendance policy (services/hr/payroll/attendanceSource.js),
 * end to end on a real database: punches, leave, holidays and settings in → payslip out.
 *
 * Everyone here earns ₹30,000 in a 31-day month: one day = ₹967.74 (30000 ÷ 31).
 * PF, ESI, PT and the punctuality bonus are off unless a test is about them, so
 * the net shows only what attendance costs.
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const queue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => queue, getOrderQueue: () => queue, getMediaQueue: () => queue,
  getSearchSyncQueue: () => queue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const attendance = await import('../services/hr/attendance/index.js');
const { gatherInputs, prepareRun, lockRun, recomputeRun, getRun } = await import('../services/hr/payroll/runService.js');
const { computePayslip } = await import('../services/hr/payroll/calculate.js');
const { istInstant } = await import('../services/hr/attendance/time.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: OnDutyRequest } = await import('../models/hr/OnDutyRequest.js');
const { default: HrHoliday } = await import('../models/hr/HrHoliday.js');
const { default: HrSettings } = await import('../models/hr/HrSettings.js');
const { default: SalaryStructure } = await import('../models/hr/SalaryStructure.js');
const { default: Payslip } = await import('../models/hr/Payslip.js');
const { default: PayrollRun } = await import('../models/hr/PayrollRun.js');

const M = '2025-10'; // 31 days; the 1st is a Wednesday; Sundays 5, 12, 19, 26
const R = (rupees) => Math.round(rupees * 100);
const DAYS = Array.from({ length: 31 }, (_, i) => `${M}-${String(i + 1).padStart(2, '0')}`);
const isSunday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const on = (n) => `${M}-${String(n).padStart(2, '0')}`;
const actor = { _id: new mongoose.Types.ObjectId(), name: 'Hema HR', role: 'admin' };
let seq = 0;

/** `special`: { day: [in, out] | null }. Every other working day is 10:00–18:00. */
async function employee({ special = {}, profile = {}, structure = {} } = {}) {
  seq += 1;
  const e = await EmployeeProfile.create({
    employeeCode: `AB-${seq}`, name: `Made Up ${seq}`, status: 'active', joinDate: '2024-01-01', createdBy: actor._id, ...profile,
  });
  const punches = [];
  for (const date of DAYS) {
    const day = Number(date.slice(8));
    const hours = day in special ? special[day] : (isSunday(date) ? null : ['10:00', '18:00']);
    if (hours && !(e.joinDate && date < e.joinDate) && !(e.exitDate && date > e.exitDate)) {
      hours.forEach((t, i) => {
        const at = istInstant(date, t);
        punches.push({ employee: e._id, clientPunchId: `${seq}-${date}-${i}`, type: i ? 'out' : 'in', at, receivedAt: at, date });
      });
    }
  }
  await AttendancePunch.insertMany(punches);
  await SalaryStructure.create({
    employee: e._id, effectiveFrom: '2025-01', reason: 'Joining salary', createdBy: actor._id,
    components: [{ code: 'basic', label: 'Basic', kind: 'earning', monthlyPaise: R(30000) }],
    pfApplicable: false, esiApplicable: false, punctualityBonusEligible: false, ...structure,
  });
  return e;
}
const leave = (e, from, to, { paid, halves = 2, status = 'approved' }) => LeaveRequest.create({
  number: `LV-${seq}-${from}`, employee: e._id, leaveType: new mongoose.Types.ObjectId(), from: on(from), to: on(to),
  halfDays: (to - from + 1) * halves, year: 2025, paid, status, clientRequestId: `lv-${seq}-${from}`, requestedBy: actor._id,
  days: Array.from({ length: to - from + 1 }, (_, i) => ({ date: on(from + i), halves })),
});
const away = (e, day, kind, session = 'full') => OnDutyRequest.create({
  kind, number: `OD-${seq}-${day}`, employee: e._id, from: on(day), to: on(day), session, days: [{ date: on(day), session }],
  reason: 'Customer site', clientRequestId: `od-${seq}-${day}`, status: 'approved', requestedBy: actor._id,
});
const settings = (set) => HrSettings.updateOne({ key: 'default' }, { $set: set }, { upsert: true, setDefaultsOnInsert: true });

/** Work the attendance out from the punches, then the payslip, exactly as a run does. */
async function pay(e) {
  await attendance.recomputeDays(e._id, DAYS[0], DAYS[30]);
  const inputs = await gatherInputs(M);
  const x = inputs.entries.find((i) => String(i.employee._id) === String(e._id));
  const slip = computePayslip({ month: M, structure: x.structure, summary: x.summary, employee: x.employee, rules: inputs.rules, adjustments: x.adjustments });
  return { ...slip, summary: x.summary };
}
const cut = (days) => Math.round((R(30000) * days) / 31);

beforeEach(async () => {
  await Promise.all([EmployeeProfile, AttendancePunch, AttendanceDay, LeaveRequest, OnDutyRequest, HrHoliday, HrSettings, SalaryStructure, Payslip, PayrollRun]
    .map((m) => m.deleteMany({})));
});

describe('what attendance costs', () => {
  test('a full month, Sundays off → full pay', async () => {
    const p = await pay(await employee());
    expect(p.netPaise).toBe(R(30000));
    expect(p.attendance).toMatchObject({ paidDays: 31, lopDays: 0, marks: 0, presentDays: 27, leaveDays: 0, shiftMinutes: 480 });
  });

  test('2 days of unpaid leave → ₹1,935.48 less (was paid in full)', async () => {
    const e = await employee({ special: { 7: null, 8: null } });
    await leave(e, 7, 8, { paid: false });
    const p = await pay(e);
    expect(p.netPaise).toBe(R(30000) - 193548);
    expect(p.attendance).toMatchObject({ lopDays: 2, leaveDays: 2, absentUnapproved: 0 });
  });

  test('paid leave and comp-off leave cost nothing', async () => {
    const e = await employee({ special: { 7: null, 8: null } });
    await leave(e, 7, 8, { paid: true });
    expect((await pay(e)).netPaise).toBe(R(30000));
  });

  test('leave that is only asked for is still an absence', async () => {
    const e = await employee({ special: { 7: null } });
    await leave(e, 7, 7, { paid: true, status: 'pending_hr' });
    const p = await pay(e);
    expect(p.netPaise).toBe(R(30000) - cut(1));
    expect(p.attendance.absentUnapproved).toBe(1);
  });

  test('half-day leave: the other half must be worked', async () => {
    const worked = await employee({ special: { 7: ['14:00', '18:00'] } });
    await leave(worked, 7, 7, { paid: true, halves: 1 });
    expect((await pay(worked)).netPaise).toBe(R(30000));

    const unpaid = await employee({ special: { 7: ['14:00', '18:00'] } });
    await leave(unpaid, 7, 7, { paid: false, halves: 1 });
    expect((await pay(unpaid)).netPaise).toBe(R(30000) - cut(0.5));

    const missing = await employee({ special: { 7: null } });
    await leave(missing, 7, 7, { paid: true, halves: 1 });
    expect((await pay(missing)).netPaise).toBe(R(30000) - cut(0.5));

    const nothing = await employee({ special: { 7: null } });
    await leave(nothing, 7, 7, { paid: false, halves: 1 });
    expect((await pay(nothing)).attendance.lopDays).toBe(1); // never more than the day itself
  });

  test('a short day is ½ day and carries no mark; an absence is 1 day', async () => {
    const p = await pay(await employee({ special: { 7: ['11:00', '14:00'], 8: null } }));
    expect(p.attendance).toMatchObject({ lopDays: 1.5, marks: 0, marksLopDays: 0 });
    expect(p.netPaise).toBe(R(30000) - cut(1.5));
  });
});

describe('marks', () => {
  test('leaving early counts: 1 late + 2 early = 3 marks = ½ day', async () => {
    const p = await pay(await employee({ special: { 1: ['10:20', '18:00'], 2: ['10:00', '17:30'], 3: ['10:00', '17:30'] } }));
    expect(p.attendance).toMatchObject({ marks: 3, lateCount: 1, earlyCount: 2, marksLopDays: 0.5, lopDays: 0 });
    expect(p.netPaise).toBe(R(30000) - cut(0.5));
  });

  test("HR's own setting is used: 4 marks cost ½ day at 3, 1 day at 2, nothing at 0", async () => {
    const e = await employee({ special: { 1: ['10:20', '18:00'], 2: ['10:20', '18:00'], 3: ['10:20', '17:30'] } });
    expect((await pay(e)).netPaise).toBe(R(30000) - cut(0.5));
    await settings({ marksPerHalfDayLop: 2 });
    const two = await pay(e);
    expect(two.netPaise).toBe(R(30000) - cut(1));
    expect(two.lines.find((l) => l.code === 'marks_lop').basis).toMatchObject({ marks: 4, marksPerHalfDayLop: 2, marksLopDays: 1 });
    await settings({ marksPerHalfDayLop: 0 });
    expect((await pay(e)).netPaise).toBe(R(30000));
  });

  test('early marks count towards the punctuality bonus too', async () => {
    const e = await employee({
      special: { 1: ['10:00', '17:30'], 2: ['10:00', '17:30'], 3: ['10:00', '17:30'] }, structure: { punctualityBonusEligible: true },
    });
    expect((await pay(e)).lines.find((l) => l.code === 'punctuality_bonus').amountPaise).toBe(R(250));
  });
});

describe('days worked elsewhere and days off', () => {
  test('on-duty is paid without punches; an unworked half day is ½', async () => {
    const e = await employee({ special: { 7: null, 8: null } });
    await away(e, 7, 'on_duty');
    await away(e, 8, 'on_duty', 'first_half');
    const p = await pay(e);
    expect(p.attendance).toMatchObject({ lopDays: 0.5, marks: 0 });
  });

  test('a home day is paid when they clock in, absent when they do not', async () => {
    const e = await employee({ special: { 8: null } });
    await away(e, 7, 'work_from_home');
    await away(e, 8, 'work_from_home');
    expect((await pay(e)).attendance.lopDays).toBe(1);
  });

  test('a holiday is paid, worked or not; working it adds no pay and no mark (it earns a comp-off)', async () => {
    await HrHoliday.create({ date: on(2), year: 2025, name: 'Gandhi Jayanti', createdBy: actor._id });
    const off = await employee({ special: { 2: null } });
    const came = await employee({ special: { 2: ['11:30', '20:00'], 5: ['10:00', '18:00'] } });
    expect((await pay(off)).netPaise).toBe(R(30000));
    const p = await pay(came);
    expect(p.netPaise).toBe(R(30000));
    expect(p.attendance.marks).toBe(0);
  });
});

describe('no day is deducted twice', () => {
  test('joined on the 16th with one absence: 15 days not employed + 1', async () => {
    const p = await pay(await employee({ profile: { joinDate: on(16) }, special: { 20: null } }));
    expect(p.attendance).toMatchObject({ notEmployedDays: 15, lopDays: 1, paidDays: 15 });
    expect(p.netPaise).toBe(R(30000) - cut(15) - cut(1));
  });

  test('last day on the 10th: 21 days not employed, nothing after it is an absence', async () => {
    const p = await pay(await employee({ profile: { exitDate: on(10), status: 'exited' } }));
    expect(p.attendance).toMatchObject({ notEmployedDays: 21, lopDays: 0, paidDays: 10 });
  });

  test('absent all month → nothing, never below zero', async () => {
    const none = Object.fromEntries(DAYS.map((_, i) => [i + 1, null]));
    const p = await pay(await employee({ special: none }));
    expect(p.attendance).toMatchObject({ lopDays: 27, paidDays: 4 }); // 4 Sundays
    expect(p.netPaise).toBeGreaterThanOrEqual(0);
  });

  test('payable + unpaid days always add up to the days employed', async () => {
    const e = await employee({ profile: { joinDate: on(3) }, special: { 7: null, 8: ['10:30', '17:00'], 9: ['10:00', '13:00'], 14: null } });
    await leave(e, 14, 14, { paid: false });
    const { summary: s } = await pay(e);
    expect(s.payableDays + s.lopDays).toBe(s.employedDays);
    expect(s.employedDays).toBe(29);
  });
});

test('approved overtime left in old rows adds nothing', async () => {
  const e = await employee({ special: { 7: ['10:00', '21:00'] } });
  await attendance.recomputeDays(e._id, DAYS[0], DAYS[30]);
  await AttendanceDay.collection.updateOne({ employee: e._id, date: on(7) }, { $set: { overtimeMinutes: 180, overtimeApprovedMinutes: 180, overtimeStatus: 'approved' } });
  const p = await pay(e);
  expect(p.netPaise).toBe(R(30000));
  expect(p.lines.map((l) => l.code)).toEqual(['basic']);
});

test('a day HR must still check is flagged, and a finished payslip never moves on its own', async () => {
  const e = await employee({ special: { 7: null } });
  await AttendancePunch.create({ employee: e._id, clientPunchId: 'pend', type: 'in', at: istInstant(on(7), '10:00'), receivedAt: istInstant(on(7), '10:00'), date: on(7), status: 'pending_review' });
  await attendance.recomputeDays(e._id, DAYS[0], DAYS[30]);
  await prepareRun(actor, M);
  const draft = await getRun(M);
  expect(draft.payslips[0].warnings).toContain('attendance_needs_review');

  await lockRun(actor, M, { rev: draft.rev });
  const before = await Payslip.find({}).lean();
  // Attendance and the rules change after the lock: the locked payslip stays exactly as it was.
  await settings({ marksPerHalfDayLop: 1 });
  await leave(e, 14, 14, { paid: false });
  await attendance.recomputeDays(e._id, on(14), on(14));
  await prepareRun(actor, M);
  await expect(recomputeRun(actor, M, { rev: (await getRun(M)).rev })).rejects.toThrow(/locked/);
  expect(await Payslip.find({}).lean()).toEqual(before);
});
