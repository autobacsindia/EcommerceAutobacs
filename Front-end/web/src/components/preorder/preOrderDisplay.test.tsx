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
  confirmedAt: null, cancelUntil: null, canCancel: false, outerDate: null, payUrl: 'https://rzp.io/i/x', payAmount: 74000,
};

it('an unpaid booking says so and links to the token payment', () => {
  render(<PreOrderCard preOrder={booking} />);
  expect(screen.getByText(/not confirmed yet/)).toBeInTheDocument();
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://rzp.io/i/x');
});

it('a confirmed one shows the Booking ID and no pay button', () => {
  render(<PreOrderCard preOrder={{ ...booking, confirmedAt: '2026-12-30T08:00:00Z', payUrl: null, payAmount: null }} />);
  expect(screen.getByText('Your pre-order is confirmed')).toBeInTheDocument();
  expect(screen.getByText('PB-ABCD1234')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
