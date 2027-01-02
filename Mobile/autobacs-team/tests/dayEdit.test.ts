import type { DayPunch } from '../src/api/types';
import { dayChanges, dayLines, dayProblem, heldCount } from '../src/staff/dayEdit';

const punch = (id: string, type: DayPunch['type'], at: string, status = 'accepted'): DayPunch => ({ id, type, at, status, offline: false, breakKind: null, place: { kind: 'site', name: '' } });
const D = '2027-01-01';
const day = [punch('a', 'in', '2027-01-01T06:40:25.000Z'), punch('b', 'out', '2027-01-01T19:15:00.000Z'), punch('c', 'in', '2027-01-01T04:00:00.000Z', 'pending_review')];

test('times show in India time; entries waiting for a check are not edited here', () => {
  expect(dayLines(day).map((l) => `${l.type} ${l.time}`)).toEqual(['in 12:10', 'out 00:45']);
  expect(heldCount(day)).toBe(1);
});
test('only what changed is sent, and a late clock-out stays on its own date', () => {
  const [a, b] = dayLines(day);
  expect(dayChanges(D, [a, b])).toEqual([]);
  expect(dayChanges(D, [{ ...a, time: '09:05' }, { ...b, time: '00:15' }])).toEqual([
    { id: 'a', at: '2027-01-01T03:35:00.000Z' }, { id: 'b', at: '2027-01-01T18:45:00.000Z' },
  ]);
  expect(dayChanges(D, [a, { ...b, removed: true }, { key: 'n', type: 'out', time: '17:00' }])).toEqual([
    { id: 'b', remove: true }, { type: 'out', at: '2027-01-01T11:30:00.000Z' },
  ]);
});
test('what is still missing', () => {
  const [a] = dayLines(day);
  expect(dayProblem(D, [a], 'why not')).toBe('Nothing has changed.');
  expect(dayProblem(D, [a, { key: 'n', type: 'out', time: '' }], 'why not')).toBe('Give every entry a time.');
  expect(dayProblem(D, [{ ...a, time: '09:00' }], '')).toMatch(/Say why/);
  expect(dayProblem(D, [{ ...a, time: '09:00' }], 'phone off')).toBe('');
});
