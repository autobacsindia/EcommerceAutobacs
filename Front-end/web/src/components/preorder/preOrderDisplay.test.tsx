import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import PreOrderButton from './PreOrderButton';
import { WEBSITE_BOOKING } from '@/lib/preorder/preOrderSwitch';
import PreOrderCard, { type CustomerPreOrder } from './PreOrderCard';

let mockOn = true;
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { post: (...a: unknown[]) => post(...a) } }));
jest.mock('@/lib/features/useFeature', () => ({ useFeature: () => mockOn }));

const product = { slug: 'apex', preOrder: { enabled: true } };
beforeEach(() => { WEBSITE_BOOKING.open = true; });
afterEach(() => { mockOn = true; WEBSITE_BOOKING.open = false; });

it('the button needs both the switch and the product setting', () => {
  const { rerender, container } = render(<PreOrderButton product={product} variantId="v1" />);
  expect(screen.getByRole('link')).toHaveAttribute('href', '/pre-order/apex?variant=v1');
  rerender(<PreOrderButton product={{ slug: 'apex' }} />);
  expect(container).toBeEmptyDOMElement();
  mockOn = false;
  rerender(<PreOrderButton product={product} />);
  expect(container).toBeEmptyDOMElement();
});

it('stays hidden while product-page booking is closed, whatever the switch says', () => {
  WEBSITE_BOOKING.open = false;
  const { container } = render(<PreOrderButton product={product} />);
  expect(container).toBeEmptyDOMElement();
});

const booking: CustomerPreOrder = {
  bookingId: 'PB-ABCD1234', termsVersion: '2026-12-30', price: 185000, token: 92500, balance: 92500,
  vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' },
  stage: 'unpaid', freight: null, balanceDueAt: null, confirmedAt: null, cancelUntil: null, canCancel: false, lateCancelUntil: null, refund: null, outerDate: null, payUrl: 'https://rzp.io/i/x', payAmount: 92500,
};

it('an unpaid booking says so and links to the token payment', () => {
  render(<PreOrderCard orderId="o1" preOrder={booking} />);
  expect(screen.getByText(/not confirmed yet/)).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://rzp.io/i/x');
});

it('a confirmed one shows the Booking ID and no pay button', () => {
  render(<PreOrderCard orderId="o1" preOrder={{ ...booking, stage: 'waiting_stock', confirmedAt: '2026-12-30T08:00:00Z', payUrl: null, payAmount: null }} />);
  expect(screen.getByText('Your pre-order is confirmed')).toBeInTheDocument();
  expect(screen.getByText('PB-ABCD1234')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

it('asks for the balance with the freight in it, and stops asking once it is paid', () => {
  const ready: CustomerPreOrder = { ...booking, stage: 'balance_due', confirmedAt: '2026-12-30T08:00:00Z', freight: 4500, balance: 97000, balanceDueAt: '2027-03-01T08:00:00Z', payAmount: 97000 };
  const { rerender } = render(<PreOrderCard orderId="o1" preOrder={ready} />);
  expect(screen.getByText('Your product is ready to dispatch')).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveTextContent('97,000');
  expect(screen.queryByText(/[\d] plus freight/)).not.toBeInTheDocument();
  rerender(<PreOrderCard orderId="o1" preOrder={{ ...ready, stage: 'paid', balance: 0, payUrl: null, payAmount: null }} />);
  expect(screen.getByText('Your pre-order is paid in full')).toBeInTheDocument();
  expect(screen.queryByText('Balance before dispatch')).not.toBeInTheDocument();
});

it('cancelling asks first, sends once, and shows a refusal', async () => {
  const onChanged = jest.fn();
  post.mockRejectedValueOnce(new Error('The time to cancel this pre-order has passed.')).mockResolvedValue({});
  render(<PreOrderCard orderId="o1" onChanged={onChanged} preOrder={{ ...booking, stage: 'can_cancel', canCancel: true, confirmedAt: '2026-12-30T08:00:00Z', cancelUntil: '2026-12-30T10:00:00Z', payUrl: null, payAmount: null }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel pre-order' }));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith(expect.stringContaining('o1/cancel'), {});
});

it('a cancelled booking says what is refunded, and offers no buttons', () => {
  render(<PreOrderCard orderId="o1" preOrder={{ ...booking, stage: 'closed', payUrl: null, payAmount: null, refund: { amount: 92500, done: false } }} />);
  expect(screen.getByText(/We are refunding ₹92,500/)).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
