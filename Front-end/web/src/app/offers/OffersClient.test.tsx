import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OffersPage from './OffersClient';
import apiClient from '@/lib/api';
import { useSearchParams } from 'next/navigation';
import { normalizeProductsResponse } from '@/lib/productQuery';

// Mock apiClient
jest.mock('@/lib/api', () => ({
  get: jest.fn(),
}));

// Mock next/navigation
jest.mock('next/navigation', () => ({
  useRouter: jest.fn(() => ({
    push: jest.fn(),
  })),
  useSearchParams: jest.fn(() => new URLSearchParams()),
}));

// Mock CartContext
jest.mock('@/context/CartContext', () => ({
  useCart: jest.fn(() => ({
    addToCart: jest.fn(),
  })),
}));

// Mock AuthContext
jest.mock('@/context/AuthContext', () => ({
  useAuth: jest.fn(() => ({
    isAuthenticated: false,
  })),
}));

// Mock WishlistContext if needed (likely used by ProductCard inside ProductGrid)
jest.mock('@/context/WishlistContext', () => ({
  useWishlist: jest.fn(() => ({
    isInWishlist: jest.fn(() => false),
    addToWishlist: jest.fn(),
    removeFromWishlist: jest.fn(),
  })),
}));

// Mock CurrencyContext
jest.mock('@/context/CurrencyContext', () => ({
  useCurrency: jest.fn(() => ({
    formatPrice: (price: number) => `AED ${price}`,
    currency: { code: 'AED', symbol: 'AED', rate: 1 }
  })),
  CurrencyProvider: ({ children }: { children: React.ReactNode }) => children
}));

// ProductGrid batches a campaign-rate lookup per page via react-query; this suite
// exercises the offers fetch and its pagination, not campaign eligibility.
// Spread the real modules so only the network-backed hooks are stubbed — a bare
// object mock silently drops every other export (`lineSavings`, `useCampaign`) and
// the failure surfaces as "not a function" deep inside an unrelated component.
jest.mock('@/hooks/queries/useCampaignProductRates', () => ({
  ...jest.requireActual('@/hooks/queries/useCampaignProductRates'),
  useCampaignProductRates: jest.fn(() => ({ data: null })),
}));
jest.mock('@/hooks/queries/useCampaign', () => ({
  ...jest.requireActual('@/hooks/queries/useCampaign'),
  useCampaignBadgeVisible: jest.fn(() => true),
  useCampaign: jest.fn(() => ({ data: null })),
}));

function renderWithClient(ui: React.ReactElement, { staleTime = 0 }: { staleTime?: number } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function offerResponse(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    count: 2,
    total: 2,
    pages: 1,
    currentPage: 1,
    hasNext: false,
    hasPrev: false,
    products: [
      {
        _id: '1',
        name: 'Offer Product 1',
        price: 100,
        originalPrice: 150,
        images: [{ url: '/test.jpg', alt: 'test' }],
        category: { name: 'Test Cat', slug: 'test-cat' }
      },
      {
        _id: '2',
        name: 'Offer Product 2',
        price: 200,
        images: [{ url: '/test2.jpg', alt: 'test2' }],
        category: { name: 'Test Cat', slug: 'test-cat' }
      }
    ],
    ...overrides,
  };
}

describe('OffersPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
  });

  it('renders offers page correctly with products', async () => {
    (apiClient.get as jest.Mock).mockResolvedValueOnce(offerResponse());

    renderWithClient(<OffersPage />);

    // Check header
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("Today's Deals");

    // Wait for products to load
    await waitFor(() => {
      expect(screen.getByText('Offer Product 1')).toBeInTheDocument();
      expect(screen.getByText('Offer Product 2')).toBeInTheDocument();
    });

    // Sale badge for product 1 is the rupee saving, M.R.P. − price = 150 − 100,
    // in the page's own currency formatter (mocked as AED here).
    expect(screen.getByText('Save AED 50')).toBeInTheDocument();

    // Fetched page 1 at the standard page size.
    expect(apiClient.get).toHaveBeenCalledWith('/products/offers?page=1&limit=24');
  });

  it('renders empty state when no offers found', async () => {
    (apiClient.get as jest.Mock).mockResolvedValueOnce(offerResponse({ products: [], total: 0, count: 0 }));

    renderWithClient(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText('No deals running right now')).toBeInTheDocument();
    });
  });

  it('handles error state', async () => {
    (apiClient.get as jest.Mock).mockRejectedValueOnce(new Error('Failed to fetch'));

    renderWithClient(<OffersPage />);

    await waitFor(() => {
      expect(screen.getByText("We couldn't load today's deals")).toBeInTheDocument();
    });
  });

  it('requests the page from the URL and shows pagination controls when there is more than one page', async () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('page=2'));
    (apiClient.get as jest.Mock).mockResolvedValueOnce(
      offerResponse({ total: 50, pages: 3, currentPage: 2, hasNext: true, hasPrev: true }),
    );

    renderWithClient(<OffersPage />);

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith('/products/offers?page=2&limit=24');
    });

    expect(await screen.findByText(/Page 2 of 3/)).toBeInTheDocument();
  });

  it('does not show pagination controls for a single page of results', async () => {
    (apiClient.get as jest.Mock).mockResolvedValueOnce(offerResponse());

    renderWithClient(<OffersPage />);

    await waitFor(() => expect(screen.getByText('Offer Product 1')).toBeInTheDocument());
    expect(screen.queryByText(/Page \d+ of \d+/)).not.toBeInTheDocument();
  });

  describe('first page from the server (app/offers/page.tsx)', () => {
    it('shows the server page at once, without a browser fetch or skeleton', () => {
      const initialData = normalizeProductsResponse(offerResponse());
      // staleTime as in providers/QueryProvider.tsx (60 s): fresh server data is not re-asked.
      renderWithClient(<OffersPage initialData={initialData} initialPage={1} />, { staleTime: 60_000 });

      // Synchronously present — no waitFor: this is what the HTML now carries.
      expect(screen.getByText('Offer Product 1')).toBeInTheDocument();
      expect(screen.getByText('2 deals')).toBeInTheDocument();
      expect(apiClient.get).not.toHaveBeenCalledWith(expect.stringContaining('/products/offers'));
    });

    it('does not hand the server page to a different page number', async () => {
      (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('page=2'));
      (apiClient.get as jest.Mock).mockResolvedValueOnce(
        offerResponse({ products: [{ _id: '9', name: 'Page Two Deal', price: 5, images: [] }], currentPage: 2, pages: 2 }),
      );
      const initialData = normalizeProductsResponse(offerResponse());
      renderWithClient(<OffersPage initialData={initialData} initialPage={1} />);

      expect(await screen.findByText('Page Two Deal')).toBeInTheDocument();
      expect(screen.queryByText('Offer Product 1')).not.toBeInTheDocument();
      expect(apiClient.get).toHaveBeenCalledWith('/products/offers?page=2&limit=24');
    });

    it('a failed server fetch (no initialData) still loads in the browser', async () => {
      (apiClient.get as jest.Mock).mockResolvedValueOnce(offerResponse());
      renderWithClient(<OffersPage initialPage={1} />);
      expect(await screen.findByText('Offer Product 1')).toBeInTheDocument();
    });
  });
});
