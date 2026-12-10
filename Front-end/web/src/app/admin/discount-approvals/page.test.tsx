/**
 * Admin discount approvals: the server pages 25 waiting quotations at a time, so the
 * page must follow `nextCursor` — otherwise request 26 onward is never seen.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminDiscountApprovalsPage from './page';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));
jest.mock('@/components/staff/sales/DiscountApprovalPanel', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/staff/sales/QuoteDiscountSummary', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/staff/ProductLink', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));

const quote = (n: number) => ({
  id: `q${n}`, number: `Q-${n}`, customer: { name: `Customer ${n}` }, salesPerson: 'Ravi',
  items: [], subtotal: 0, discount: 0, totalAmount: 0, approval: null,
});

it('shows the first page, then "Show more" loads the next with the server cursor', async () => {
  get.mockImplementation((url: string) => Promise.resolve(url.includes('cursor=c2')
    ? { quotations: [quote(26)], nextCursor: null }
    : { quotations: [quote(1)], nextCursor: 'c2' }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminDiscountApprovalsPage /></QueryClientProvider>);
  expect(await screen.findByText('Q-1 · Customer 1')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/staff/sales/quotations?status=approval');
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('Q-26 · Customer 26')).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith('/staff/sales/quotations?status=approval&cursor=c2');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull());
  expect(screen.getByText('Q-1 · Customer 1')).toBeInTheDocument();
});
