import { alarmDetail, alarmTone, boardMatches, boardStatus, boardTimes, monthCounts } from '../src/staff/reports';
import type { AttendanceDay, MonthSummary } from '../src/api/types';

const day = (x: Partial<AttendanceDay> = {}): AttendanceDay => ({ date: '2026-12-29', status: 'in_progress', firstIn: '2026-12-29T04:32:00Z', lastOut: null, workedMinutes: 0, breakMinutes: 0, lateMinutes: 0, isLate: false, autoClosed: false, needsReview: false, ...x });

describe('attendance board', () => {
  test('one status per person; a review comes before anything else', () => {
    expect(boardStatus({ day: null, state: 'not_in' }).label).toBe('Not in yet');
    expect(boardStatus({ day: day({ needsReview: true, isLate: true, lateMinutes: 5 }), state: 'in' }).label).toBe('Needs review');
    expect(boardStatus({ day: day({ isLate: true, lateMinutes: 22 }), state: 'in' })).toEqual({ label: 'Late 22m', tone: 'warn' });
    expect(boardStatus({ day: day({ status: 'leave' }), state: 'not_in' }).label).toBe('On leave');
    expect(boardStatus({ day: day({ status: 'absent' }), state: 'not_in' }).tone).toBe('bad');
    expect(boardStatus({ day: day(), state: 'out' }).label).toBe('Clocked out');
    expect(boardStatus({ day: day(), state: 'in' }).label).toBe('Present');
  });
  test('filters', () => {
    expect(boardMatches({ day: null }, 'absent')).toBe(true);
    expect(boardMatches({ day: null }, 'late')).toBe(false);
    expect(boardMatches({ day: day({ isLate: true }) }, 'late')).toBe(true);
    expect(boardMatches({ day: day({ needsReview: true }) }, 'review')).toBe(true);
    expect(boardMatches({ day: null }, 'all')).toBe(true);
  });
  test('times say when the server closed the day itself', () => {
    expect(boardTimes({ day: null })).toBe('');
    expect(boardTimes({ day: day({ lastOut: '2026-12-29T13:30:00Z', autoClosed: true }) })).toBe('In 10:02 am · Out 7:00 pm (auto)');
  });
});
test('alarm answers: no answer stands out, and the promise is shown', () => {
  expect(alarmTone(null)).toBe('bad');
  expect(alarmTone('other')).toBe('grey');
  expect(alarmDetail({ choice: 'late', expectedAt: '2026-12-29T05:30:00Z', overtimeMinutes: null })).toBe('Will arrive by 11:00 am');
  expect(alarmDetail({ choice: 'forgot', expectedAt: null, overtimeMinutes: null })).toBe('');
});
test('monthly counts are the server’s; a missing one is 0', () => {
  expect(monthCounts({ absentDays: 1, lateCount: 4, marks: 6, marksLopDays: 0.5 } as MonthSummary)).toEqual([['Late', '4'], ['Early', '0'], ['Marks', '6'], ['Marks cut', '0.5 days'], ['Absent', '1 day']]);
});
