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

  it.each([
    ['delivery fees switched off', quoteWith(null)],
    ['the quote not loaded yet', null],
  ])('with %s the PIN box is still there and the button follows it', (_label, quote) => {
    (useCheckoutQuote as jest.Mock).mockReturnValue({ quote, quotedCouponCode: null, loading: false, error: null });
    render(<CartPage />);
    expect(proceed()).toBeDisabled();
    typePin('012345');
    expect(proceed()).toBeDisabled();
    typePin('682016');
    expect(proceed()).toHaveAttribute('href', '/checkout');
  });
});

/*
  PIN code first, offer popup after (owner, 2026-12-08): "first he need to enter the
  pincode, then only he see the santa christmas offer popup with saved money details".
  The mocked server prices the quote for the PIN it is asked with, as the real one does.
*/
describe('cart — the savings popup waits for a valid PIN code', () => {
  const COUPON = { appliedCoupon: { code: 'FESTIVE', type: 'percentage', value: 10 }, couponDiscount: 100 };
  const feesFor = (pin: string) => ({ ...FEES_NEED_PIN, needsPin: false, pin, remote: false, mode: 'courier', chargedKg: 1 });
  const serverQuote = (feesOn: boolean, savedForPin = 300) =>
    (useCheckoutQuote as jest.Mock).mockImplementation((_items, _coupon, _karma, opts) => {
      const pin = /^[1-9]\d{5}$/.test(opts?.deliveryPin ?? '') ? opts.deliveryPin : null;
      return {
        quote: {
          ...quoteWith(feesOn ? (pin ? feesFor(pin) : FEES_NEED_PIN) : null), ...COUPON,
          savings: { catalog: 0, coupon: 100, karma: 0, total: pin ? savedForPin : 100 },
        },
        quotedCouponCode: 'FESTIVE', loading: false, error: null,
      };
    });

  beforeEach(() => {
    const { result } = renderHook(() => useDeliveryPin());
    act(() => result.current[1](''));
    window.sessionStorage.clear();
    (useCart as jest.Mock).mockReturnValue({
      cart: { items: [{ product: { _id: 'p1', name: 'Wiper', price: 1000, images: [], slug: 'wiper', stock: 'in' }, quantity: 1 }], total: 1000, couponCode: 'FESTIVE' },
      isLoading: false, removeFromCart: jest.fn(), updateQuantity: jest.fn(), clearCart: jest.fn(),
      applyCoupon: jest.fn(), removeCoupon: jest.fn(),
    });
  });

  describe.each([['delivery fees on', true], ['delivery fees off', false]])('%s', (_name, feesOn) => {
    it('no PIN → no popup; the PIN box is what the customer sees', () => {
      serverQuote(feesOn);
      render(<CartPage />);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Delivery PIN code')).toBeInTheDocument();
      expect(screen.getByTestId('cart-pin-required')).toBeInTheDocument();
    });

    it.each([['5 digits', '68201'], ['letters', 'ABCDEF'], ['a leading 0', '012345']])('%s → still no popup', (_label, pin) => {
      serverQuote(feesOn);
      render(<CartPage />);
      typePin(pin);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('good PIN → the popup appears once, with the server figure for that PIN', async () => {
      serverQuote(feesOn);
      render(<CartPage />);
      typePin('682016');
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('₹300');
      expect(screen.getAllByRole('dialog')).toHaveLength(1);

      // Dismissed, then the same PIN typed again: the same coupon stays quiet.
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      typePin('68201');
      typePin('682016');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('a quote still priced for the previous PIN does not speak for the new one', () => {
    // The server has not answered for 682016 yet: the quote in hand is for 110001.
    (useCheckoutQuote as jest.Mock).mockReturnValue({
      quote: { ...quoteWith(feesFor('110001')), ...COUPON, savings: { catalog: 0, coupon: 100, karma: 0, total: 999 } },
      quotedCouponCode: 'FESTIVE', loading: true, error: null,
    });
    render(<CartPage />);
    typePin('682016');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
