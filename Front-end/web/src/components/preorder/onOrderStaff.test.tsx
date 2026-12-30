/** On-order in the staff panel: the seller's button and the two teams' approvals. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OnOrderApprovals from './OnOrderApprovals';
import OnOrderPanel, { onOrderMessage } from '@/components/staff/sales/OnOrderPanel';
import type { OnOrder, Quotation } from '@/components/staff/sales/types';
import type { OnOrderRequest } from './staffApi';

const get = jest.fn();
const post = jest.fn();
let on = true;
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('@/lib/features/useFeature', () => ({ useFeature: () => on }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const onOrder = (over: Partial<OnOrder> = {}): OnOrder => ({
  status: 'procurement', expectedBy: '2027-02-28T18:29:59.000Z', note: '', sentAt: '2026-12-30T08:00:00Z', sentByName: 'Seller', procurement: null, accounts: null, link: null, ...over,
});
const quote = (over: Partial<Quotation> = {}) => ({
  id: 'q1', number: 'Q-1', status: 'open', version: 1, customer: { name: 'Asha Menon', phone: '9876501234', email: '' }, totalAmount: 185000,
  items: [{ custom: true, name: 'AFN bumper', quantity: 1, price: 185000 }], validUntil: '2027-01-06T10:00:00.000Z', onOrder: null, ...over,
} as unknown as Quotation);
beforeEach(() => { on = true; get.mockReset(); post.mockReset().mockResolvedValue({}); });

it('the seller sends the expected date and a note for approval', async () => {
  wrap(<OnOrderPanel quote={quote()} />);
  fireEvent.click(screen.getByRole('button', { name: 'On-order booking' }));
  expect(screen.getByRole('button', { name: 'Send for approval' })).toBeDisabled();
  const date = screen.getByLabelText(/When do we expect/);
  const value = date.getAttribute('max')!;
  fireEvent.change(date, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales/quotations/q1/on-order', { expectedBy: value, note: '' }));
});

it('is hidden while the switch is off, and refuses two items', () => {
  on = false;
  const { unmount } = wrap(<OnOrderPanel quote={quote()} />);
  expect(screen.queryByTestId('on-order')).not.toBeInTheDocument();
  unmount();
  on = true;
  const item = quote().items[0];
  wrap(<OnOrderPanel quote={quote({ items: [item, item] })} />);
  expect(screen.queryByRole('button', { name: 'On-order booking' })).not.toBeInTheDocument();
});

it('gives the customer link only when both have approved', () => {
  const done = { decision: 'approved' as const, byName: 'R', at: '2026-12-30T09:00:00Z', note: '' };
  const { unmount } = wrap(<OnOrderPanel quote={quote({ onOrder: onOrder({ status: 'accounts', procurement: done }) })} />);
  expect(screen.queryByRole('button', { name: /Copy customer link/ })).not.toBeInTheDocument();
  unmount();
  const q = quote({ onOrder: onOrder({ status: 'approved', procurement: done, accounts: done, link: 'https://shop.test/on-order/k' }) });
  wrap(<OnOrderPanel quote={q} />);
  expect(screen.getByRole('button', { name: /Copy customer link/ })).toBeInTheDocument();
  expect(onOrderMessage(q)).toContain('you lose the 50% you already paid');
});

const REQUEST: OnOrderRequest = {
  id: 'q1', number: 'Q-1', version: 3, item: 'AFN bumper', model: null, custom: true, customer: 'Asha', seller: 'S', price: 185000, token: 92500, balance: 92500,
  listPrice: null, quoteNotes: '', onOrder: onOrder(), canDecide: true, cannotDecideWhy: null,
};
it('an approver decides exactly the version and step on screen; a rejection needs a reason', async () => {
  get.mockResolvedValue({ bookings: [REQUEST], nextCursor: null });
  wrap(<OnOrderApprovals />);
  expect(await screen.findByRole('button', { name: 'Reject' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Note/), { target: { value: 'Too late' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/pre-orders/approvals/q1', { decision: 'reject', note: 'Too late', step: 'procurement', version: 3 }));
});

it('says why when this person may not decide', async () => {
  get.mockResolvedValue({ bookings: [{ ...REQUEST, canDecide: false, cannotDecideWhy: 'You sent this booking, so someone else must approve it.' }], nextCursor: null });
  wrap(<OnOrderApprovals />);
  expect(await screen.findByText(/someone else must approve/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
});
