import type { Task } from '../src/api/tasks';
import {
  addTag, changesFrom, cleanTag, copyOf, draftOf, draftProblem, durationProblem, EMPTY_DRAFT, estimateProblem, extrasOf,
  formatClock, formatDuration, minutesText, openSubtasksQuestion, parseDuration, repeatText, stageOf,
} from '../src/lib/taskDetails';

const task = (extra: Partial<Task> = {}): Task => ({
  id: 't1', code: 'T-1', title: 'Fit covers', status: 'todo', statusLabel: 'To do', priority: 'normal', priorityLabel: 'Normal', dueOn: '2026-12-30', dueTime: null,
  overdue: false, dueToday: false, danger: false, needsAccept: false, assignees: [{ id: 'a', name: 'A' }], createdBy: { id: 'b', name: 'B' }, project: null,
  checklist: { done: 0, total: 0 }, commentCount: 0, bucket: 'open', rev: 4, can: { status: true, comment: true, checklist: true, accept: false, edit: true },
  description: '<p>Hello</p>', files: [], checklistItems: [], tags: ['hilux'], ...extra,
});

describe('typed lengths of time', () => {
  test.each([['90', 90], ['45m', 45], ['1h 30m', 90], ['1:30', 90], ['1.5h', 90], ['2h', 120], ['1h30', 90], ['soon', null], ['1:75', null], ['', null]])('%s', (raw, want) => {
    expect(parseDuration(raw as string)).toBe(want);
  });
  test('limits read as the server’s', () => {
    expect(durationProblem(null)).not.toBe('');
    expect(durationProblem(0)).not.toBe('');
    expect(durationProblem(1441)).not.toBe('');
    expect(durationProblem(1440)).toBe('');
    expect(estimateProblem(60000)).toBe('');
    expect(estimateProblem(60001)).not.toBe('');
  });
  test('shown back', () => {
    expect([minutesText(90), minutesText(60), minutesText(5)]).toEqual(['1h 30m', '1h', '5m']);
    expect([formatDuration(45), formatDuration(3900), formatClock(2530)]).toEqual(['45s', '1h 05m', '0:42:10']);
  });
});

describe('details form', () => {
  test('nothing changed sends nothing', () => {
    const t = task();
    expect(changesFrom(t, draftOf(t), draftOf(t))).toEqual({});
  });
  test('only the changed fields are sent, and formatted notes stay formatted', () => {
    const t = task();
    const d = { ...draftOf(t), notes: 'Hello\nBye', startOn: '2026-12-29', tags: [], estimate: '1h 30m' };
    expect(changesFrom(t, draftOf(t), d)).toEqual({ description: '<p>Hello</p><p>Bye</p>', startOn: '2026-12-29', tags: [], estimateMinutes: 90 });
  });
  test('clearing sends null, stopping a repeat sends never, leaving a project drops its list', () => {
    const t = task({ repeat: { unit: 'week', every: 2 }, estimateMinutes: 60, project: 'p1', projectList: 'l1', order: { id: 'o', code: 'AB-1' } });
    const d = { ...draftOf(t), repeat: null, estimate: '', projectId: null, projectListId: null, order: null };
    expect(changesFrom(t, draftOf(t), d)).toEqual({ repeat: 'never', estimateMinutes: null, projectId: null, projectListId: null, orderId: null });
  });
  test('notes the phone would spoil are never sent', () => {
    const t = task({ description: '<p><strong>Bold</strong></p>' });
    expect(draftOf(t).notes).toBeNull();
    expect(changesFrom(t, draftOf(t), { ...draftOf(t), title: 'New' })).toEqual({ title: 'New' });
  });
  test('refusals', () => {
    expect(draftProblem({ ...EMPTY_DRAFT, title: 'x' }, null)).toContain('2 letters');
    expect(draftProblem({ ...EMPTY_DRAFT, title: 'ok', estimate: 'later' }, null)).toContain('Type a length');
    expect(draftProblem({ ...EMPTY_DRAFT, title: 'ok', startOn: '2026-12-31' }, '2026-12-30')).toContain('after the due date');
    expect(draftProblem({ ...EMPTY_DRAFT, title: 'ok', repeat: { unit: 'week', every: 1 } }, null)).toBe('A repeating task needs a due date.');
    expect(draftProblem({ ...EMPTY_DRAFT, title: 'ok', repeat: { unit: 'week', every: 0 } }, '2026-12-30')).toBe('Repeat every 1 to 99.');
    expect(draftProblem({ ...EMPTY_DRAFT, title: 'ok' }, null)).toBe('');
  });
  test('a new task carries only what was filled in', () => {
    expect(extrasOf(EMPTY_DRAFT)).toEqual({});
    expect(extrasOf({ ...EMPTY_DRAFT, notes: ' hi ', projectListId: 'x', listId: 'l' })).toEqual({ description: 'hi', listId: 'l' });
  });
  test('tags are cleaned as the server cleans them', () => {
    expect(cleanTag('  #Hilux  Rack ')).toBe('hilux rack');
    expect(addTag(['a'], 'A')).toEqual(['a']);
    expect(addTag(Array.from({ length: 10 }, (_, i) => `t${i}`), 'more')).toHaveLength(10);
  });
  test('repeat words', () => {
    expect([repeatText(null), repeatText({ unit: 'week', every: 2 }), repeatText({ unit: 'month', every: 1, day: 22 }), repeatText({ unit: 'month', every: 1, day: 11 })])
      .toEqual(['Never', 'Every 2 weeks', 'Every month on the 22nd', 'Every month on the 11th']);
  });
});

describe('copy, sub-tasks and project statuses', () => {
  test('a copy keeps the people and steps, and a personal one stays personal', () => {
    const steps = [{ id: '1', text: 'Wash', done: true, doneAt: null, doneBy: '' }];
    expect(copyOf(task({ checklistItems: steps }), 'cid')).toMatchObject({ title: 'Fit covers (copy)', assigneeIds: ['a'], shared: true, checklist: ['Wash'], clientId: 'cid' });
    const p = copyOf(task({ personal: true }), 'cid');
    expect(p.personal).toBe(true);
    expect(p.assigneeIds).toBeUndefined();
    expect(copyOf(task({ title: 'x'.repeat(200) }), 'c').title).toHaveLength(200);
  });
  test('asks before completing with open sub-tasks', () => {
    expect(openSubtasksQuestion({ subtasks: { total: 3, done: 1 } })).toBe('2 sub-tasks are still open. Complete anyway?');
    expect(openSubtasksQuestion({ subtasks: { total: 1, done: 0 } })).toBe('1 sub-task is still open. Complete anyway?');
    expect(openSubtasksQuestion({ subtasks: { total: 1, done: 1 } })).toBe('');
    expect(openSubtasksQuestion({})).toBe('');
  });
  test('a task without its own status shows in the first of its kind', () => {
    const s = [{ id: 'a', type: 'todo' }, { id: 'b', type: 'in_progress' }, { id: 'c', type: 'done' }];
    expect(stageOf(s, { stage: 'b', status: 'todo' })?.id).toBe('b');
    expect(stageOf(s, { stage: 'gone', status: 'done' })?.id).toBe('c');
    expect(stageOf([s[0], s[2]], { status: 'in_progress' })?.id).toBe('a');
  });
});
