/**
 * The delivery PIN code is mandatory (owner, 2026-12-08): on the cart, "Proceed to
 * Checkout" stays disabled, with the reason in words, until the PIN box holds a
 * valid Indian PIN (6 digits, first digit 1–9). The server refuses the order
 * without one anyway; this is the button the customer actually sees.
 */

import React from 'react';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import CartPage from './page';
import { useCart } from '@/context/CartContext';
import { useCheckoutQuote } from '@/hooks/useCheckoutQuote';
import { useDeliveryPin } from '@/hooks/useDeliveryFeeOffer';
import { PIN_REQUIRED_MESSAGE } from '@/components/checkout/DeliveryFeeBreakdown';

jest.mock('@/hooks/queries/useDeliveryFeesPublic', () => require('@/test-utils/cartPageMocks').deliveryFeesPublicOffMock);
jest.mock('@/context/CartContext', () => ({ useCart: jest.fn() }));
jest.mock('@/hooks/useCheckoutQuote', () => ({ useCheckoutQuote: jest.fn() }));
jest.mock('@/hooks/queries/useCampaign', () => ({ useCampaign: () => ({ data: undefined }) }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn().mockResolvedValue({}), post: jest.fn() } }));
jest.mock('@/context/CurrencyContext', () => ({ useCurrency: () => ({ formatPrice: (n: number) => `₹${Math.round(n)}` }) }));
jest.mock('react-hot-toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
jest.mock('@/components/layout/EnhancedImage', () => ({
  __esModule: true,
  default: ({ alt }: { alt: string }) => <img alt={alt} />,
}));

const FEES_NEED_PIN = {
  needsPin: true, pin: null, remote: null, mode: null, chargedKg: null, estimated: false, gstOnFees: 0,
  lines: [], total: 0,
  offer: { code: 'blackfriday', available: false, requested: false, applied: false, saving: 0, error: null },
};

const quoteWith = (deliveryFees: unknown) => ({
  subtotal: 1000, subtotalBeforeTax: 847.46, couponDiscount: 0, freeShippingApplied: false, karmaDiscount: 0,
  discount: 0, shippingCost: 0, tax: 152.54, totalAmount: 1000, appliedCoupon: null, appliedCampaign: null,
  discountLines: null, savings: { catalog: 0, coupon: 0, karma: 0, total: 0 }, couponError: null,
  karmaPointsUsed: 0, karmaPointValue: 1, maxRedeemablePoints: 0, deliveryFees,
});

const proceed = () => screen.getByText('Proceed to Checkout').closest('a, button') as HTMLElement;
const typePin = (value: string) => fireEvent.change(screen.getByLabelText('Delivery PIN code'), { target: { value } });

describe('cart — PIN code is required before checkout', () => {
  beforeEach(() => {
    // The cart PIN is remembered for the tab (module memory + sessionStorage): forget it.
    const { result } = renderHook(() => useDeliveryPin());
    act(() => result.current[1](''));
    window.sessionStorage.clear();
    (useCart as jest.Mock).mockReturnValue({
      cart: { items: [{ product: { _id: 'p1', name: 'Wiper', price: 1000, images: [], slug: 'wiper', stock: 'in' }, quantity: 1 }], total: 1000 },
      isLoading: false, removeFromCart: jest.fn(), updateQuantity: jest.fn(), clearCart: jest.fn(),
      applyCoupon: jest.fn(), removeCoupon: jest.fn(),
    });
    (useCheckoutQuote as jest.Mock).mockReturnValue({ quote: quoteWith(FEES_NEED_PIN), quotedCouponCode: null, loading: false, error: null });
  });

  it('with no PIN: the button is disabled and says why', () => {
    render(<CartPage />);
    expect(proceed().tagName).toBe('BUTTON');
    expect(proceed()).toBeDisabled();
    expect(screen.getByTestId('cart-pin-required')).toHaveTextContent(PIN_REQUIRED_MESSAGE);
    expect(screen.queryByRole('link', { name: /proceed to checkout/i })).not.toBeInTheDocument();
  });

  it.each([
    ['5 digits', '68201'],
    ['letters', 'ABCDEF'],
    ['a leading 0', '012345'],
  ])('with %s: still disabled', (_label, pin) => {
    render(<CartPage />);
    typePin(pin);
    expect(proceed()).toBeDisabled();
    expect(screen.getByTestId('cart-pin-required')).toBeInTheDocument();
  });

  it('with a good PIN: becomes a working link to checkout and the message goes', () => {
    render(<CartPage />);
    typePin('682016');
    expect(proceed().tagName).toBe('A');
    expect(proceed()).toHaveAttribute('href', '/checkout');
    expect(screen.queryByTestId('cart-pin-required')).not.toBeInTheDocument();
  });

  it('is not blocked when there is no PIN box to type into (delivery fees switched off)', () => {
    (useCheckoutQuote as jest.Mock).mockReturnValue({ quote: quoteWith(null), quotedCouponCode: null, loading: false, error: null });
    render(<CartPage />);
    expect(screen.queryByLabelText('Delivery PIN code')).not.toBeInTheDocument();
    expect(proceed()).toHaveAttribute('href', '/checkout');
  });
});
