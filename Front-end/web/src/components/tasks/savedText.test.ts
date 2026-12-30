import { savedText } from './savedText';
import type { Task } from './types';

const task = (over = {}) => ({ code: 'T-42', title: 'Fit roof rack', priorityLabel: 'High', statusLabel: 'In progress', dueOn: null, tags: [], order: null, archivedAt: null, assignee: { id: 'u', name: 'Arun' }, assignees: [{ id: 'u', name: 'Arun' }, { id: 'v', name: 'Priya' }], ...over }) as unknown as Task;

it('names the task, the field and what the server now has', () => {
  expect(savedText({ priority: 'high' }, task())).toBe('T-42: priority is now High');
  expect(savedText({ assigneeIds: ['u', 'v'] }, task())).toBe('T-42: given to Arun, Priya');
  expect(savedText({ dueOn: null }, task())).toBe('T-42: due date removed');
  expect(savedText({ dueOn: '2026-12-31', dueTime: '17:30' }, task({ dueOn: '2026-12-31', dueTime: '17:30' }))).toMatch(/^T-42: due 31 Dec.*5:30 PM$/);
  expect(savedText({ archived: true }, task({ archivedAt: '2026-12-30' }))).toBe('T-42: archived');
  expect(savedText({ somethingNew: 1 }, task())).toBe('T-42: saved');
});
