/**
 * The minimum-purchase message under the cart's coupon box: the server's sentence, shown
 * once, gone when the cart qualifies again.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import CartPage from './page';
import { useCart } from '@/context/CartContext';
import { useCheckoutQuote } from '@/hooks/useCheckoutQuote';

jest.mock('@/hooks/queries/useDeliveryFeesPublic', () => require('@/test-utils/cartPageMocks').deliveryFeesPublicOffMock);
jest.mock('@/context/CartContext', () => ({ useCart: jest.fn() }));
jest.mock('@/hooks/useCheckoutQuote', () => ({ useCheckoutQuote: jest.fn() }));
jest.mock('@/hooks/queries/useCampaign', () => ({ useCampaign: () => ({ data: undefined }) }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn().mockResolvedValue({}), post: jest.fn() } }));
jest.mock('@/context/CurrencyContext', () => ({
  useCurrency: () => ({
    formatPrice: (n: number, o?: { exact?: boolean }) =>
      o?.exact && Math.round(n * 100) % 100 !== 0 ? `₹${n.toFixed(2)}` : `₹${Math.round(n)}`,
  }),
}));
jest.mock('react-hot-toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
jest.mock('@/components/layout/EnhancedImage', () => ({
  __esModule: true,
  default: ({ alt }: { alt: string }) => <img alt={alt} />,
}));

const quoteOf = (lines: any[], over: Record<string, unknown> = {}) => {
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  return {
    subtotal,
    subtotalBeforeTax: subtotal,
    couponDiscount: 0,
    freeShippingApplied: false,
    karmaDiscount: 0,
    discount: 0,
    shippingCost: 0,
    tax: 0,
    totalAmount: subtotal,
    appliedCoupon: null,
    appliedCampaign: null,
    discountLines: null,
    savings: { catalog: 0, coupon: 0, karma: 0, total: 0 },
    couponError: null,
    couponErrorCode: null,
    suggestedCoupon: null,
    karmaPointsUsed: 0,
    karmaPointValue: 1,
    maxRedeemablePoints: 0,
    lines,
    ...over,
  };
};

const MINIMUM = 'You need to add items worth at least ₹25,000 to your cart to apply a coupon.';
const item = (quantity: number) => ({
  _id: 'l1', quantity, price: 12500,
  product: { _id: 'p1', name: 'Roof rack', slug: 'roof-rack', price: 12500, images: [], stock: 'in' },
});
const applyCoupon = jest.fn();
const show = (quantity: number, couponCode: string | null, over: Record<string, unknown> = {}, quotedCouponCode = couponCode) => {
  (useCart as jest.Mock).mockReturnValue({
    cart: { items: [item(quantity)], total: 0, couponCode }, isLoading: false,
    removeFromCart: jest.fn(), updateQuantity: jest.fn(), clearCart: jest.fn(), refreshCart: jest.fn(),
    applyCoupon, removeCoupon: jest.fn(),
  });
  const line = { product: 'p1', variantId: null, quantity, unitPrice: 12500, lineTotal: 12500 * quantity };
  (useCheckoutQuote as jest.Mock).mockReturnValue({
    quote: quoteOf([line], over), quotedCouponCode, loading: false, error: null,
  });
  return <CartPage />;
};

it('a refused Apply shows the message, and changing the items clears it', async () => {
  applyCoupon.mockRejectedValue(new Error(MINIMUM));
  const { rerender } = render(show(1, null));
  fireEvent.change(screen.getByPlaceholderText('Enter code'), { target: { value: 'newyear' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(await screen.findByText(MINIMUM)).toHaveClass('text-red-600');
  rerender(show(2, null));
  expect(screen.queryByText(MINIMUM)).not.toBeInTheDocument();
});

it('dropping below the minimum after applying: one message, not "applied"; adding back restores it', () => {
  const { rerender } = render(show(2, 'NEWYEAR', { couponDiscount: 1250 }));
  expect(screen.getByText('NEWYEAR applied')).toBeInTheDocument();
  rerender(show(1, 'NEWYEAR', { couponError: MINIMUM }));
  expect(screen.getAllByText(MINIMUM)).toHaveLength(1);
  expect(screen.getByText('NEWYEAR not applied')).toBeInTheDocument();
  rerender(show(2, 'NEWYEAR', { couponDiscount: 1250 }));
  expect(screen.queryByText(MINIMUM)).not.toBeInTheDocument();
  expect(screen.getByText('NEWYEAR applied')).toBeInTheDocument();
});

it("does not blame a new code for the previous code's refusal", () => {
  render(show(1, 'NEWCODE', { couponError: MINIMUM }, 'OLDCODE'));
  expect(screen.queryByText(MINIMUM)).not.toBeInTheDocument();
});
