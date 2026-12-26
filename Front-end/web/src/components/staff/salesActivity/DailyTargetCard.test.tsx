/**
 * The GTM target card: the ring, how many are left, streak, badges, the last 7 days.
 */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import DailyTargetCard from './DailyTargetCard';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const get = apiClient.get as jest.Mock;

const week = ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']
  .map((day, i) => ({ day, followUps: [50, 55, 0, 51, 60, 52, 32][i], messages: 0, calls: 0 }));
const day = {
  day: '2026-12-17', followUps: 32, messages: 20, calls: 14, target: 50, left: 18, taken: 12, takenTarget: 50, takenLeft: 38, overdue: 3, streak: 5, streakCapped: false,
  badges: [{ key: 'streak_5', label: '5-day streak', hint: '5 workdays in a row at the target' }], week,
};

const renderCard = (props = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <DailyTargetCard {...props} />
  </QueryClientProvider>,
);

beforeEach(() => get.mockReset());

it('shows done of target, how many are left, the streak, badges and the week', async () => {
  get.mockResolvedValue(day);
  renderCard();
  expect(await screen.findByRole('img', { name: '32 of 50 follow-ups done today' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: '12 of 50 new leads taken today' })).toBeInTheDocument();
  expect(screen.getByText('38 more new leads to take')).toBeInTheDocument();
  expect(screen.getByText('3 follow-ups overdue')).toBeInTheDocument();
  expect(screen.getByText('18 left to reach 50')).toBeInTheDocument();
  expect(screen.getByText('5 workdays in a row at the target')).toBeInTheDocument();
  expect(screen.getByText('20 WhatsApp messages')).toBeInTheDocument();
  expect(screen.getByText('14 call taps')).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Badges' })).toHaveTextContent('5-day streak');
  expect(screen.getByRole('list', { name: 'Last 7 days' }).querySelectorAll('li')).toHaveLength(7);
  expect(screen.getByText(/They are not Roav Points/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/staff/sales-activity/me');
});

it('compact (the home page): no week chart, a link to Follow-ups', async () => {
  get.mockResolvedValue(day);
  renderCard({ compact: true });
  expect(await screen.findByText('18 left to reach 50')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Last 7 days' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Open follow-ups/ })).toHaveAttribute('href', '/team/follow-ups');
});

it('target done: says so', async () => {
  get.mockResolvedValue({ ...day, followUps: 50, left: 0 });
  renderCard();
  expect(await screen.findByText('Target done for today')).toBeInTheDocument();
});

it('new leads: one left, done, and extra', async () => {
  get.mockResolvedValue({ ...day, taken: 49, takenLeft: 1 });
  const one = renderCard();
  expect(await screen.findByText('1 more new lead to take')).toBeInTheDocument();
  one.unmount();
  get.mockResolvedValue({ ...day, taken: 50, takenLeft: 0 });
  const done = renderCard();
  expect(await screen.findByText('New leads done for today')).toBeInTheDocument();
  done.unmount();
  get.mockResolvedValue({ ...day, taken: 53, takenLeft: 0 });
  renderCard();
  expect(await screen.findByText('New leads done, 3 extra')).toBeInTheDocument();
});

it('a failed load says so instead of showing zero', async () => {
  get.mockRejectedValue(new Error('down'));
  renderCard();
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load today/);
  expect(screen.queryByText(/left to reach/)).not.toBeInTheDocument();
});

it('says nothing about overdue when that count failed, and "Nothing overdue" at zero', async () => {
  get.mockResolvedValue({ ...day, overdue: null });
  const { unmount } = renderCard();
  await screen.findByText('38 more new leads to take');
  expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
  unmount();
  get.mockResolvedValue({ ...day, overdue: 0 });
  renderCard();
  expect(await screen.findByText('Nothing overdue')).toBeInTheDocument();
});
