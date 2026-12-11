/**
 * The checkout delivery estimate (pilot order #C969B00F review, 2026-12-11): the order
 * page's words, from the server's windows, the slowest item setting the pace — and
 * NOTHING (never a guessed date) without a valid PIN, while loading, or when any item
 * has no estimate.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import CheckoutDeliveryEstimate, { slowestWindow } from './CheckoutDeliveryEstimate';

const mockUse = jest.fn();
jest.mock('@/hooks/queries/useDeliveryEstimates', () => ({
  useDeliveryEstimates: (ids: string[]) => mockUse(ids),
}));

const general = { minDays: 7, maxDays: 10, heavy: false };
const heavy = { minDays: 10, maxDays: 15, heavy: true };

beforeEach(() => {
  mockUse.mockReset();
  // Fri 11 Dec 2026, 10:00 IST.
  jest.useFakeTimers({ now: new Date('2026-12-11T04:30:00Z') });
});
afterEach(() => jest.useRealTimers());

describe('slowestWindow', () => {
  it('picks the slowest window', () => {
    expect(slowestWindow(['a', 'b'], { a: general, b: heavy })).toBe(heavy);
  });
  it('any item without an estimate → null (it could be heavy)', () => {
    expect(slowestWindow(['a', 'b'], { a: general })).toBeNull();
  });
  it('no estimates / no items → null', () => {
    expect(slowestWindow(['a'], null)).toBeNull();
    expect(slowestWindow([], { a: general })).toBeNull();
  });
});

describe('<CheckoutDeliveryEstimate>', () => {
  it('with a valid PIN shows "Expected delivery: <dates>" like the order page', () => {
    mockUse.mockReturnValue({ estimates: { a: general }, pending: false });
    render(<CheckoutDeliveryEstimate productIds={['a']} pin="682001" />);
    expect(screen.getByTestId('checkout-delivery-estimate')).toHaveTextContent(
      'Expected delivery: Fri 18 Dec – Mon 21 Dec',
    );
    expect(screen.getByText('Usually 7–10 days')).toBeInTheDocument();
  });

  it('one heavy item sets the dates for the order', () => {
    mockUse.mockReturnValue({ estimates: { a: general, b: heavy }, pending: false });
    render(<CheckoutDeliveryEstimate productIds={['a', 'b']} pin="682001" />);
    expect(screen.getByTestId('checkout-delivery-estimate')).toHaveTextContent('Mon 21 Dec – Sat 26 Dec');
    expect(screen.getByText('Heavy item · usually 10–15 days')).toBeInTheDocument();
  });

  it.each([[''], ['6820'], ['012345'], [null], [undefined]])('PIN %p → nothing shown and nothing asked', (pin) => {
    mockUse.mockReturnValue({ estimates: null, pending: false });
    const { container } = render(<CheckoutDeliveryEstimate productIds={['a']} pin={pin} />);
    expect(container).toBeEmptyDOMElement();
    expect(mockUse).toHaveBeenCalledWith([]);
  });

  it('while loading or after a failed request → nothing', () => {
    mockUse.mockReturnValue({ estimates: null, pending: true });
    const { container } = render(<CheckoutDeliveryEstimate productIds={['a']} pin="682001" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('an item with no estimate → nothing, never a guessed date', () => {
    mockUse.mockReturnValue({ estimates: { a: general }, pending: false });
    const { container } = render(<CheckoutDeliveryEstimate productIds={['a', 'b']} pin="682001" />);
    expect(container).toBeEmptyDOMElement();
  });
});
