/**
 * Weekly scorecard screen: a seller's card shows leads, reply times, quotes (₹),
 * paid orders, hot soup and tasks; another team's card shows only hot soup and
 * tasks; a new joiner is marked; empty times read "—"; past weeks hide "overdue
 * now"; the week arrows and the admin's team picker ask the server again.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RoleScorecard, { dayText, minutesText, type ScoreCard, type ScorecardPage } from './RoleScorecard';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: {
  get: (...a: unknown[]) => (a[0] === '/staff/office-hours' ? Promise.resolve({ officeHours: [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }] }) : get(...a)),
} }));

const wrap = (admin = false) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RoleScorecard admin={admin} /></QueryClientProvider>,
);

const seller = (over: Partial<ScoreCard> = {}): ScoreCard => ({
  userId: 'u1', name: 'Asha', team: 'sales', teamLabel: 'GTM', role: 'GTM lead', kind: 'seller', joinedOn: null,
  hotSoup: { late: 1, inTime: 3 }, tasks: { done: 4, overdue: 2 },
  leads: { taken: 6, followedUp: 9, firstReplies: 5, firstReplyOfficeMinutes: 15 },
  whatsapp: { replies: 20, avgOfficeMinutes: 75 },
  quotes: { made: 5, fromLeads: 3, madeValue: 120000, won: 2, wonValue: 48500 },
  orders: { paid: 2, value: 48500 },
  ...over,
});
const procurement = (over: Partial<ScoreCard> = {}): ScoreCard => ({
  userId: 'u2', name: 'Vijay', team: 'procurement', teamLabel: 'Procurement', role: 'Member', kind: 'team', joinedOn: '2026-12-16',
  hotSoup: { late: 0, inTime: 0 }, tasks: { done: 0, overdue: 0 }, leads: null, whatsapp: null, quotes: null, orders: null,
  ...over,
});
const page = (people: ScoreCard[], over: Partial<ScorecardPage> = {}): ScorecardPage => ({
  scope: 'all', team: null, nextCursor: null, people,
  week: { start: '2026-12-14', end: '2026-12-20', current: true, previous: '2026-12-07', next: null },
  ...over,
});

beforeEach(() => get.mockReset());

it('helpers: office minutes and calendar days', () => {
  expect(minutesText(null)).toBe('—');
  expect(minutesText(45)).toBe('45 min');
  expect(minutesText(125)).toBe('2 h 5 min');
  expect(minutesText(120)).toBe('2 h');
  expect(dayText('2026-12-14')).toBe('14 Dec');
});

it('a seller card: leads, times, quotes in ₹, paid orders, hot soup, tasks', async () => {
  get.mockResolvedValue(page([seller(), procurement()]));
  wrap(true);
  const card = await screen.findByRole('article', { name: 'Asha' });
  expect(get).toHaveBeenCalledWith('/staff/scorecard');
  const c = within(card);
  expect(c.getByText('Leads taken').nextSibling).toHaveTextContent('6');
  expect(c.getByText('15 min')).toBeInTheDocument();
  expect(c.getByText('1 h 15 min')).toBeInTheDocument();
  expect(c.getByText('3 from leads · ₹1,20,000')).toBeInTheDocument();
  expect(c.getAllByText('₹48,500')).toHaveLength(2);
  expect(c.getByText('3 close calls finished in time')).toBeInTheDocument();
  expect(c.getByText('Tasks overdue now').nextSibling).toHaveTextContent('2');
  expect(screen.getByText(/this week so far/)).toBeInTheDocument();
});

it('another team: only hot soup and tasks; a new joiner is marked', async () => {
  get.mockResolvedValue(page([procurement()]));
  wrap(true);
  const c = within(await screen.findByRole('article', { name: 'Vijay' }));
  expect(c.getByText('New — joined 16 Dec')).toBeInTheDocument();
  expect(c.queryByText('Leads taken')).toBeNull();
  expect(c.queryByText('Quotes made')).toBeNull();
  expect(c.getByText('Hot soup gone late')).toBeInTheDocument();
});

it('an empty week reads "—", and a past week hides "overdue now"', async () => {
  get.mockResolvedValue(page(
    [seller({ leads: { taken: 0, followedUp: 0, firstReplies: 0, firstReplyOfficeMinutes: null }, whatsapp: { replies: 0, avgOfficeMinutes: null }, tasks: { done: 0, overdue: null } })],
    { scope: 'self', week: { start: '2026-12-07', end: '2026-12-13', current: false, previous: '2026-11-30', next: '2026-12-14' } },
  ));
  wrap();
  const c = within(await screen.findByRole('article', { name: 'Asha' }));
  expect(c.getAllByText('—')).toHaveLength(2);
  expect(c.getByText('none this week')).toBeInTheDocument();
  expect(c.queryByText('Tasks overdue now')).toBeNull();
  expect(screen.queryByLabelText('Team')).toBeNull(); // only the admin picks a team
});

it('week arrows and the admin team picker ask the server again; Show more pages', async () => {
  get.mockResolvedValueOnce(page([seller()], { nextCursor: 'c1' }))
    .mockResolvedValueOnce(page([procurement()]))
    .mockResolvedValue(page([seller()], { week: { start: '2026-12-07', end: '2026-12-13', current: false, previous: null, next: '2026-12-14' } }));
  wrap(true);
  await screen.findByRole('article', { name: 'Asha' });
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await screen.findByRole('article', { name: 'Vijay' })).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith('/staff/scorecard?cursor=c1');
  fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
  await screen.findByText(/7 Dec – 13 Dec/);
  expect(screen.getByText(/office hours only \(Mon–Sat, 10 am – 6 pm\)/)).toBeInTheDocument(); // the hours that week had
  expect(get).toHaveBeenLastCalledWith('/staff/scorecard?week=2026-12-07');
  fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'sales' } });
  await screen.findByRole('article', { name: 'Asha' });
  expect(get).toHaveBeenLastCalledWith('/staff/scorecard?week=2026-12-07&team=sales');
});
