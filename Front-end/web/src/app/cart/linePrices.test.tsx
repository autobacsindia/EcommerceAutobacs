/**
 * Cart lines must show the SERVER's current price, and add up to the server's total.
 *
 * Found on the live site (2026-12-08): a line added at ₹11,150 kept showing ₹11,150
 * after the product was re-priced to ₹11,950, while the total — correctly re-priced by
 * the server — used ₹11,950. The lines no longer added up to the total and nothing
 * told the shopper why.
 *
 * The page now prints `quote.lines` (what the total is the sum of) and the server's
 * `priceChange` notice. It still computes no money of its own.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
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

const mockCart = (items: any[], over: Record<string, unknown> = {}) =>
  (useCart as jest.Mock).mockReturnValue({
    cart: { items, total: 0, ...over },
    isLoading: false,
    removeFromCart: jest.fn(), updateQuantity: jest.fn(), clearCart: jest.fn(),
    applyCoupon: jest.fn(), removeCoupon: jest.fn(),
  });
const mockQuote = (quote: any) =>
  (useCheckoutQuote as jest.Mock).mockReturnValue({ quote, quotedCouponCode: quote?.appliedCoupon?.code ?? null, loading: false, error: null });

const visor = (over: Record<string, unknown> = {}) => ({
  product: { _id: 'p1', name: 'Bonnet hood bug visor', price: 11950, images: [], slug: 'visor', stock: 'in' },
  quantity: 1,
  price: 11150,                 // what it cost when it was added
  ...over,
});
/** The row for one product: its link's nearest line container. */
const lineOf = (name: string) => screen.getByText(name).closest('div.p-4') as HTMLElement;
const totalRow = () => screen.getByText('Total').parentElement!;

describe('cart line prices', () => {
  it('price went UP: the line shows the new price, adds up to the total, and says it changed', () => {
    mockCart([visor({ priceChange: { from: 11150, to: 11950 } })]);
    mockQuote(quoteOf([{ product: 'p1', variantId: null, quantity: 1, unitPrice: 11950, lineTotal: 11950 }]));
    render(<CartPage />);

    const line = lineOf('Bonnet hood bug visor');
    expect(within(line).getByText('₹11950 each')).toBeInTheDocument();
    // The stale stored price is only ever mentioned inside the notice.
    expect(within(line).queryByText('₹11150 each')).not.toBeInTheDocument();
    expect(within(line).getByTestId('price-change-notice'))
      .toHaveTextContent('Price changed from ₹11150 to ₹11950');
    expect(totalRow()).toHaveTextContent('₹11950');
  });

  it('price went DOWN: same, in the other direction', () => {
    mockCart([visor({ quantity: 2, priceChange: { from: 11150, to: 9999 } })]);
    mockQuote(quoteOf([{ product: 'p1', variantId: null, quantity: 2, unitPrice: 9999, lineTotal: 19998 }]));
    render(<CartPage />);

    const line = lineOf('Bonnet hood bug visor');
    expect(within(line).getByText('₹9999 each')).toBeInTheDocument();
    expect(within(line).getByText('₹19998')).toBeInTheDocument();
    expect(within(line).getByTestId('price-change-notice')).toHaveTextContent('from ₹11150 to ₹9999');
    expect(totalRow()).toHaveTextContent('₹19998');
  });

  it('several lines: every line total is the server figure and they sum to the total', () => {
    mockCart([
      visor({ priceChange: { from: 11150, to: 11950 } }),
      { product: { _id: 'p2', name: 'Pod lights', price: 500, images: [], slug: 'pods', stock: 'in' },
        variantId: 'v1', variantLabel: 'Amber covers', quantity: 2, price: 20999 },
    ]);
    const quote = quoteOf([
      { product: 'p1', variantId: null, quantity: 1, unitPrice: 11950, lineTotal: 11950 },
      { product: 'p2', variantId: 'v1', quantity: 2, unitPrice: 20999, lineTotal: 41998 },
    ]);
    mockQuote(quote);
    render(<CartPage />);

    expect(within(lineOf('Bonnet hood bug visor')).getByText('₹11950')).toBeInTheDocument();
    // The variant's price — never the parent product's ₹500 range minimum.
    const pods = lineOf('Pod lights');
    expect(within(pods).getByText('₹20999 each')).toBeInTheDocument();
    expect(within(pods).getByText('₹41998')).toBeInTheDocument();
    expect(within(pods).queryByTestId('price-change-notice')).not.toBeInTheDocument();
    expect(quote.totalAmount).toBe(11950 + 41998);
    expect(totalRow()).toHaveTextContent('₹53948');
  });

  it('a coupon is its own row: the line keeps the server price, total = lines − discount', () => {
    mockCart([visor({ priceChange: { from: 11150, to: 11950 } })], { couponCode: 'TEN' });
    mockQuote(quoteOf(
      [{ product: 'p1', variantId: null, quantity: 1, unitPrice: 11950, lineTotal: 11950 }],
      { couponDiscount: 1195, discount: 1195, totalAmount: 10755, appliedCoupon: { code: 'TEN', type: 'percentage', value: 10 } },
    ));
    render(<CartPage />);

    expect(within(lineOf('Bonnet hood bug visor')).getByText('₹11950')).toBeInTheDocument();
    expect(screen.getByText('−₹1195')).toBeInTheDocument();
    expect(totalRow()).toHaveTextContent('₹10755');
  });

  it('no price change → no notice', () => {
    mockCart([visor({ price: 11950, priceChange: null })]);
    mockQuote(quoteOf([{ product: 'p1', variantId: null, quantity: 1, unitPrice: 11950, lineTotal: 11950 }]));
    render(<CartPage />);

    expect(screen.queryByTestId('price-change-notice')).not.toBeInTheDocument();
  });

  it('before the quote lands, a flagged line already shows the current price, not the stale one', () => {
    mockCart([visor({ priceChange: { from: 11150, to: 11950 } })]);
    mockQuote(null);
    render(<CartPage />);

    const line = lineOf('Bonnet hood bug visor');
    expect(within(line).getByText('₹11950 each')).toBeInTheDocument();
    expect(within(line).getByTestId('price-change-notice')).toBeInTheDocument();
  });

  it('an empty cart shows the empty state and no notice', () => {
    mockCart([]);
    mockQuote(null);
    render(<CartPage />);

    expect(screen.queryByText('Order Summary')).not.toBeInTheDocument();
    expect(screen.queryByTestId('price-change-notice')).not.toBeInTheDocument();
  });
});
