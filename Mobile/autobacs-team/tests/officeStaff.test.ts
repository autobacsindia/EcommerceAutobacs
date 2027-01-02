/** Admins and HR: no alarms, and plain words where clocking in is not needed. */
import { allAlarmsOff, needsClock } from '../src/alarms/plan';
import { dayChip } from '../src/lib/labels';
import { boardStatus } from '../src/staff/reports';
import { profileSections } from '../src/staff/profile';
import { employeeFields, employeeInput } from '../src/staff/employeeForm';
import type { AlarmPlan, AttendanceDay, Employee } from '../src/api/types';

const plan = (on: boolean) => ({ enabled: { clockIn: on, clockOut: false, leftArea: false, breakOver: false } }) as AlarmPlan;
const day = (x: Partial<AttendanceDay>) => ({ date: '2027-01-02', status: 'present', firstIn: null, lastOut: null, isLate: false, lateMinutes: 0, needsReview: false, ...x }) as AttendanceDay;
const person = (x: Partial<Employee>): Employee => ({ id: 'e1', employeeCode: 'T-1', status: 'active', name: 'Test', designation: '', team: '', joinDate: null, ...x });

test('who clocks in; an older server that says nothing means yes', () => {
  expect(needsClock({ manualAttendance: false })).toBe(true);
  expect(needsClock({ manualAttendance: false, clockNeeded: false })).toBe(false);
  expect(needsClock({ manualAttendance: true })).toBe(false);
});
test('alarms count as off only when the server says every one is', () => {
  expect(allAlarmsOff(undefined)).toBe(false);
  expect(allAlarmsOff(plan(true))).toBe(false);
  expect(allAlarmsOff(plan(false))).toBe(true);
});
test('a day with no clock-in needed is never "On time"; one they did clock in is shown as worked', () => {
  expect(dayChip(day({ noClock: true })).label).toBe('Counted as present');
  expect(dayChip(day({ noClock: true, firstIn: '2027-01-02T04:00:00Z' })).label).toBe('On time');
  expect(boardStatus({ day: day({ noClock: true }), state: 'not_in' } as never).label).toBe('No clock-in needed');
});
test('the profile names a coming shift, time away, and no clock-in', () => {
  const rows = profileSections(person({ clockNeeded: false, shiftChanges: [{ from: '2027-01-04', shift: null }], gaps: [{ from: '2026-12-19', to: '2027-01-01' }] }), [], []).flatMap((s) => s.rows);
  expect(rows.find(([l]) => l === 'Clocking in')?.[1]).toBe('Not needed (Admin)');
  expect(rows.find(([l]) => l.startsWith('From'))?.[1]).toBe('The usual shift');
  expect(rows.find(([l]) => l === 'Was away')?.[1]).toMatch(/2026 to .*2027/);
});
test('the first day of a shift is sent only with a changed shift', () => {
  const e = person({ shift: 's1' });
  expect(employeeInput({ ...employeeFields(e), shiftFrom: '2027-01-04' }, e).shiftFrom).toBeUndefined();
  expect(employeeInput({ ...employeeFields(e), shift: 's2', shiftFrom: '2027-01-04' }, e)).toMatchObject({ shift: 's2', shiftFrom: '2027-01-04' });
});
