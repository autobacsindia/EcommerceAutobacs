/** A task whose people have left: what the task page says, and which buttons it shows. */
import { leaverNote, mayReassign } from '../src/lib/leaverTask';
import type { TaskRow } from '../src/api/tasks';

type Can = TaskRow['can'];
const can = (over: Partial<Can> = {}): Can => ({ status: true, comment: true, checklist: false, accept: false, edit: false, reassign: true, ...over });
const task = (over: Partial<TaskRow> = {}) => ({ bucket: 'open' as const, orphaned: true, teamLabel: 'Operations', assignees: [{ id: 'u9', name: 'Kiran', left: true }], can: can(), ...over });

test('its team may finish it or pass it on', () => {
  expect(leaverNote(task())).toMatchObject({ title: 'Kiran has left', canDone: true, canGive: true });
});

test('anyone else is told who it waits for, with no buttons', () => {
  expect(leaverNote(task({ can: can({ status: false, reassign: false }) }))).toMatchObject({ canDone: false, canGive: false, text: 'It waits for the Operations team or the admin.' });
});

test('nothing for a normal task, a finished one, or an older server', () => {
  expect(leaverNote(task({ orphaned: false }))).toBeNull();
  expect(leaverNote(task({ bucket: 'done' }))).toBeNull();
  expect(leaverNote(task({ orphaned: undefined }))).toBeNull();
});

test('who may reassign: the server says; an older server means whoever may edit; never a personal task', () => {
  expect(mayReassign({ can: can() })).toBe(true);
  expect(mayReassign({ can: can({ reassign: undefined, edit: true }) })).toBe(true);
  expect(mayReassign({ can: can({ reassign: undefined }) })).toBe(false);
  expect(mayReassign({ can: can(), personal: true })).toBe(false);
});
