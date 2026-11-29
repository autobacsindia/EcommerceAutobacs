/**
 * Pure rules behind the clock reminders and the team views
 * (services/hr/team/rules.js): working day, holiday by site, leave, punched,
 * due time, stale window, overnight shift, today's groups, leave index.
 */
import {
  reminderDue, todayGroup, holidaysFor, shiftOf, leaveIndex, dayKind,
  CLOCK_IN_AFTER_MIN, CLOCK_OUT_AFTER_MIN, REMINDER_WINDOW_MIN,
} from '../services/hr/team/rules.js';
import { FALLBACK_SHIFT } from '../services/hr/attendance/dayRules.js';

const SHIFT = {
  start: '10:00', end: '19:00', graceMinutes: 10, weeklyOff: [0],
};
const NIGHT = {
  start: '22:00', end: '06:00', graceMinutes: 0, weeklyOff: [],
};
const TUE = '2026-12-01';
const SUN = '2026-11-29';
/** An instant from an IST wall time. */
const ist = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:30`);
const none = new Map();

describe('clock-in reminder', () => {
  const base = {
    kind: 'in', date: TUE, shift: SHIFT, holidayDates: none,
  };
  test('due at start + grace + 15 min, not a minute before', () => {
    expect(CLOCK_IN_AFTER_MIN).toBe(15);
    expect(reminderDue({ ...base, now: ist(TUE, '10:24') })).toMatchObject({ due: false, reason: 'not_yet' });
    expect(reminderDue({ ...base, now: ist(TUE, '10:25') })).toMatchObject({ due: true });
    expect(reminderDue({ ...base, now: ist(TUE, '12:00') }).due).toBe(true);
  });
  test('dropped when stale (cron down for hours)', () => {
    const late = new Date(ist(TUE, '10:25').getTime() + (REMINDER_WINDOW_MIN + 1) * 60000);
    expect(reminderDue({ ...base, now: late })).toMatchObject({ due: false, reason: 'stale' });
  });
  test('not if any punch exists that day', () => {
    expect(reminderDue({ ...base, now: ist(TUE, '11:00'), punch: { count: 1, last: 'in' } }).reason).toBe('punched');
  });
  test('not on weekly off', () => {
    expect(reminderDue({ ...base, date: SUN, now: ist(SUN, '11:00') }).reason).toBe('weekly_off');
  });
  test('not on a holiday', () => {
    expect(reminderDue({ ...base, now: ist(TUE, '11:00'), holidayDates: new Map([[TUE, 'X']]) }).reason).toBe('holiday');
  });
  test('not on full or half leave', () => {
    expect(reminderDue({ ...base, now: ist(TUE, '11:00'), leaveHalves: 2 }).reason).toBe('leave');
    expect(reminderDue({ ...base, now: ist(TUE, '11:00'), leaveHalves: 1 }).reason).toBe('leave');
  });
});

describe('clock-out reminder', () => {
  const base = {
    kind: 'out', date: TUE, shift: SHIFT, holidayDates: none,
  };
  test('due 1 h after shift end while the day is open', () => {
    expect(CLOCK_OUT_AFTER_MIN).toBe(60);
    const open = { count: 1, last: 'in' };
    expect(reminderDue({ ...base, now: ist(TUE, '19:59'), punch: open }).reason).toBe('not_yet');
    expect(reminderDue({ ...base, now: ist(TUE, '20:00'), punch: open }).due).toBe(true);
    expect(reminderDue({ ...base, now: ist(TUE, '20:00'), punch: { count: 3, last: 'break_start' } }).due).toBe(true);
  });
  test('not when clocked out or never in', () => {
    expect(reminderDue({ ...base, now: ist(TUE, '20:00'), punch: { count: 2, last: 'out' } }).reason).toBe('not_open');
    expect(reminderDue({ ...base, now: ist(TUE, '20:00'), punch: null }).reason).toBe('not_open');
  });
  test('half leave still reminds an open day; full leave does not', () => {
    const open = { count: 1, last: 'in' };
    expect(reminderDue({ ...base, now: ist(TUE, '20:00'), punch: open, leaveHalves: 1 }).due).toBe(true);
    expect(reminderDue({ ...base, now: ist(TUE, '20:00'), punch: open, leaveHalves: 2 }).due).toBe(false);
  });
  test('overnight shift: end is next morning', () => {
    const open = { count: 1, last: 'in' };
    expect(reminderDue({
      kind: 'out', date: TUE, shift: NIGHT, holidayDates: none, now: ist('2026-12-02', '06:59'), punch: open,
    }).due).toBe(false);
    expect(reminderDue({
      kind: 'out', date: TUE, shift: NIGHT, holidayDates: none, now: ist('2026-12-02', '07:00'), punch: open,
    }).due).toBe(true);
  });
  test('unknown kind throws', () => {
    expect(() => reminderDue({ ...base, kind: 'x', now: ist(TUE, '20:00') })).toThrow();
  });
});

describe('today groups', () => {
  const base = { date: TUE, shift: SHIFT, holidayDates: none };
  test('not in / on leave / off', () => {
    expect(todayGroup(base).group).toBe('not_in');
    expect(todayGroup({ ...base, leaveHalves: 2 }).group).toBe('on_leave');
    expect(todayGroup({ ...base, leaveHalves: 1 }).group).toBe('on_leave');
    expect(todayGroup({ ...base, day: { status: 'leave' } }).group).toBe('on_leave');
    expect(todayGroup({ ...base, date: SUN })).toMatchObject({ group: 'off', off: 'weekly_off' });
    expect(todayGroup({ ...base, holidayDates: new Map([[TUE, 'X']]) })).toMatchObject({ group: 'off', off: 'holiday' });
  });
  test('present vs clocked out, and late past the grace only', () => {
    const onTime = { count: 1, last: 'in', firstIn: ist(TUE, '10:10') };
    expect(todayGroup({ ...base, punch: onTime })).toMatchObject({ group: 'present', late: false });
    const late = { count: 2, last: 'out', firstIn: ist(TUE, '10:11') };
    expect(todayGroup({ ...base, punch: late })).toMatchObject({ group: 'clocked_out', late: true, lateMinutes: 11 });
  });
  test('the day row verdict wins on late', () => {
    const p = { count: 1, last: 'in', firstIn: ist(TUE, '10:30') };
    expect(todayGroup({ ...base, punch: p, day: { isLate: false } }).late).toBe(false);
    expect(todayGroup({ ...base, punch: { ...p, firstIn: ist(TUE, '10:00') }, day: { isLate: true, lateMinutes: 7 } }))
      .toMatchObject({ late: true, lateMinutes: 7 });
  });
  test('working on a holiday counts as present, never late', () => {
    const p = { count: 1, last: 'in', firstIn: ist(SUN, '12:00') };
    expect(todayGroup({ ...base, date: SUN, punch: p })).toMatchObject({ group: 'present', late: false });
  });
});

describe('helpers', () => {
  test('holidaysFor: company-wide for all, site holiday only for that site', () => {
    const hs = [{ date: 'a', name: 'All', sites: [] }, { date: 'b', name: 'Site', sites: ['s1'] }];
    expect([...holidaysFor(hs, []).keys()]).toEqual(['a']);
    expect([...holidaysFor(hs, ['s1']).keys()]).toEqual(['a', 'b']);
  });
  test('shiftOf: own active → default → fallback', () => {
    const own = { _id: 'x', start: '09:00' };
    const def = { _id: 'd', start: '11:00' };
    expect(shiftOf({ shift: 'x' }, new Map([['x', own]]), def)).toBe(own);
    expect(shiftOf({ shift: 'gone' }, new Map(), def)).toBe(def);
    expect(shiftOf({}, new Map(), null)).toBe(FALLBACK_SHIFT);
  });
  test('leaveIndex sums halves, caps at 2, clips to the range', () => {
    const idx = leaveIndex([
      { employee: 'e', leaveType: 't', days: [{ date: '2026-12-01', halves: 1 }, { date: '2026-12-09', halves: 2 }] },
      { employee: 'e', leaveType: 't', days: [{ date: '2026-12-01', halves: 2 }] },
    ], '2026-12-01', '2026-12-05');
    expect(idx.get('e|2026-12-01').halves).toBe(2);
    expect(idx.has('e|2026-12-09')).toBe(false);
  });
  test('dayKind: holiday beats weekly off', () => {
    expect(dayKind({ date: SUN, shift: SHIFT, holidayDates: new Map([[SUN, 'H']]) }).off).toBe('holiday');
  });
});
