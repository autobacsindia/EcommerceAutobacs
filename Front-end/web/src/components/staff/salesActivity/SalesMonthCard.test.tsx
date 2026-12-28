/** The dashboard's month-end countdown and "no sale" note: only when they apply, the server's figures as sent. */
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import SalesMonthCard from './SalesMonthCard';
import type { SalesMonth } from './salesActivity';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn() } }));
const get = apiClient.get as jest.Mock;
const M: SalesMonth = {
  month: '2026-12', daysLeft: 4, countdown: true, target: 4000000, done: 874524, left: 3125476, reached: false,
  me: { sales: 3, value: 259676 }, noSale: null,
};
const show = (over: Partial<SalesMonth> = {}) => {
  get.mockReset().mockResolvedValue({ ...M, ...over });
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SalesMonthCard /></QueryClientProvider>);
};

it('the last days: days left, team target, sold, left, and my own sales', async () => {
  show();
  expect(await screen.findByText('4 days left in December')).toBeInTheDocument();
  for (const t of ['₹40,00,000', '₹8,74,524', '₹31,25,476', 'Your own: 3 sales · ₹2,59,676']) expect(screen.getByText(t)).toBeInTheDocument();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '21');
  expect(screen.queryByText(/No sale closed/)).not.toBeInTheDocument();
});

it('the last day, and the target reached', async () => {
  const { unmount } = show({ daysLeft: 1 });
  expect(await screen.findByText('Last day of December')).toBeInTheDocument();
  unmount();
  show({ reached: true, done: 4100000, left: 0 });
  expect(await screen.findByText('The team reached ₹40,00,000')).toBeInTheDocument();
});

it('no sale for 3 working days shows on any day of the month', async () => {
  show({ countdown: false, daysLeft: 20, noSale: { days: 3, lastSaleAt: '2026-12-07T06:00:00Z' } });
  expect(await screen.findByText('No sale closed in 3 working days')).toBeInTheDocument();
  expect(screen.queryByText(/days left/)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open my quotations' })).toHaveAttribute('href', '/team/sales/quotations');
});

it('says nothing the rest of the time', async () => {
  const { container } = show({ countdown: false, daysLeft: 20 });
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
