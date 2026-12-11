/**
 * Checkout step 1 ("Review Your Cart") must show the SERVER's line prices.
 *
 * Same defect as the cart page (live check 2026-12-08): the line printed the price
 * stored when the item was added (₹11,150) above a total the server had re-priced from
 * the live catalogue (₹11,950), with no word that the price had changed. This is the
 * last screen before the shopper commits to paying, so the notice has to be here too.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import CheckoutPage from './page';
import apiClient from '@/lib/api';

jest.mock('@/hooks/queries/useDeliveryEstimates', () => ({ useDeliveryEstimates: () => ({ estimates: null, pending: false }) }));
jest.mock('@/hooks/queries/useDeliveryFeesPublic', () => require('@/test-utils/cartPageMocks').deliveryFeesPublicOffMock);
jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('react-hot-toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    user: { name: 'Test User', email: 'test@example.com' },
    isLoading: false,
  }),
}));

jest.mock('@/context/CartContext', () => ({
  useCart: () => ({
    cart: {
      items: [
        {
          product: { _id: 'p1', name: 'Bonnet hood bug visor', price: 11950, images: [] },
          quantity: 2, variantId: null,
          price: 11150,                                   // stored when it was added
          priceChange: { from: 11150, to: 11950 },         // the server's verdict
        },
        {
          product: { _id: 'p2', name: 'Pod lights', price: 500, images: [] },
          quantity: 1, variantId: 'v1', variantLabel: 'Amber covers', price: 20999, priceChange: null,
        },
      ],
      total: 43299,
      couponCode: null,
    },
    clearCart: jest.fn(),
  }),
}));

jest.mock('@/hooks/useRazorpay', () => ({
  useRazorpay: () => ({ processPayment: jest.fn(), isProcessing: false }),
}));

const QUOTE = {
  subtotal: 44899,
  subtotalBeforeTax: 38050,
  couponDiscount: 0,
  freeShippingApplied: false,
  karmaDiscount: 0,
  discount: 0,
  shippingCost: 0,
  deliveryFees: null,
  tax: 6849,
  totalAmount: 44899,
  appliedCoupon: null,
  appliedCampaign: null,
  discountLines: null,
  savings: { catalog: 0, coupon: 0, karma: 0, total: 0 },
  couponError: null,
  karmaPointsUsed: 0,
  karmaPointValue: 1,
  maxRedeemablePoints: 0,
  lines: [
    { product: 'p1', variantId: null, quantity: 2, unitPrice: 11950, lineTotal: 23900 },
    { product: 'p2', variantId: 'v1', quantity: 1, unitPrice: 20999, lineTotal: 20999 },
  ],
};

const lineOf = (name: string) => screen.getByText(name).closest('div.flex.items-center') as HTMLElement;

describe('checkout review step line prices', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (apiClient.get as jest.Mock).mockResolvedValue({ success: true });
    (apiClient.post as jest.Mock).mockImplementation((url: string, body: any) => {
      if (url.includes('/cart/validate-checkout')) return Promise.resolve({ success: true, isValid: true, validationErrors: [] });
      if (url.includes('/checkout/quote')) {
        // The browser sends WHAT is in the cart, never what it thinks it costs.
        for (const item of body.items) expect(Object.keys(item).sort()).toEqual(['product', 'quantity', 'variantId']);
        return Promise.resolve({ success: true, quote: QUOTE });
      }
      return Promise.resolve({ success: true });
    });
  });

  it("shows the server's line totals, which add up to the server total", async () => {
    render(<CheckoutPage />);
    await screen.findByText('Review Your Cart');

    // Wait for the quote itself (the total), so the lines below are the quote's.
    await waitFor(() => {
      expect(screen.getByText('Total').parentElement!).toHaveTextContent('₹44,899');
    }, { timeout: 3000 });
    expect(lineOf('Bonnet hood bug visor')).toHaveTextContent('₹23,900');   // 2 × ₹11,950
    // …not 2 × the stale ₹11,150.
    expect(lineOf('Bonnet hood bug visor')).not.toHaveTextContent('₹22,300');
    // The variant's own price, not the parent's ₹500.
    expect(lineOf('Pod lights')).toHaveTextContent('₹20,999');

    expect(QUOTE.lines.reduce((s, l) => s + l.lineTotal, 0)).toBe(QUOTE.totalAmount);
  });

  it('tells the shopper the price changed, before they go on to pay', async () => {
    render(<CheckoutPage />);
    await screen.findByText('Review Your Cart');

    const notices = screen.getAllByTestId('price-change-notice');
    expect(notices).toHaveLength(1);                       // only the line that changed
    expect(notices[0]).toHaveTextContent('Price changed from ₹11,150 to ₹11,950');
    expect(lineOf('Bonnet hood bug visor')).toContainElement(notices[0]);
  });
});
