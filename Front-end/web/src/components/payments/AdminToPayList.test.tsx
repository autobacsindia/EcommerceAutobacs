import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminToPayList, { payHref, type ToPayRow } from './AdminToPayList';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a) } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...p }: { children: React.ReactNode; href: string }) => <a href={href} {...p}>{children}</a> }));

const row = (over: Partial<ToPayRow>): ToPayRow => ({
  key: 'request:r1', type: 'supplier', typeLabel: 'Supplier payment', id: 'r1', ref: 'PR-0212', who: 'Auto Connections', detail: '#10B90E07 · Amalek',
  amount: 1200, amountNote: '', status: 'to_pay', statusLabel: 'To pay', waitingSince: '2026-12-07T05:32:41.194Z', ...over,
});
const refund = row({ key: 'return:x1', type: 'refund_bank', typeLabel: 'Customer refund — bank transfer', id: 'x1', ref: '56ABE645', who: 'Amalek john c', detail: '#10B90E07 · Sent by Fathima KA', amount: 11610 });
const totals = { onHold: 0, onHoldTotal: 0, failed: 0, unpriced: 0 };
const page = (items: ToPayRow[], over: Record<string, unknown> = {}) => ({
  success: true, items, nextCursor: null, type: '', truncated: false,
  summary: { count: 2, total: 12810, ...totals, byType: [
    { type: 'supplier', label: 'Supplier payment', count: 1, total: 1200, ...totals },
    { type: 'refund_bank', label: 'Customer refund — bank transfer', count: 1, total: 11610, ...totals },
  ] },
  ...over,
});

const renderList = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminToPayList /></QueryClientProvider>,
);

beforeEach(() => { get.mockReset(); addressBar.reset('/admin/payments'); });

it('lists a customer refund beside a supplier payment, with type, status, amount and the server\'s total', async () => {
  get.mockResolvedValue(page([row({}), refund]));
  renderList();
  const link = await screen.findByRole('link', { name: /Amalek john c/ });
  expect(get).toHaveBeenCalledWith('/admin/to-pay');
  expect(link).toHaveTextContent('Customer refund — bank transfer');
  expect(link).toHaveTextContent('To pay');
  expect(link).toHaveTextContent('₹11,610');
  expect(link).toHaveTextContent('Sent by Fathima KA');
  // It opens the existing pay screen for that kind — the list itself pays nothing.
  expect(link).toHaveAttribute('href', '/admin/approvals');
  expect(screen.getByRole('link', { name: /Auto Connections/ })).toHaveAttribute('href', '/admin/payments?view=all&status=all&open=r1');
  // The total is the server's figure, never summed here.
  expect(screen.getByTestId('to-pay-total')).toHaveTextContent('₹12,810 · 2 items');
  expect(screen.queryByRole('button', { name: /I've paid|record|refund ₹|mark paid/i })).not.toBeInTheDocument();
});

it('says what is held, failed or not yet priced, and never shows ₹0 for an unknown amount', async () => {
  get.mockResolvedValue(page([
    row({ key: 'a', status: 'on_hold', statusLabel: 'On hold', amount: 2850 }),
    row({ key: 'b', amount: null, amountNote: 'THB 22,950 — rupees known when paid' }),
    row({ key: 'c', type: 'refund_order', typeLabel: 'Customer refund — order / cancelled item', id: 'ord9', status: 'failed', statusLabel: 'Failed — needs action', amount: 400, amountNote: 'Razorpay: insufficient balance' }),
  ], { summary: { count: 3, total: 400, onHold: 1, onHoldTotal: 2850, failed: 1, unpriced: 1, byType: [] } }));
  renderList();
  expect(await screen.findByText('1 on hold (₹2,850, not counted) · 1 with no rupee amount yet · 1 failed')).toBeInTheDocument();
  const rows = screen.getAllByRole('listitem');
  expect(within(rows[1]).getByText('—')).toBeInTheDocument();
  expect(within(rows[1]).getByText('THB 22,950 — rupees known when paid')).toBeInTheDocument();
  expect(within(rows[2]).getByText('Failed — needs action')).toBeInTheDocument();
  expect(within(rows[2]).getByRole('link')).toHaveAttribute('href', '/admin/refunds?status=failed&q=ord9');
});

it('narrows to one kind through the address, keeping the server\'s counts on the chips', async () => {
  get.mockResolvedValue(page([row({}), refund]));
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: 'Customer refund — bank transfer · 1 · ₹11,610' }));
  expect(addressBar.replace).toHaveBeenLastCalledWith('/admin/payments?type=refund_bank', { scroll: false });
});

it('asks the server for one kind when the address names it, and for the next page by cursor', async () => {
  addressBar.search = 'type=refund_bank';
  get.mockResolvedValueOnce(page([refund], { nextCursor: 'CUR1', type: 'refund_bank' }));
  get.mockResolvedValueOnce({ success: true, items: [row({ key: 'return:x2', who: 'Second customer' })], nextCursor: null, type: 'refund_bank', truncated: false });
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('Second customer')).toBeInTheDocument();
  expect(get.mock.calls.map((c) => c[0])).toEqual(['/admin/to-pay?type=refund_bank', '/admin/to-pay?type=refund_bank&cursor=CUR1']);
  expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
});

it('shows an empty state, a load error, and a warning when a queue was cut short', async () => {
  get.mockResolvedValueOnce(page([], { summary: { count: 0, total: 0, ...totals, byType: [] } }));
  const { unmount } = renderList();
  expect(await screen.findByText('Nothing is waiting for you to pay.')).toBeInTheDocument();
  unmount();

  get.mockRejectedValueOnce(new Error('Not authorized.'));
  const second = renderList();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load what is to pay.');
  second.unmount();

  get.mockResolvedValueOnce(page([row({})], { truncated: true }));
  renderList();
  await waitFor(() => expect(screen.getByText(/longer than this list reads at once/)).toBeInTheDocument());
});

it('sends every kind to the screen that already pays it', () => {
  const href = (type: ToPayRow['type'], status: ToPayRow['status'] = 'to_pay') => payHref({ type, id: 'id1', status });
  expect(['supplier', 'expense', 'reimbursement', 'subscription'].map((t) => href(t as ToPayRow['type']))).toEqual(Array(4).fill('/admin/payments?view=all&status=all&open=id1'));
  expect(href('refund_bank')).toBe('/admin/approvals');
  expect(href('refund_order')).toBe('/admin/refunds?status=pending&q=id1');
  expect(href('refund_extra')).toBe('/admin/refunds');
  expect(href('affiliate')).toBe('/admin/affiliates/payouts');
});
