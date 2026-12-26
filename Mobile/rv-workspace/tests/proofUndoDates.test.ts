import { createTasksApi } from '../src/api/tasks';
import { createWorkApi, transferFile } from '../src/api/work';
import type { Http } from '../src/api/http';
import { askKind, dueKeyText, dueText, isAhead } from '../src/lib/taskDates';

const calls: unknown[][] = [];
const http = { post: async (...a: unknown[]) => { calls.push(a); return { task: {}, order: {} }; } } as unknown as Http;
const tasks = createTasksApi({ http, isWeb: false, baseUrl: '', downloadPdf: async () => '' });
const t = { id: 't1', rev: 7 };
beforeEach(() => { calls.length = 0; });

test('asking for and answering a new date carry the version that was read', async () => {
  await tasks.askNewDate(t, { reason: 'more_work', note: 'Busy', dueOn: '2026-12-30', dueTime: null });
  await tasks.decideNewDate(t, { decision: 'approve' });
  await tasks.decideNewDate(t, { decision: 'approve', dueOn: '2026-12-31', dueTime: '17:00' });
  await tasks.decideDue(t, { decision: 'reject', note: 'Sooner' });
  expect(calls).toEqual([
    ['/staff/tasks/t1/new-date', { rev: 7, reason: 'more_work', note: 'Busy', dueOn: '2026-12-30' }],
    ['/staff/tasks/t1/new-date/decision', { rev: 7, decision: 'approve' }],
    ['/staff/tasks/t1/new-date/decision', { rev: 7, decision: 'approve', dueOn: '2026-12-31', dueTime: '17:00' }],
    ['/staff/tasks/t1/due-approval', { rev: 7, decision: 'reject', note: 'Sooner' }],
  ]);
});

test('undo delivered names the parcel; the proof path is the staff one', async () => {
  await createWorkApi({ http, baseUrl: '', downloadPdf: async () => '' }).undoDelivered('o1', 's1');
  expect(calls).toEqual([['/staff/work/orders/o1/undo-delivered', { shipmentId: 's1' }]]);
  expect(transferFile('b', 'f')).toBe('/api/v1/staff/bank-transfers/b/files/f');
});

test('a new date must still be ahead, India time', () => {
  const now = new Date('2026-12-26T19:00:00Z'); // 00:30 on the 27th in India
  expect(isAhead('2026-12-26', null, now)).toBe(false);
  expect(isAhead('2026-12-27', null, now)).toBe(true);
  expect(isAhead('2026-12-27', '00:30', now)).toBe(false);
  expect(isAhead('2026-12-27', '00:31', now)).toBe(true);
  expect(isAhead('', null, now)).toBe(false);
});

test('which words are asked', () => {
  const can = { status: true, comment: true, checklist: true, accept: true, edit: false };
  expect([askKind({ overdue: true, can }), askKind({ overdue: false, can }), askKind({ overdue: false, can: { ...can, accept: false } })]).toEqual(['late', 'start', 'early']);
  expect(dueKeyText('2026-12-30 17:00')).toBe(dueText('2026-12-30', '17:00'));
  expect(dueKeyText('2026-12-30')).toBe(dueText('2026-12-30'));
});
