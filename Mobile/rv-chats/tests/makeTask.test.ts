/** "Make a task" on a message (src/lib/makeTask.ts). */
import { createChatApi } from '../src/api/chat';
import type { Http } from '../src/api/http';
import { newClientId } from '../src/lib/ids';
import { addDays, canMakeTask, dueChoices, istToday, NOTES_MAX, taskFrom, TITLE_MAX } from '../src/lib/makeTask';
import { msg } from './fixtures';

const photo = { name: 'bill.jpg', mime: 'image/jpeg', url: '/x' } as never;

test('a short message is the title and is not repeated in the notes', () => {
  expect(taskFrom(msg({ text: 'Call *Arjun* about the lamps' }))).toEqual({ title: 'Call Arjun about the lamps', notes: '' });
});
test('a longer one: first line is the title, all of it is in the notes, files are named', () => {
  const t = taskFrom(msg({ text: '\nPack order 512\n- lamps\n- mats', attachments: [photo] }));
  expect(t.title).toBe('Pack order 512');
  expect(t.notes).toContain('Pack order 512');
  expect(t.notes).toContain('lamps');
  expect(t.notes).toMatch(/Files in the chat: bill\.jpg$/);
});
test('a very long line is cut at a word and stays inside the server’s limits', () => {
  const t = taskFrom(msg({ text: 'word '.repeat(6000) }));
  expect(t.title.length).toBeLessThanOrEqual(TITLE_MAX);
  expect(t.title).toMatch(/word…$/);
  expect(t.notes.length).toBeLessThanOrEqual(NOTES_MAX);
  expect(taskFrom(msg({ text: 'x'.repeat(500) })).title).toHaveLength(TITLE_MAX);
});
test('only a photo: the title is left for the person to write', () => {
  expect(taskFrom(msg({ text: '', attachments: [photo] }))).toEqual({ title: '', notes: 'Files in the chat: bill.jpg' });
});
test('not on order updates, deleted or unsent messages', () => {
  expect(canMakeTask(msg({}))).toBe(true);
  expect(canMakeTask(msg({ kind: 'system' }))).toBe(false);
  expect(canMakeTask(msg({ deleted: true }))).toBe(false);
  expect(canMakeTask(msg({ pending: 'failed' }))).toBe(false);
});
test('only days the priority allows are offered, counted in Indian days', () => {
  expect(istToday(Date.parse('2026-12-31T19:00:00Z'))).toBe('2027-01-01');
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  const labels = (p: 'urgent' | 'high' | 'normal') => dueChoices('2026-12-22', p).map((d) => d.label);
  expect(labels('urgent')).toEqual(['Today', 'No date']);
  expect(labels('high')).toEqual(['Today', 'Tomorrow', 'No date']);
  expect(labels('normal')).toEqual(['Today', 'Tomorrow', 'In 3 days', 'In a week', 'No date']);
  expect(dueChoices('2026-12-22', 'urgent', { approvalAfterDays: 9, maxDays: { urgent: 1, high: 1, normal: 1, low: 1 } })).toHaveLength(3);
});
test('goes to the staff Tasks API with an id the server accepts for retries', async () => {
  const post = jest.fn(async () => ({ task: { id: 't1', code: 'T-12' } }));
  const clientId = newClientId();
  expect(clientId).toMatch(/^[\w-]{8,64}$/);
  const input = { title: 'x y', description: '', priority: 'normal' as const, dueOn: null, assigneeIds: ['u1'], clientId };
  expect(await createChatApi({ post } as unknown as Http, async () => new Blob()).makeTask(input)).toEqual({ id: 't1', code: 'T-12' });
  expect(post).toHaveBeenCalledWith('/staff/tasks', input);
});
