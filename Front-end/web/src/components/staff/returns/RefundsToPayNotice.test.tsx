import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RefundsToPayNotice from './RefundsToPayNotice';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a) } }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...p }: { children: React.ReactNode; href: string }) => <a href={href} {...p}>{children}</a> }));

const renderNotice = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RefundsToPayNotice /></QueryClientProvider>,
);

beforeEach(() => get.mockReset());

/*
  Regression (2026-12-08): Accounts sent a customer's bank-transfer refund to the admin,
  and the admin could not find it under Payments → "To pay" — it is not a payment
  request and lives on /admin/approvals. The money screens now say so.
*/
it('tells the admin a customer refund is waiting, and links to where it is paid', async () => {
  get.mockResolvedValue({ returns: [], summary: { count: 1, capped: false, total: 11610 } });
  renderNotice();
  const link = await screen.findByRole('status');
  expect(link).toHaveTextContent('1 customer refund waiting for you to pay — ₹11,610');
  expect(link).toHaveAttribute('href', '/admin/approvals');
  // The same queue the "Customer refunds to pay" list reads.
  expect(get).toHaveBeenCalledWith('/staff/returns?queue=payout');
});

it('counts several, without a total when the server gives none', async () => {
  get.mockResolvedValue({ returns: [], summary: { count: 3, capped: false } });
  renderNotice();
  expect(await screen.findByRole('status')).toHaveTextContent(/^3 customer refunds waiting for you to pay\s*Approved/);
});

it.each([
  ['nothing is waiting', () => get.mockResolvedValue({ returns: [], summary: { count: 0, capped: false } })],
  ['the queue cannot be read', () => get.mockRejectedValue(new Error('Not authorized.'))],
])('shows nothing when %s', async (_name, arrange) => {
  arrange();
  const { container } = renderNotice();
  await waitFor(() => expect(get).toHaveBeenCalled());
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});
