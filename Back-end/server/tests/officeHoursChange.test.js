/**
 * The company's hours change from 10:00–18:00 to 09:00–17:00 on 1 January 2027 (a holiday;
 * Saturday 2 January is the first working day). What must hold: a December day keeps the old
 * hours whenever it is worked out, a January day gets the new ones, and nothing that runs on
 * the clock is sent twice, missed, or sent an hour late.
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

const { computeDay, FALLBACK_SHIFT } = await import('../services/hr/attendance/dayRules.js');
const { istInstant, istDate } = await import('../services/hr/attendance/time.js');
const { reminderDue } = await import('../services/hr/team/rules.js');
const { escalationDue } = await import('../services/hr/attendance/reasonService.js');
const { myStatus, monthView } = await import('../services/hr/attendance/viewService.js');
const { dayDetail } = await import('../services/hr/attendance/dayDetail.js');
const { recomputeDays } = await import('../services/hr/attendance/dayService.js');
const { autoCloseOpenDays } = await import('../services/hr/attendance/autoClose.js');
const { monthAttendanceSummary } = await import('../services/hr/attendance/monthPolicy.js');
const { isStepAfterOpening } = await import('../config/officeHours.js');
const { loadHotSoupConfig, summaryMinute } = await import('../config/hotSoup.js');
const { DEFAULT_OFFICE } = await import('../config/followUp.js');
const clock = await import('../services/followUp/officeClock.js');
const leads = await import('../utils/officeHours.js');
const delays = await import('../services/myDelaysService.js');
const { startsAt } = await import('../services/salesCalendar/when.js');
const { isWithinSupportHours } = await import('../config/supportHours.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: AttendancePunch } = await import('../models/hr/AttendancePunch.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { default: HrHoliday } = await import('../models/hr/HrHoliday.js');

const DEC = '2026-12-31'; // Thursday
const JAN = '2027-01-02'; // Saturday
const at = (day, t) => istInstant(day, t);
const punches = (day, ...list) => list.map(([type, t], i) => ({ type, at: at(day, t), status: 'accepted', source: 'app', _id: `${i}` }));
const day = (date, inAt, outAt, over = {}) => computeDay({
  date, shift: FALLBACK_SHIFT, punches: punches(date, ['in', inAt], ...(outAt ? [['out', outAt]] : [])), today: '2027-01-20', ...over,
});

describe('a day of attendance', () => {
  it.each([
    // date, in, late?, minutes late
    [DEC, '09:50', false, 0], [DEC, '10:00', false, 0], [DEC, '10:10', false, 0], [DEC, '10:11', true, 11],
    [JAN, '08:50', false, 0], [JAN, '09:00', false, 0], [JAN, '09:10', false, 0], [JAN, '09:11', true, 11], [JAN, '10:00', true, 60],
  ])('%s, in at %s: late %s', (date, inAt, isLate, lateMinutes) => {
    expect(day(date, inAt, '18:00')).toMatchObject({ status: 'present', isLate, lateMark: isLate, lateMinutes });
  });

  it.each([
    [DEC, '17:00', true, 60], [DEC, '17:49', true, 11], [DEC, '17:50', false, 0], [DEC, '18:00', false, 0],
    [JAN, '16:00', true, 60], [JAN, '16:49', true, 11], [JAN, '16:50', false, 0], [JAN, '17:00', false, 0],
  ])('%s, out at %s: early %s', (date, outAt, isEarly, earlyMinutes) => {
    expect(day(date, '09:00', outAt)).toMatchObject({ isEarly, earlyMark: isEarly, earlyMinutes });
  });

  it('9 to 5 with a lunch hour is a full 8-hour day', () => {
    const p = punches(JAN, ['in', '09:00'], ['break_start', '13:00'], ['break_end', '14:00'], ['out', '17:00']);
    expect(computeDay({ date: JAN, punches: p, today: '2027-01-20' })).toMatchObject({ status: 'present', workedMinutes: 480, isLate: false, isEarly: false });
  });

  it('half-day limits are lengths of work, so they do not move', () => {
    for (const [date, start] of [[DEC, '10:00'], [JAN, '09:00']]) {
      const out = (min) => { const m = Number(start.slice(0, 2)) * 60 + min; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
      expect(day(date, start, out(270)).status).toBe('present');
      expect(day(date, start, out(269)).status).toBe('half_day');
      expect(day(date, start, out(119)).status).toBe('absent');
    }
  });

  it('a half day of leave, and on duty for a half or a whole day', () => {
    expect(day(JAN, '13:00', '17:00', { leave: { halves: 1, paid: true } })).toMatchObject({ status: 'half_leave', lateMark: false });
    expect(day(JAN, '13:00', '17:00', { onDuty: 'first_half' })).toMatchObject({ status: 'present', isLate: false, isEarly: false });
    expect(day(JAN, '09:00', '13:00', { onDuty: 'second_half' })).toMatchObject({ status: 'present', isLate: false, isEarly: false });
    expect(computeDay({ date: JAN, onDuty: 'full', today: JAN })).toMatchObject({ status: 'present', isLate: false });
  });
});

describe('reminders and alarms', () => {
  const due = (kind, date, time, punch = null) => reminderDue({ kind, date, now: at(date, time), shift: FALLBACK_SHIFT, holidayDates: new Map([['2027-01-01', 'New Year']]), punch }).due;
  it('"you have not clocked in" moves from 10:25 to 9:25, and stays quiet on the holiday', () => {
    expect([due('in', DEC, '09:25'), due('in', DEC, '10:24'), due('in', DEC, '10:25')]).toEqual([false, false, true]);
    expect([due('in', '2027-01-01', '09:25'), due('in', '2027-01-01', '10:25')]).toEqual([false, false]);
    expect([due('in', JAN, '09:24'), due('in', JAN, '09:25')]).toEqual([false, true]);
  });
  it('"forgot to clock out" moves from 7 PM to 6 PM', () => {
    const open = { count: 1, last: 'in' };
    expect([due('out', DEC, '18:00', open), due('out', DEC, '19:00', open)]).toEqual([false, true]);
    expect([due('out', JAN, '17:59', open), due('out', JAN, '18:00', open)]).toEqual([false, true]);
  });
  it('the team head hears about an unanswered alarm an hour earlier', () => {
    const first = (date) => {
      for (let m = 8 * 60; m < 13 * 60; m += 1) {
        const now = new Date(at(date, '00:00').getTime() + m * 60000);
        const r = escalationDue({ kind: 'clock_in', date, now, shift: FALLBACK_SHIFT, holidayDates: new Map(), settings: {} });
        if (r.due) return m;
      }
      return null;
    };
    expect(first(DEC) - first(JAN)).toBe(60);
  });
  it('the morning push about yesterday\'s missed clock-out: once a day, half an hour after opening', () => {
    const times = (date) => Array.from({ length: 288 }, (_, i) => i * 5).filter((m) => isStepAfterOpening(new Date(at(date, '00:00').getTime() + m * 60000 + 900), 30));
    expect(times(DEC)).toEqual([10 * 60 + 30]);
    expect(times(JAN)).toEqual([9 * 60 + 30]);
  });
  it('the hot soup summary: half an hour before closing, unless a time is set', () => {
    const cfg = loadHotSoupConfig({}, () => {});
    expect([summaryMinute(cfg, at(DEC, '12:00')), summaryMinute(cfg, at(JAN, '12:00'))]).toEqual([17 * 60 + 30, 16 * 60 + 30]);
    expect(summaryMinute(loadHotSoupConfig({ HOTSOUP_SUMMARY_AT: '15:00' }, () => {}), at(JAN, '12:00'))).toBe(15 * 60);
  });
  it('an all-day entry in the sales calendar starts when the office opens', () => {
    expect([startsAt({ day: DEC }), startsAt({ day: JAN })]).toEqual([at(DEC, '10:00'), at(JAN, '09:00')]);
  });
});

describe('deadlines that cross the change', () => {
  const holidays = new Set(['2027-01-01']);
  const office = { ...DEFAULT_OFFICE, holidays };
  it('midnight is where it changes', () => {
    expect(clock.isOfficeTime(at(DEC, '09:30'), office)).toBe(false);
    expect(clock.isOfficeTime(at(DEC, '17:30'), office)).toBe(true);
    expect(clock.isOfficeTime(at('2027-01-01', '09:30'), DEFAULT_OFFICE)).toBe(true);
    expect(clock.isOfficeTime(at(JAN, '09:00'), office)).toBe(true);
    expect(clock.isOfficeTime(at(JAN, '17:00'), office)).toBe(false);
    expect(istDate(new Date(at('2027-01-01', '00:00').getTime() - 1))).toBe(DEC);
  });
  it('the three office clocks agree: 2 hours from 5 PM on 31 December is 10 AM on 2 January', () => {
    const from = at(DEC, '17:00');
    expect(clock.addOfficeMinutes(from, 120, office)).toEqual(at(JAN, '10:00'));
    expect(leads.addOfficeMinutes(from, 120, undefined, holidays)).toEqual(at(JAN, '10:00'));
    expect(delays.addOfficeMinutes(from, 120, delays.officeCalendar({ STAFF_HOLIDAYS: '2027-01-01' }))).toEqual(at(JAN, '10:00'));
    for (const n of [clock.officeMinutesBetween(from, at(JAN, '10:00'), office), delays.officeMinutesBetween(from, at(JAN, '10:00'), delays.officeCalendar({ STAFF_HOLIDAYS: '2027-01-01' }))]) expect(n).toBe(120);
  });
  it('a lead follow-up set for 5:30 PM is fine in December and moves to the next opening in January', () => {
    expect(leads.snapToOffice(at(DEC, '17:30'), undefined, holidays)).toEqual(at(DEC, '17:30'));
    expect(leads.snapToOffice(at(JAN, '17:30'), undefined, holidays)).toEqual(at('2027-01-04', '09:00'));
  });
  it('customer support hours moved the same day, from a list of their own', () => {
    const open = (day, hhmm) => isWithinSupportHours(at(day, hhmm), new Set());
    expect([open(DEC, '09:30'), open(DEC, '17:30')]).toEqual([false, true]);
    expect([open(JAN, '09:30'), open(JAN, '17:30')]).toEqual([true, false]);
  });
});

describe('stored attendance', () => {
  const actor = { _id: new mongoose.Types.ObjectId(), role: 'admin' };
  let seq = 0;
  let e;
  const punch = (date, type, t, over = {}) => AttendancePunch.create({
    employee: e._id, clientPunchId: `change-${seq += 1}`, type, at: at(date, t), receivedAt: at(date, t), date, status: 'accepted', source: 'app', ...over,
  });
  beforeEach(async () => {
    await Promise.all([EmployeeProfile, AttendancePunch, AttendanceDay, HrHoliday].map((m) => m.deleteMany({})));
    e = (await EmployeeProfile.create({ employeeCode: `CH-${seq += 1}`, name: 'Made Up', status: 'active', joinDate: '2026-01-01', createdBy: actor._id })).toObject();
    await HrHoliday.create({ date: '2027-01-01', year: 2027, name: "New Year's Day", createdBy: actor._id });
  });

  it('December worked out in January is the same as December worked out in December', async () => {
    await punch('2026-12-29', 'in', '10:05'); await punch('2026-12-29', 'out', '18:00');
    await punch('2026-12-30', 'in', '10:20'); await punch('2026-12-30', 'out', '17:00');
    await punch(DEC, 'in', '09:55'); await punch(DEC, 'out', '18:02');
    const read = async (now) => {
      await recomputeDays(e._id, '2026-12-01', DEC, { now });
      const rows = await AttendanceDay.find({ employee: e._id, date: { $lte: DEC } }).sort({ date: 1 }).lean();
      return { rows: rows.map(({ computedAt, updatedAt, createdAt, _id, ...r }) => r), summary: await monthAttendanceSummary(e._id, '2026-12', { now }) };
    };
    const inDecember = await read(at(DEC, '23:59'));
    const inJanuary = await read(at('2027-01-06', '12:00'));
    expect(inJanuary).toEqual(inDecember);
    expect(inJanuary.summary).toMatchObject({ lateCount: 1, earlyCount: 1, marks: 2, shiftMinutes: 480 });
  });

  it('a December clock-out HR adds in January is judged by the old hours', async () => {
    await punch(DEC, 'in', '10:00');
    await punch(DEC, 'out', '17:55', { source: 'hr_manual', receivedAt: at('2027-01-05', '11:00') });
    await recomputeDays(e._id, DEC, DEC, { now: at('2027-01-05', '11:00') });
    expect(await AttendanceDay.findOne({ employee: e._id, date: DEC }).lean()).toMatchObject({ status: 'present', isLate: false, isEarly: false });
    expect((await dayDetail(actor, e, DEC, at('2027-01-05', '11:00'))).shift).toMatchObject({ start: '10:00', end: '18:00' });
    expect((await dayDetail(actor, e, JAN, at('2027-01-05', '11:00'))).shift).toMatchObject({ start: '09:00', end: '17:00' });
  });

  it('a punch made without internet and sent later counts at the time it was made', async () => {
    await punch(JAN, 'in', '08:58', { offline: true, receivedAt: at(JAN, '15:00') });
    await recomputeDays(e._id, JAN, JAN, { now: at(JAN, '15:00') });
    expect(await AttendanceDay.findOne({ employee: e._id, date: JAN }).lean()).toMatchObject({ isLate: false });
  });

  it('a forgotten clock-out closes at 6 PM in December and 5 PM in January, once', async () => {
    await punch(DEC, 'in', '10:00');
    await autoCloseOpenDays(at('2027-01-01', '00:05'));
    await punch(JAN, 'in', '09:00');
    await autoCloseOpenDays(at(JAN, '23:59'));
    expect((await autoCloseOpenDays(at('2027-01-03', '00:15'))).closed).toBe(0);
    const outs = await AttendancePunch.find({ employee: e._id, type: 'out' }).sort({ at: 1 }).lean();
    expect(outs.map((p) => p.at)).toEqual([at(DEC, '18:00'), at(JAN, '17:00')]);
  });

  it('January\'s month: the holiday is a holiday, 10 AM is late', async () => {
    await punch(JAN, 'in', '10:00'); await punch(JAN, 'out', '17:00');
    await recomputeDays(e._id, '2027-01-01', JAN, { now: at(JAN, '20:00') });
    const m = await monthView(e, '2027-01', at(JAN, '20:00'));
    expect(m.days.map((d) => [d.status, d.lateMinutes])).toEqual([['holiday', 0], ['present', 60]]);
  });

  it('the phone: today\'s hours while the day runs, and each coming day\'s own start for its alarms', async () => {
    const before = await myStatus(e, at(DEC, '09:30'));
    expect(before.shift).toMatchObject({ start: '10:00', end: '18:00' });
    expect(before.alarms.startByDate).toMatchObject({ [DEC]: '10:00', '2027-01-01': '09:00', [JAN]: '09:00' });
    await punch(DEC, 'in', '10:00');
    expect((await myStatus(e, at(DEC, '12:00'))).shift).toMatchObject({ start: '10:00', end: '18:00' });
    // Clocked out: phones plan the next alarms from this shift, so it is the next working day's.
    await punch(DEC, 'out', '18:00');
    expect((await myStatus(e, at(DEC, '18:01'))).shift).toMatchObject({ start: '09:00', end: '17:00' });
    expect((await myStatus(e, at(JAN, '08:00'))).shift).toMatchObject({ start: '09:00', end: '17:00' });
  });
});
