/** Weekly scorecard: the request, the words on each card, and who is grouped where. */
import { createMockScorecardApi, scorecardPath, type ScoreCard } from '../src/api/scorecard';
import { byTeam, dayText, minutesText, scoreLines, weekText } from '../src/lib/scorecard';

const base: ScoreCard = {
  userId: 'u1', name: 'B', team: 'operations', teamLabel: 'Operations', role: 'Member', kind: 'team', joinedOn: null,
  hotSoup: { late: 0, inTime: 1 }, tasks: { done: 2, overdue: 3 }, leads: null, whatsapp: null, quotes: null, orders: null,
};
const seller: ScoreCard = {
  ...base, kind: 'seller', hotSoup: { late: 2, inTime: 0 },
  leads: { taken: null, followedUp: 0, firstReplies: 0, firstReplyOfficeMinutes: null },
  whatsapp: { replies: 1, avgOfficeMinutes: 60 },
  quotes: { made: 1, fromLeads: 0, madeValue: 1500, won: 0, wonValue: 0 }, orders: { paid: 0, value: 0 },
};
const labels = (p: ScoreCard, cur = true) => scoreLines(p, cur).map((l) => l.label);

test('the request sends only what was picked', () => {
  expect(scorecardPath()).toBe('/staff/scorecard');
  expect(scorecardPath({ week: '', team: '', cursor: null })).toBe('/staff/scorecard');
  expect(scorecardPath({ week: '2026-12-14', team: 'hr', cursor: 'c' })).toBe('/staff/scorecard?week=2026-12-14&team=hr&cursor=c');
});
test('times and days', () => {
  expect([null, 0, 45, 60, 125].map(minutesText)).toEqual(['—', '0 min', '45 min', '1 h', '2 h 5 min']);
  expect(dayText('2026-12-04')).toBe('4 Dec');
  expect(weekText({ start: '2026-12-28', end: '2027-01-03', current: false, previous: null, next: null })).toBe('28 Dec – 3 Jan');
});
test('a non-seller has no sales lines; overdue tasks only for the current week', () => {
  expect(labels(base)).toEqual(['Hot soup gone late', 'Tasks done', 'Tasks overdue now']);
  expect(labels(base, false)).toEqual(['Hot soup gone late', 'Tasks done']);
  expect(labels({ ...base, tasks: { done: 0, overdue: null } })).not.toContain('Tasks overdue now');
});
test('a seller: missing "taken" is left out, zeroes stay, late work is flagged', () => {
  const lines = scoreLines(seller, true);
  expect(labels(seller)).not.toContain('Leads taken');
  expect(lines.find((l) => l.label === 'First reply to a Meta lead')).toMatchObject({ value: '—', hint: 'None this week' });
  expect(lines.find((l) => l.label === 'WhatsApp reply time')).toMatchObject({ value: '1 h', hint: 'Average of 1 reply, office time' });
  expect(lines.find((l) => l.label === 'Quotes made')?.hint).toBe('0 from leads · ₹1,500');
  expect(lines.find((l) => l.label === 'Hot soup gone late')?.bad).toBe(true);
});
test('people sit under their team, A to Z', () => {
  const g = byTeam([base, { ...base, userId: 'u2', name: 'A' }, { ...seller, userId: 'u3', teamLabel: 'GTM' }]);
  expect(g.map((x) => [x.label, x.people.map((p) => p.name)])).toEqual([['Operations', ['A', 'B']], ['GTM', ['B']]]);
});
test('the demo steps between weeks', async () => {
  const api = createMockScorecardApi();
  const now = await api.week();
  expect((await api.week({ week: now.week.previous! })).week.next).toBe(now.week.start);
});
