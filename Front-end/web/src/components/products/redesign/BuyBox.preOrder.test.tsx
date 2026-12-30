import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import BuyBox, { type BuyBoxProduct } from './BuyBox';
import { FestivalOfferProvider } from '@/components/festival/FestivalOfferContext';

import { WEBSITE_BOOKING } from '@/lib/preorder/preOrderSwitch';
let mockSwitch = true;
jest.mock('@/lib/features/useFeature', () => ({ useFeature: () => mockSwitch }));
jest.mock('@/hooks/queries/useDeliveryEstimates', () => ({
  useDeliveryEstimates: () => ({ estimates: { p1: { minDays: 10, maxDays: 15, heavy: true } }, pending: false }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/context/CartContext', () => ({ useCart: () => ({ addToCart: jest.fn() }) }));
jest.mock('@/context/WishlistContext', () => ({
  useWishlist: () => ({ isInWishlist: () => false, addToWishlist: jest.fn(), removeFromWishlist: jest.fn() }),
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
jest.mock('@/context/CurrencyContext', () => ({ useCurrency: () => ({ formatPrice: (n: number) => `₹${n}` }) }));
jest.mock('@/hooks/queries/useDeliveryFeesPublic', () => ({
  useDeliveryFeesPublic: () => ({ chargeAtCheckout: false, offerLive: true, offerCode: 'christmas', isLoading: false }),
}));
jest.mock('@/hooks/useAddedToCartToast', () => ({ useAddedToCartToast: () => jest.fn() }));
jest.mock('@/hooks/queries/useCampaignProductRates', () => ({ useCampaignProductRates: () => ({ data: undefined }) }));
jest.mock('@/components/campaign/CampaignRateBadge', () => () => null);
jest.mock('@/components/products/redesign/EmiOptions', () => () => null);
jest.mock('@/components/products/redesign/JoinWaitlistButton', () => () => null);

const show = (over = {}) => render(
  <FestivalOfferProvider offer={null} initialLive={false}>
    <BuyBox
      product={{ _id: 'p1', name: 'APEX kit', slug: 'apex', price: 185000, stock: 'backorder', averageRating: 0, totalReviews: 0, productType: 'simple', preOrder: { enabled: true }, ...over } as unknown as BuyBoxProduct}
      selectedVariantId={null}
      onSelectVariant={jest.fn()}
    />
  </FestivalOfferProvider>,
);

describe('BuyBox: a product open for pre-order', () => {
  beforeEach(() => { mockSwitch = true; WEBSITE_BOOKING.open = true; });
  afterAll(() => { WEBSITE_BOOKING.open = false; });

  it('offers the pre-order and promises neither a 15-day delivery nor free delivery', () => {
    show();
    expect(screen.getByRole('link', { name: /Pre-order with a 50% token/ })).toHaveAttribute('href', '/pre-order/apex');
    expect(screen.queryByTestId('delivery-estimate')).not.toBeInTheDocument();
    expect(screen.queryByText(/no delivery fee|₹0 delivery/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/freight billed with the balance/i).length).toBeGreaterThan(0);
  });

  it.each([
    ['the switch is off', () => { mockSwitch = false; }, {}],
    ['staff did not mark it', () => {}, { preOrder: { enabled: false } }],
    ['it is in stock', () => {}, { stock: 'in' }],
  ])('is an ordinary product page when %s', (_why, arrange, over) => {
    arrange();
    show(over);
    expect(screen.queryByRole('link', { name: /Pre-order/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('delivery-estimate')).toBeInTheDocument();
    expect(screen.queryByText(/freight billed/i)).not.toBeInTheDocument();
  });
});
