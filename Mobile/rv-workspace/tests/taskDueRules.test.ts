import { DEFAULT_TASK_RULES, dueCheck, dueRequired } from '../src/lib/taskDueRules';

const TODAY = '2026-12-22';

describe('dueRequired (same rule as the server: staffTaskService dueRequired)', () => {
  test('To Do outside a project may have no date', () => {
    expect(dueRequired({ status: 'todo', project: null })).toBe(false);
  });
  test('started or done outside a project must keep one (so "No date" is not offered)', () => {
    expect(dueRequired({ status: 'in_progress', project: null })).toBe(true);
    expect(dueRequired({ status: 'waiting', project: null })).toBe(true);
    expect(dueRequired({ status: 'done', project: null })).toBe(true);
  });
  test('in a project the date is optional', () => {
    expect(dueRequired({ status: 'in_progress', project: 'p1' })).toBe(false);
  });
  test('a repeating task always needs one', () => {
    expect(dueRequired({ status: 'todo', project: 'p1', repeat: { unit: 'week', every: 1 } })).toBe(true);
  });
});

describe('dueCheck (the priority date limit)', () => {
  test('urgent must be due today', () => {
    expect(dueCheck(TODAY, 'urgent', TODAY).tooLate).toBeNull();
    expect(dueCheck('2026-12-23', 'urgent', TODAY).tooLate).toMatch(/^Urgent tasks must be due today \(by /);
  });
  test('high: today or tomorrow', () => {
    expect(dueCheck('2026-12-23', 'high', TODAY).tooLate).toBeNull();
    expect(dueCheck('2026-12-24', 'high', TODAY).tooLate).toMatch(/High tasks must be due today or tomorrow/);
  });
  test('normal: within 30 days; latest is the last allowed day', () => {
    expect(dueCheck('2027-01-21', 'normal', TODAY)).toMatchObject({ tooLate: null, latest: '2027-01-21' });
    expect(dueCheck('2027-01-22', 'normal', TODAY).tooLate).toMatch(/within 30 days/);
  });
  test('no date says nothing', () => {
    expect(dueCheck(null, 'urgent', TODAY).tooLate).toBeNull();
  });
  test('uses the server\'s rules when given', () => {
    const rules = { ...DEFAULT_TASK_RULES, maxDays: { ...DEFAULT_TASK_RULES.maxDays, urgent: 2 } };
    expect(dueCheck('2026-12-24', 'urgent', TODAY, rules).tooLate).toBeNull();
  });
  test('more than the approval days ahead needs a head\'s OK', () => {
    expect(dueCheck('2026-12-31', 'normal', TODAY).needsApproval).toBe(false);
    expect(dueCheck('2027-01-01', 'normal', TODAY).needsApproval).toBe(true);
  });
});
