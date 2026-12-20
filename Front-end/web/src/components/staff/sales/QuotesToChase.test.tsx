/**
 * "Quotes to chase" on the Quotations page: rows from the server (oldest first,
 * as served), the ₹ total, days since sent, a link to the quotation; the team
 * view names the seller; "Show more" asks for the next page; nothing to chase
 * shows nothing.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QuotesToChase from './QuotesToChase';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const wrap = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><QuotesToChase /></QueryClientProvider>,
);
const row = (over = {}) => ({
  id: 'q1', number: 'QT-7F3A91C2', customer: { name: 'Rahul Menon', phone: '9846000000' }, totalAmount: 42300,
  sentAt: '2026-12-14T06:00:00.000Z', daysSinceSent: 5, lastTouchedAt: '2026-12-16T06:00:00.000Z', daysIdle: 3,
  validUntil: '2026-12-21T06:00:00.000Z', salesPerson: 'Asha', ...over,
});

beforeEach(() => get.mockReset());

it('shows each quote to chase with customer, ₹ total, days since sent and a link', async () => {
  get.mockResolvedValue({ quotes: [row()], nextCursor: null, chaseAfterDays: 2, scope: 'mine', summary: { count: 1, capped: false, total: 42300 } });
  wrap();
  expect(await screen.findByText('Rahul Menon')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/staff/sales/quotations-to-chase');
  expect(screen.getByRole('heading', { name: /Quotes to chase \(1\)/ })).toBeInTheDocument();
  expect(screen.getByText('₹42,300')).toBeInTheDocument();
  expect(screen.getByText('Sent 5 days ago')).toBeInTheDocument();
  expect(screen.getByText(/Nothing done for 3 days/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /QT-7F3A91C2/ })).toHaveAttribute('href', '/team/sales/quotations/q1');
  // A seller's own list does not repeat their name on every row.
  expect(screen.queryByText('Asha')).toBeNull();
});

it('the team view names the seller; Show more asks for the next page', async () => {
  get.mockResolvedValueOnce({ quotes: [row()], nextCursor: 'c1', chaseAfterDays: 2, scope: 'team', summary: { count: 2, capped: false, total: 0 } })
    .mockResolvedValueOnce({ quotes: [row({ id: 'q2', customer: { name: 'Divya', phone: '' }, salesPerson: 'Vijay' })], nextCursor: null, chaseAfterDays: 2, scope: 'team' });
  wrap();
  expect(await screen.findByText('Asha')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('Divya')).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith('/staff/sales/quotations-to-chase?cursor=c1');
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
});

it('shows nothing when there is nothing to chase', async () => {
  get.mockResolvedValue({ quotes: [], nextCursor: null, chaseAfterDays: 2, scope: 'mine', summary: { count: 0, capped: false, total: 0 } });
  const { container } = wrap();
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
