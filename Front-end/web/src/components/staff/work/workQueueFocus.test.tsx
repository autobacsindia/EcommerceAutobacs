/**
 * An alert (hot soup, a panel pop-up, a phone notification) opens a work list
 * with `?order=<id>`: that order is shown on top with its buttons, wherever it
 * sits in the list. Regression for #D50E38AC (2026-12-06): the marketing head's
 * out-of-stock alert opened "Order processing", which refuses him and has no
 * "Customer will wait" / "Customer wants refund" buttons.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WorkQueueList from './WorkQueueList';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('./WorkOrderPanel', () => ({ __esModule: true, default: ({ orderId }: { orderId: string }) => <div data-testid="panel">panel {orderId}</div> }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const ID = '6a1b2c3d4e5f6a7b8c9d0e1f';
const row = (id: string, number: string) => ({
  id, orderNumber: number, createdAt: '2026-12-04T05:00:00Z', enteredAt: '2026-12-04T05:00:00Z', paidAt: '2026-12-04T05:00:00Z',
  soldBy: 'Website', city: 'Kochi', customer: { name: 'Ravi' }, lines: [{ name: 'Snorkel', variantLabel: null, quantity: 1 }],
  summary: 'Out of stock — ask customer', summaryStage: 'customer_decision', totalAmount: 6000, pinned: false,
});

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ orders: [], nextCursor: null });
});

it('opens the alert\'s order on top, with its panel, and a close link that keeps the rest of the address', async () => {
  addressBar.reset('/team/decisions', `order=${ID}&q=ravi`);
  get.mockResolvedValue({ orders: [row(ID, 'D50E38AC'), row('6a1b2c3d4e5f6a7b8c9d0e20', 'OTHER1')], nextCursor: null });
  wrap(<WorkQueueList queue="decisions" />);

  const focus = screen.getByRole('region', { name: 'Order from your alert' });
  expect(within(focus).getByTestId('panel')).toHaveTextContent(`panel ${ID}`);
  expect(within(focus).getByRole('link', { name: 'Close this order' })).toHaveAttribute('href', '/team/decisions?q=ravi');
  // Listed once: the other order is a row, the focused one is not repeated below.
  expect(await screen.findByText(/OTHER1/)).toBeInTheDocument();
  expect(screen.queryByText(/D50E38AC/)).toBeNull();
  // Never sent to the list API as a filter.
  await waitFor(() => expect(get).toHaveBeenCalled());
  for (const [url] of get.mock.calls) expect(String(url)).not.toContain('order=');
});

it('only that order is waiting: no "nothing waiting" message under it', async () => {
  addressBar.reset('/team/decisions', `order=${ID}`);
  get.mockResolvedValue({ orders: [row(ID, 'D50E38AC')], nextCursor: null });
  wrap(<WorkQueueList queue="decisions" />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText(/Loading/)).toBeNull());
  expect(screen.queryByText(/No out-of-stock items/)).toBeNull();
  expect(screen.getByTestId('panel')).toBeInTheDocument();
});

it('ignores anything that is not an order id, and shows the list as before', async () => {
  addressBar.reset('/team/decisions', 'order=../../admin');
  wrap(<WorkQueueList queue="decisions" />);
  expect(await screen.findByText(/No out-of-stock items/)).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Order from your alert' })).toBeNull();
  expect(screen.queryByTestId('panel')).toBeNull();
});
