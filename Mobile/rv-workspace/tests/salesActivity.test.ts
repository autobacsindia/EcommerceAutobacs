import {
  leftText, minutesText, parseTarget, progressOf, rangeOf, rangeProblem, sortPeople, streakText, teamTotals, weekdayOf,
  MAX_REPORT_DAYS, type PersonActivity,
} from '../src/lib/salesActivity';

const p = (id: string, name: string, f: number, m = 0, c = 0): PersonActivity => ({
  id, name, head: false, totals: { followUps: f, messages: m, calls: c }, daysAtTarget: 0, workdays: 0, averagePerWorkday: 0, days: [],
});

describe('daily target wording (same as RV web)', () => {
  test('progress is capped 0…1 and a zero target never divides', () => {
    expect(progressOf(5, 10)).toBe(0.5);
    expect(progressOf(20, 10)).toBe(1);
    expect(progressOf(3, 0)).toBe(0);
    expect(progressOf(-1, 10)).toBe(0);
  });
  test('left / done / extra', () => {
    expect(leftText({ followUps: 4, target: 15, left: 11 })).toBe('11 left to reach 15');
    expect(leftText({ followUps: 15, target: 15, left: 0 })).toBe('Target done for today');
    expect(leftText({ followUps: 18, target: 15, left: -3 })).toBe('Target done, 3 extra');
  });
  test('streak', () => {
    expect(streakText(0, false)).toMatch(/No streak yet/);
    expect(streakText(1, false)).toBe('1 workday in a row at the target');
    expect(streakText(60, true)).toBe('60+ workdays in a row at the target');
  });
  test('weekday of an India day', () => {
    expect(weekdayOf('2026-12-19')).toBe('Sat');
    expect(weekdayOf('2026-12-21')).toBe('Mon');
  });
});

describe('report range', () => {
  // 2026-12-19 20:00 UTC = 2026-12-20 01:30 IST: "today" is the India day, not the UTC one.
  const late = Date.parse('2026-12-19T20:00:00Z');
  test('presets use the India day', () => {
    expect(rangeOf('today', late)).toEqual({ from: '2026-12-20', to: '2026-12-20' });
    expect(rangeOf('yesterday', late)).toEqual({ from: '2026-12-19', to: '2026-12-19' });
    expect(rangeOf('week', late)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(rangeOf('month', late)).toEqual({ from: '2026-12-01', to: '2026-12-20' });
  });
  test('custom range checks', () => {
    expect(rangeProblem('', '2026-12-01')).toBe('Pick both dates.');
    expect(rangeProblem('2026-12-10', '2026-12-01')).toMatch(/after the end/);
    expect(rangeProblem('2026-12-01', '2026-12-01')).toBe('');
    // 1 Sep → 1 Dec is exactly 92 days: allowed; one more day is not.
    expect(rangeProblem('2026-09-01', '2026-12-01')).toBe('');
    expect(rangeProblem('2026-08-31', '2026-12-01')).toBe(`Pick at most ${MAX_REPORT_DAYS} days.`);
  });
});

describe('report table', () => {
  test('most follow-ups first, then by name; team row adds counts', () => {
    const people = [p('a', 'Zara', 5, 1, 1), p('b', 'Anu', 9, 2, 0), p('c', 'Bina', 5, 0, 3)];
    expect(sortPeople(people).map((x) => x.name)).toEqual(['Anu', 'Bina', 'Zara']);
    expect(people.map((x) => x.name)).toEqual(['Zara', 'Anu', 'Bina']); // not mutated
    expect(teamTotals(people)).toEqual({ followUps: 19, messages: 3, calls: 4 });
    expect(teamTotals([])).toEqual({ followUps: 0, messages: 0, calls: 0 });
  });
  test('minutes', () => {
    expect(minutesText(null)).toBe('—');
    expect(minutesText(35.4)).toBe('35 min');
    expect(minutesText(125)).toBe('2 h 05 min');
  });
  test('target input: whole numbers 1–500 only', () => {
    expect(parseTarget('15')).toBe(15);
    expect(parseTarget(' 500 ')).toBe(500);
    for (const bad of ['', '0', '501', '1.5', '-3', 'abc']) expect(parseTarget(bad)).toBeNull();
  });
});
