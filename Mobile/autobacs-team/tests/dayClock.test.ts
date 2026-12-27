/** The live clock on Today: seconds, the break counter, and that it matches the server's own rules (dayRules.js). */
import type { AttendanceStatus, Punch, PunchType } from '../src/api/types';
import { withQueuedPunches } from '../src/alarms/plan';
import { formatCounter, formatTimeSeconds, formatWorked } from '../src/lib/dates';
import { addPunches, dayClock, serverNow, withClockSkew } from '../src/punch/dayClock';

const D = '2026-12-01';
const ms = (hms: string, date = D) => Date.parse(`${date}T${hms.length === 5 ? `${hms}:00` : hms}+05:30`);
const p = (type: PunchType, hms: string, x: Partial<Punch> = {}) => ({ type, at: new Date(ms(hms)).toISOString(), clientPunchId: `${type}-${hms}`, status: 'accepted', ...x }) as Punch;
const empty = (x: Partial<AttendanceStatus> = {}): AttendanceStatus => ({
  date: D,
  face: { status: 'enrolled', consentVersion: 'v', consentCurrent: true, currentConsentVersion: 'v', enrolledAt: null },
  manualAttendance: false,
  anywhereAllowed: false,
  shift: { id: 's', name: 'Day', start: '10:00', end: '18:00', weeklyOff: [0], breakAllowanceMinutes: 60 },
  sites: [],
  today: { state: 'none', allowedTypes: ['in'], punches: [], day: null },
  alarms: {
    enabled: { clockIn: true, clockOut: true, leftArea: true, breakOver: true }, graceMinutes: 10, repeatMinutes: 5, repeatTimes: 3,
    breaks: { perDay: 2, minutes: 30, used: 0, startedAt: null }, quietDays: {}, answers: [],
  },
  ...x,
});
const after = (...list: Punch[]) => addPunches(empty(), list);
const workedMin = (s: AttendanceStatus, now: number) => dayClock(s, now).workedMs / 60_000;

describe('worked time follows the server rules', () => {
  test('to the second, straight from the clock-in', () => {
    expect(formatWorked(dayClock(after(p('in', '10:00')), ms('15:02:10')).workedMs)).toBe('5h 02m 10s');
  });
  test('a break inside the allowance is not taken off; only the time over it is', () => {
    const within = after(p('in', '10:00'), p('break_start', '13:00'), p('break_end', '13:45'));
    expect(workedMin(within, ms('18:00'))).toBe(480);
    const over = after(p('in', '10:00'), p('break_start', '13:00'), p('break_end', '14:30'));
    expect(workedMin(over, ms('18:00'))).toBe(450);
  });
  test('a break still running stops the worked time once the allowance is used', () => {
    const s = after(p('in', '10:00'), p('break_start', '13:00'));
    expect(workedMin(s, ms('14:00'))).toBe(240);
    expect(workedMin(s, ms('14:20'))).toBe(240);
  });
  test('a second clock-in does not count the time away', () => {
    const s = after(p('in', '10:00'), p('out', '12:00'), p('in', '14:00'));
    expect(workedMin(s, ms('15:00'))).toBe(180);
    expect(workedMin(addPunches(s, [p('out', '18:00')]), ms('23:00'))).toBe(360);
  });
  test('a rejected press is ignored; a clock-out during a break ends both', () => {
    const s = after(p('in', '10:00'), p('break_start', '13:00', { status: 'rejected' }));
    expect(dayClock(s, ms('13:10')).openBreak).toBeNull();
    const out = after(p('in', '10:00'), p('break_start', '13:00'), p('out', '13:20'));
    expect(dayClock(out, ms('19:00'))).toEqual({ workedMs: 200 * 60_000, openBreak: null });
  });
});

describe('the break counter', () => {
  test('runs from the start of the break and says what it is for', () => {
    const s = after(p('in', '10:00'), p('break_start', '13:00', { breakKind: 'lunch' }));
    const { openBreak } = dayClock(s, ms('13:12:34'));
    expect(openBreak).toMatchObject({ kind: 'lunch', elapsedMs: 754_000 });
    expect(formatCounter(openBreak!.elapsedMs)).toBe('12:34');
    expect(s.today.allowedTypes).toEqual(['break_end', 'out']);
    expect(s.alarms!.breaks).toMatchObject({ used: 1, startedAt: openBreak!.startedAt });
  });
  test('ends with the break, and the second break starts from zero', () => {
    const s = after(p('in', '10:00'), p('break_start', '13:00'), p('break_end', '13:20'));
    expect(dayClock(s, ms('13:21')).openBreak).toBeNull();
    expect(dayClock(addPunches(s, [p('break_start', '16:00')]), ms('16:00:05')).openBreak!.elapsedMs).toBe(5_000);
  });
  test('never negative when the phone is a moment behind', () => {
    expect(dayClock(after(p('in', '10:00'), p('break_start', '13:00')), ms('12:59:58')).openBreak!.elapsedMs).toBe(0);
  });
});

describe('the screen follows what was just pressed', () => {
  test('an offline clock-in: the next buttons are break and clock out, not clock in again', () => {
    const s = withQueuedPunches(empty(), [{ type: 'in', at: p('in', '10:00').at, state: 'pending', clientPunchId: 'q1' }]);
    expect(s.today).toMatchObject({ state: 'in', allowedTypes: ['break_start', 'out'] });
    expect(workedMin(s, ms('10:30'))).toBe(30);
  });
  test('a punch the server already has is not counted twice', () => {
    const s = after(p('in', '10:00'), p('break_start', '13:00'));
    expect(addPunches(s, [p('break_start', '13:00')])).toBe(s);
  });
  test('the first clock-in of the next day starts an empty day', () => {
    const y = after(p('in', '10:00'), p('break_start', '13:00'), p('break_end', '13:10'), p('out', '18:00'));
    const next = addPunches(y, [{ type: 'in', at: new Date(ms('10:00', '2026-12-02')).toISOString() }]);
    expect(next).toMatchObject({ date: '2026-12-02', today: { state: 'in', day: null }, alarms: { breaks: { used: 0 } } });
    expect(next.today.punches).toHaveLength(1);
  });
});

describe('a phone with the wrong time', () => {
  test('timers use the server clock', () => {
    const s = withClockSkew({ ...empty(), now: new Date(ms('13:10')).toISOString() }, ms('13:03'));
    expect(serverNow(s, ms('13:04'))).toBe(ms('13:11'));
  });
  test('network delay and older servers change nothing', () => {
    expect(withClockSkew({ ...empty(), now: new Date(ms('13:10')).toISOString() }, ms('13:10:02')).clockSkewMs).toBe(0);
    expect(withClockSkew(empty(), ms('13:10')).clockSkewMs).toBe(0);
  });
});

test('how the times read', () => {
  expect(formatTimeSeconds(ms('09:56:04'))).toBe('9:56:04 am');
  expect(formatTimeSeconds(ms('00:00:09'))).toBe('12:00:09 am');
  expect(formatCounter(0)).toBe('00:00');
  expect(formatCounter(3_723_000)).toBe('1:02:03');
  expect(formatWorked(-5)).toBe('0h 00m 00s');
});
