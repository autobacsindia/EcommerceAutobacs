import { audienceText, noticeForm, noticeInput, noticeProblem, unsureText } from '../src/staff/notices';
import { ApiError } from '../src/api/http';
import type { HrAnnouncement } from '../src/api/types';

const ok = { ...noticeForm(), title: ' Closed ', body: ' Bye ' };
const file = { uri: 'file:///a.pdf', name: 'a.pdf', mimeType: 'application/pdf' };

test('what the form stops before sending', () => {
  expect(noticeProblem(ok)).toBe('');
  expect(noticeProblem({ ...ok, title: ' ' })).toBe('Add a title.');
  expect(noticeProblem({ ...ok, title: 'x'.repeat(121) })).toMatch(/120/);
  expect(noticeProblem({ ...ok, body: '' })).toMatch(/Write/);
  expect(noticeProblem({ ...ok, mode: 'teams' })).toMatch(/team/);
  expect(noticeProblem({ ...ok, mode: 'people' })).toMatch(/person/);
});
test('only the chosen audience is sent; a new file replaces, so nothing is "removed"', () => {
  const people = [{ id: 'e1', name: 'A', team: 'hr' }];
  expect(noticeInput({ ...ok, teams: ['hr'], people }, null, false)).toMatchObject({ title: 'Closed', body: 'Bye', audience: { mode: 'all' } });
  expect(noticeInput({ ...ok, mode: 'people', people }, null, true)).toMatchObject({ audience: { mode: 'people', employees: ['e1'] }, removeAttachment: true });
  expect(noticeInput(ok, file, true).removeAttachment).toBe(false);
});
test('who it is for, in words', () => {
  const a = (x: Partial<HrAnnouncement['audience']>) => ({ mode: 'all' as const, teams: [], employees: [], people: [], ...x });
  const p = (name: string) => ({ id: name, name, team: '' });
  expect(audienceText(a({}))).toBe('Everyone');
  expect(audienceText(a({ mode: 'teams', teams: ['sales', 'accounts'] }))).toBe('GTM, Accounts');
  expect(audienceText(a({ mode: 'people', people: [p('A')] }))).toBe('1 person: A');
  expect(audienceText(a({ mode: 'people', people: ['A', 'B', 'C', 'D'].map(p) }))).toBe('4 people: A, B, C and more');
});
test('no answer is "not sure"; a refusal is the server’s own words', () => {
  expect(unsureText(new ApiError('timeout', 0, 'TIMEOUT'), 'the Live list')).toMatch(/could not confirm.*the Live list/);
  expect(unsureText(new ApiError('Bad file', 400), 'the Live list')).toBeNull();
});
