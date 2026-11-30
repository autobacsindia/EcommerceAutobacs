import { calendarDays, clashDays, groupLabel, stepAnchor, viewRange, weekStart } from '../src/lib/teamCalendar';
import type { TeamCalendar } from '../src/api/types';

describe('team calendar helpers', () => {
  test('weeks run Monday to Sunday', () => {
    expect(weekStart('2026-12-03')).toBe('2026-11-30'); // Thu → Mon
    expect(weekStart('2026-11-30')).toBe('2026-11-30'); // Mon
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // Sun belongs to the week before
    const w = viewRange('week', '2026-12-03');
    expect(w).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(w.dates).toHaveLength(7);
  });

  test('month view is the calendar month, leap years included', () => {
    expect(viewRange('month', '2026-12-17')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(viewRange('month', '2028-02-10').dates).toHaveLength(29);
  });

  test('stepping', () => {
    expect(stepAnchor('week', '2026-12-03', 1)).toBe('2026-12-10');
    expect(stepAnchor('month', '2026-12-17', 1)).toBe('2027-01-01');
    expect(stepAnchor('month', '2026-01-17', -1)).toBe('2025-12-01');
  });

  test('days: holiday + who is out, A→Z, and clashes', () => {
    const cal: TeamCalendar = {
      from: '2026-12-01', to: '2026-12-03', scope: 'employee', teamSize: 3, truncated: false,
      holidays: [{ date: '2026-12-02', name: 'Fest', allSites: true }],
      leave: [
        { employeeId: 'b', name: 'Bala', team: 's', date: '2026-12-01', half: false, leaveType: 'CL', me: false },
        { employeeId: 'a', name: 'Asha', team: 's', date: '2026-12-01', half: true, leaveType: 'SL', me: true },
        { employeeId: 'b', name: 'Bala', team: 's', date: '2026-12-03', half: false, leaveType: 'CL', me: false },
      ],
    };
    const days = calendarDays(cal, ['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(days[0].out.map((x) => x.name)).toEqual(['Asha', 'Bala']);
    expect(days[1]).toMatchObject({ holiday: 'Fest', out: [] });
    expect(clashDays(days)).toBe(1);
    expect(calendarDays(undefined, ['2026-12-01'])[0].out).toEqual([]);
  });

  test('group labels', () => {
    expect(groupLabel('not_in')).toBe('Not in yet');
    expect(groupLabel('present')).toBe('At work');
  });
});
