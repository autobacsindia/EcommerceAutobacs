/** The Procurement head's view of customer payments and refunds: what it shows, and that it offers nothing to press. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CustomerMoneyList from './CustomerMoneyList';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a) } }));
const replace = jest.fn();
let search = '';
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace }), usePathname: () => '/team/payments', useSearchParams: () => new URLSearchParams(search),
}));

const show = (view: 'received' | 'refunds') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CustomerMoneyList view={view} /></QueryClientProvider>,
);
const row = { id: 'o1', orderNumber: '#ABCD1234', customer: 'Ravi Nair', amount: 5000, status: 'paid', statusLabel: 'Paid', method: 'Bank transfer', reference: 'UTR123456', placedAt: '2026-12-01T06:00:00Z', paidAt: '2026-12-02T06:00:00Z', confirmedBy: 'Anu' };
const order = {
  id: 'o1', orderNumber: '#ABCD1234', customer: 'Ravi Nair', orderStatusLabel: 'Being processed', status: 'paid', statusLabel: 'Paid', placedAt: '2026-12-01T06:00:00Z', paidAt: '2026-12-02T06:00:00Z',
  money: { orderTotal: 5000, priceChange: 0, extrasPaid: 0, totalToCollect: 5000, received: 5000, refunded: 2500, refundInProgress: 0, corrections: 0, toCollect: 0, finalAmount: 2500 },
  payments: [{ id: 't1', label: 'Order (bank)', amount: 5000, method: 'Bank transfer', reference: 'UTR123456', status: 'confirmed', at: '2026-12-02T06:00:00Z', refunded: 0, recordedBy: 'Gita', recordedAt: '2026-12-02T06:00:00Z', checkedBy: 'Anu', checkedAt: '2026-12-03T06:00:00Z', note: '', files: [{ id: 'f1', contentType: 'image/jpeg' }] }],
  attempts: [{ at: '2026-12-01T06:00:00Z', amount: 5000, method: 'debit_card', why: 'Card declined by bank' }],
  extras: [], moved: [],
  refunds: [{ label: 'Cancelled items (1)', amount: 2500, status: 'completed', statusLabel: 'Refunded', method: 'UPI', reference: 'UPIBACK1', paidAt: '2026-12-06T06:00:00Z', problem: '', undoneAt: null, by: 'Anu' }],
  timeline: [{ at: '2026-12-01T06:00:00Z', kind: 'order', what: 'Order placed', who: 'Customer', note: '' }, { at: '2026-12-06T06:00:00Z', kind: 'money', what: 'Refund sent: ₹2,500', who: '', note: '' }],
};
beforeEach(() => { get.mockReset(); replace.mockReset(); search = ''; });

it('lists what customers paid and asks for more with the cursor', async () => {
  get.mockResolvedValueOnce({ rows: [row], nextCursor: 'c 1' }).mockResolvedValueOnce({ rows: [{ ...row, id: 'o2', orderNumber: '#SECOND00' }], nextCursor: null });
  show('received');
  expect(await screen.findByText('#ABCD1234 · Ravi Nair')).toBeInTheDocument();
  expect(screen.getByText(/Bank transfer · Ref UTR123456 · Checked by Anu/)).toBeInTheDocument();
  expect(get.mock.calls[0][0]).toBe('/customer-money?view=received&status=paid&sort=newest');
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await screen.findByText(/#SECOND00/)).toBeInTheDocument();
  expect(get.mock.calls[1][0]).toContain('cursor=c+1');
});

it('keeps a status and search from the address, and ignores one the list does not have', async () => {
  search = 'tab=all&money=refunds&status=pending&q=ravi';
  get.mockResolvedValue({ rows: [{ ...row, key: 'k', amount: null, status: 'pending', statusLabel: 'To be refunded' }], nextCursor: null });
  const { unmount } = show('refunds');
  expect(await screen.findByText('Amount not set yet')).toBeInTheDocument();
  expect(get.mock.calls[0][0]).toBe('/customer-money?view=refunds&status=pending&sort=newest&q=ravi');
  unmount();
  search = 'status=to_approve';
  show('received');
  await waitFor(() => expect(get.mock.calls.at(-1)![0]).toContain('status=paid'));
});

it('says when nothing matches and when it could not load', async () => {
  get.mockResolvedValueOnce({ rows: [], nextCursor: null });
  const { unmount } = show('refunds');
  expect(await screen.findByText('No refunds here.')).toBeInTheDocument();
  unmount();
  get.mockRejectedValueOnce(new Error('x'));
  show('received');
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});

it('one order: payments, a failed try, refunds and history — and nothing to press but close', async () => {
  search = 'open=o1';
  get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/customer-money/o1') ? { order } : { rows: [], nextCursor: null }));
  show('received');
  const panel = await screen.findByLabelText('Customer money');
  expect(await screen.findByText('Order #ABCD1234 · Ravi Nair')).toBeInTheDocument();
  expect(panel).toHaveTextContent('Recorded by Gita');
  expect(panel).toHaveTextContent('Checked by Anu');
  expect(panel).toHaveTextContent('Debit card · Card declined by bank');
  expect(panel).toHaveTextContent('UPI · Ref UPIBACK1');
  expect(panel).toHaveTextContent('Refund sent: ₹2,500');
  expect(screen.getByRole('link', { name: /Payment screenshot/ })).toHaveAttribute('href', '/api/v1/customer-money/transfers/t1/files/f1');
  expect([...panel.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Close']);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(replace).toHaveBeenCalledWith('/team/payments', { scroll: false });
});

it('the date and amount filters go into the address', async () => {
  get.mockResolvedValue({ rows: [], nextCursor: null });
  show('received');
  fireEvent.change(screen.getByLabelText(/: from$/, { selector: '[aria-label^="Paid on"]' }), { target: { value: '05/12/2026' } });
  await waitFor(() => expect(replace).toHaveBeenLastCalledWith('/team/payments?from=2026-12-05', { scroll: false }));
  const min = screen.getByLabelText('Amount: from');
  fireEvent.change(min, { target: { value: '700' } });
  fireEvent.blur(min);
  expect(replace).toHaveBeenLastCalledWith('/team/payments?from=2026-12-05&min=700', { scroll: false });
});
