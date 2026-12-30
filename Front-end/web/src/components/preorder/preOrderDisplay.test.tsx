import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import PreOrderButton from './PreOrderButton';
import PreOrderCard, { type CustomerPreOrder } from './PreOrderCard';

let mockOn = true;
jest.mock('@/lib/features/useFeature', () => ({ useFeature: () => mockOn }));

const product = { slug: 'apex', preOrder: { enabled: true } };
afterEach(() => { mockOn = true; });

it('the button needs both the switch and the product setting', () => {
  const { rerender, container } = render(<PreOrderButton product={product} variantId="v1" />);
  expect(screen.getByRole('link')).toHaveAttribute('href', '/pre-order/apex?variant=v1');
  rerender(<PreOrderButton product={{ slug: 'apex' }} />);
  expect(container).toBeEmptyDOMElement();
  mockOn = false;
  rerender(<PreOrderButton product={product} />);
  expect(container).toBeEmptyDOMElement();
});

const booking: CustomerPreOrder = {
  bookingId: 'PB-ABCD1234', termsVersion: '2026-12-30', price: 185000, token: 74000, balance: 111000,
  vehicle: { make: 'Toyota', model: 'Hilux', variant: 'High', year: 2025, modifications: 'None' },
  stage: 'unpaid', freight: null, balanceDueAt: null, confirmedAt: null, cancelUntil: null, canCancel: false, outerDate: null, payUrl: 'https://rzp.io/i/x', payAmount: 74000,
};

it('an unpaid booking says so and links to the token payment', () => {
  render(<PreOrderCard preOrder={booking} />);
  expect(screen.getByText(/not confirmed yet/)).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://rzp.io/i/x');
});

it('a confirmed one shows the Booking ID and no pay button', () => {
  render(<PreOrderCard preOrder={{ ...booking, stage: 'waiting_stock', confirmedAt: '2026-12-30T08:00:00Z', payUrl: null, payAmount: null }} />);
  expect(screen.getByText('Your pre-order is confirmed')).toBeInTheDocument();
  expect(screen.getByText('PB-ABCD1234')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

it('asks for the balance with the freight in it, and stops asking once it is paid', () => {
  const ready: CustomerPreOrder = { ...booking, stage: 'balance_due', confirmedAt: '2026-12-30T08:00:00Z', freight: 4500, balance: 115500, balanceDueAt: '2027-03-01T08:00:00Z', payAmount: 115500 };
  const { rerender } = render(<PreOrderCard preOrder={ready} />);
  expect(screen.getByText('Your product is ready to dispatch')).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveTextContent('1,15,500');
  expect(screen.queryByText(/plus freight/)).not.toBeInTheDocument();
  rerender(<PreOrderCard preOrder={{ ...ready, stage: 'paid', balance: 0, payUrl: null, payAmount: null }} />);
  expect(screen.getByText('Your pre-order is paid in full')).toBeInTheDocument();
  expect(screen.queryByText('Balance before dispatch')).not.toBeInTheDocument();
});
