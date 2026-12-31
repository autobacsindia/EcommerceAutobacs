/** The calls part of the Sales team report. */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import CallsReport, { busiestMissedHour } from './CallsReport';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn() } }));

it('says how the calls went, and per person', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({
    totals: { calls: 10, answered: 8, missed: 2, answeredPercent: 80, stillWaiting: 1, calledBackInTime: 1, calledBackLate: 0 },
    missedByHour: [{ hour: 11, calls: 2 }],
    people: [{ id: 'u1', name: 'Akash', answered: 8, talkSec: 960, calledBack: 1, noAnswer: 3 }],
  });
  render(<QueryClientProvider client={new QueryClient()}><CallsReport from="2026-12-17" to="2026-12-17" /></QueryClientProvider>);
  expect(await screen.findByText(/10 calls: 8 answered \(80%\), 2 missed/)).toHaveTextContent('Most missed around 11 am (2 calls)');
  expect(screen.getByRole('row', { name: /Akash 8 .* 1 3/ })).toBeInTheDocument();
  expect(busiestMissedHour([])).toBe('');
});
