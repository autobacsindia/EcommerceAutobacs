/** The customer's private on-order page: they see the 50/50 rule and must tick before paying. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OnOrderBooking, { type OnOrderOffer } from './OnOrderBooking';
import { CURRENT_PREORDER_TERMS_VERSION } from '@/lib/legal/legalVersions';
import { PREORDER_PLAIN_RULE } from '@/lib/legal/preOrderTerms';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const OFFER: OnOrderOffer = {
  item: 'AFN front bumper', model: null, price: 185000, token: 92500, balance: 92500, tokenPercent: 50,
  expectedBy: '2027-02-28T18:29:59.000Z', refundByExpected: false, acceptBy: '2027-01-06T10:00:00.000Z',
  customer: { name: 'Asha Menon', business: null }, address: { addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682024' },
  expired: false, preOrder: null,
};
const booked = (stage: 'unpaid' | 'can_cancel') => ({
  bookingId: 'PB-ABCD1234', termsVersion: CURRENT_PREORDER_TERMS_VERSION, price: 185000, token: 92500, balance: 92500,
  vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' },
  stage, freight: null, balanceDueAt: null, confirmedAt: stage === 'unpaid' ? null : '2026-12-30T08:00:00Z', cancelUntil: '2026-12-30T10:00:00Z',
  canCancel: stage === 'can_cancel', lateCancelUntil: null, refund: null, outerDate: null, payUrl: null, payAmount: null,
});
const show = (over: Partial<OnOrderOffer> = {}) => {
  get.mockResolvedValue({ booking: { ...OFFER, ...over } });
  render(<QueryClientProvider client={new QueryClient()}><OnOrderBooking bookingKey="k1" /></QueryClientProvider>);
};
const fill = () => {
  for (const [label, value] of [['Make', 'Toyota'], ['Model', 'Hilux'], ['Variant', 'High'], ['Year', '2025'], ['Changes made to the vehicle', 'None']]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
};
beforeEach(() => { get.mockReset(); post.mockReset().mockResolvedValue({ payUrl: null }); });

it('shows the 50% rule before paying, and sends nothing without the vehicle; there is no box to tick', async () => {
  show();
  const pay = await screen.findByRole('button', { name: /Pay the ₹92,500\.00 token/ });
  expect(screen.getByText(PREORDER_PLAIN_RULE)).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.getByText('Paying the 50% advance means you accept the Pre-Order Terms.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Read the Pre-Order Terms' })).toHaveAttribute('href', '/pre-order-terms');
  fireEvent.click(pay);
  expect(await screen.findByRole('alert')).toHaveTextContent(/make/);
  expect(post).not.toHaveBeenCalled();
  fill();
  fireEvent.click(pay);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pre-orders/on-order/k1', {
    vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' },
    termsVersion: CURRENT_PREORDER_TERMS_VERSION, shownPrice: 185000,
  }));
});

it('shows the server\'s refusal', async () => {
  show();
  await screen.findByRole('button', { name: /Pay the/ });
  fill();
  post.mockRejectedValue(new Error('The price on this page is out of date. Please reload it.'));
  fireEvent.click(screen.getByRole('button', { name: /Pay the/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/out of date/);
});

it('an ended offer cannot be paid', async () => {
  show({ expired: true });
  expect(await screen.findByRole('alert')).toHaveTextContent(/offer ended/);
  expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument();
});

it('after booking: unpaid offers payment without asking again; confirmed shows the booking and cancel', async () => {
  show({ preOrder: booked('unpaid') });
  fireEvent.click(await screen.findByRole('button', { name: /Pay the ₹92,500\.00 token/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pre-orders/on-order/k1', {}));
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

it('cancels through the private link', async () => {
  show({ preOrder: booked('can_cancel') });
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel pre-order' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pre-orders/on-order/k1/cancel', {}));
});

it('shows the expected date and the right refund date before paying', async () => {
  show();
  expect(await screen.findByText(/28 February 2027/)).toBeInTheDocument();
  expect(screen.getByText(/within 120 days of your booking being confirmed/)).toHaveTextContent(/full refund/);
});

it('a far date is itself the refund date', async () => {
  show({ refundByExpected: true });
  expect(await screen.findByText(/If we have not dispatched it by then/)).toBeInTheDocument();
});
