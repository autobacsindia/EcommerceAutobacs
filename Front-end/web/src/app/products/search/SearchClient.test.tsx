import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import SearchPage, { SEARCH_LOAD_FAILED } from './SearchClient';
import { searchQueryKey } from '@/lib/searchProducts';
import { useSearchParams, useRouter } from 'next/navigation';
import apiClient from '@/lib/api';
jest.mock('@/hooks/queries/useDeliveryEstimates', () => ({
  useDeliveryEstimates: () => ({ estimates: null, pending: false }),
}));


// Mock apiClient
jest.mock('@/lib/api', () => ({
  get: jest.fn(),
}));

// Mock next/navigation
jest.mock('next/navigation', () => ({
  useSearchParams: jest.fn(),
  useRouter: jest.fn(),
}));

// Mock CartContext
jest.mock('@/context/CartContext', () => ({
  useCart: jest.fn(() => ({
    addToCart: jest.fn(),
    itemCount: 0,
  })),
}));

// Mock AuthContext
jest.mock('@/context/AuthContext', () => ({
  useAuth: jest.fn(() => ({
    isAuthenticated: false,
  })),
}));

// Mock WishlistContext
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
    formatPrice: (price: number) => `₹${price.toLocaleString()}`,
  })),
}));

// ProductGrid batches a campaign-rate lookup per page via react-query; this suite
// exercises search results, not campaign eligibility, and renders no QueryClientProvider.
// Spread the real modules so only the network-backed hooks are stubbed — see the
// same note in src/app/offers/page.test.tsx.
// Black Friday ₹0-delivery card figures: not what these tests exercise.
jest.mock('@/hooks/queries/useCardFeeWaivers', () => ({
  useCardFeeWaivers: () => ({ waivers: null, pending: false }),
}));
jest.mock('@/hooks/queries/useCampaignProductRates', () => ({
  ...jest.requireActual('@/hooks/queries/useCampaignProductRates'),
  useCampaignProductRates: jest.fn(() => ({ data: null })),
}));
jest.mock('@/hooks/queries/useCampaign', () => ({
  ...jest.requireActual('@/hooks/queries/useCampaign'),
  useCampaignBadgeVisible: jest.fn(() => true),
  useCampaign: jest.fn(() => ({ data: null })),
}));

// Mock fetch
// global.fetch = jest.fn();

describe('SearchClient', () => {
  const mockPush = jest.fn();
  const mockSearchParams = new URLSearchParams();
  
  beforeEach(() => {
    (useRouter as jest.Mock).mockReturnValue({
      push: mockPush,
    });
    
    (useSearchParams as jest.Mock).mockReturnValue(mockSearchParams);
    
    (apiClient.get as jest.Mock).mockClear();
    mockPush.mockClear();
  });

  it('renders search results page correctly', async () => {
    mockSearchParams.set('search', 'test');
    
    (apiClient.get as jest.Mock).mockImplementation((url) => {
      if (url.includes('/products/suggestions')) {
        return Promise.resolve({ success: true, corrections: [] });
      }
      return Promise.resolve({
        products: [],
        pagination: { total: 0 }
      });
    });
    
    render(<SearchPage />);
    
    await waitFor(() => {
      expect(screen.getByText(/Results for/i)).toBeInTheDocument();
      expect(screen.getByText('No products found')).toBeInTheDocument();
    });
  });

  it('shows the result count once — in the toolbar, not again in the page header', async () => {
    // Regression: the header said "1 result" and the toolbar right under it
    // "Showing 1 result" — the same number twice on one phone screen.
    mockSearchParams.set('search', 'seat cover');
    (apiClient.get as jest.Mock).mockImplementation((url) => {
      if (url.includes('/products/suggestions')) return Promise.resolve({ success: true, corrections: [] });
      return Promise.resolve({
        products: [{ _id: 'p1', name: 'Seat cover', slug: 'seat-cover', price: 100, images: [] }],
        pagination: { total: 1 },
      });
    });

    const { container } = render(<SearchPage />);

    await waitFor(() => expect(screen.getByText(/Showing/)).toBeInTheDocument());
    expect(container.querySelector('header.sp-head')?.textContent).not.toMatch(/\d+ results?|Searching/i);
  });

  it('reads the term from the `q` param (RedesignNav) and sends it as `search`', async () => {
    // Regression: RedesignNav pushes /products/search?q=storm, but the page only
    // read `search`, so it fetched the whole catalog. It must normalize q → search.
    mockSearchParams.delete('search');
    mockSearchParams.set('q', 'storm');

    const calls: string[] = [];
    (apiClient.get as jest.Mock).mockImplementation((url) => {
      calls.push(url);
      if (url.includes('/products/suggestions')) {
        return Promise.resolve({ success: true, corrections: [] });
      }
      return Promise.resolve({ products: [], total: 0, hasNext: false });
    });

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByText(/Results for/i)).toBeInTheDocument();
    });
    // The catalog fetch must carry the term as `search=storm`, never term-less.
    const listCall = calls.find((u) => u.startsWith('/products?'));
    expect(listCall).toBeDefined();
    expect(listCall).toContain('search=storm');
    mockSearchParams.delete('q');
  });

  it('displays "Did you mean?" suggestions when there are no results', async () => {
    mockSearchParams.set('search', 'tesst');
    
    // Corrections arrive WITH the results now, not from a second call to
    // /products/suggestions. That endpoint fires on every keystroke and had no
    // trustworthy "found nothing" signal to gate a probe on — its suggestion list
    // is padded by logged search terms, including misspellings — so the backend
    // computes corrections on the results path instead.
    (apiClient.get as jest.Mock).mockImplementation((url) => {
      if (url.includes('/products/suggestions')) {
        // Deliberately empty: if the page ever regresses to reading corrections
        // from here, this test fails.
        return Promise.resolve({ success: true, suggestions: [], corrections: [] });
      }
      return Promise.resolve({
        products: [],
        total: 0,
        pagination: { total: 0 },
        corrections: [{ original: 'tesst', suggested: 'test' }],
      });
    });
    
    render(<SearchPage />);
    
    // Wait for text to appear (adjust expectation based on actual UI)
    await waitFor(() => {
      // Look for the container or the specific text node
      const didYouMean = screen.getByText(/Did you mean:/i);
      expect(didYouMean).toBeInTheDocument();
      
      const suggestedTerm = screen.getByText('test', { selector: 'button' });
      expect(suggestedTerm).toBeInTheDocument();
    });
  });

  it('says how a misspelled search was read', async () => {
    mockSearchParams.set('search', 'foam sell');
    (apiClient.get as jest.Mock).mockResolvedValue({
      products: [{ _id: '1', name: 'Foam Cell Kit', price: 100, images: [] }],
      total: 1,
      correctedQuery: { original: 'foam sell', corrected: 'foam cell' },
    });

    render(<SearchPage />);

    const notice = await screen.findByText(/Showing results for/);
    expect(notice).toHaveTextContent('Showing results for foam cell');
  });

  it('shows one notice, about the corrected words, when a corrected search was also widened', async () => {
    mockSearchParams.set('search', 'foam sell widget');
    (apiClient.get as jest.Mock).mockResolvedValue({
      products: [{ _id: '1', name: 'Foam Cell Kit', price: 100, images: [] }],
      total: 1,
      relaxed: true,
      correctedQuery: { original: 'foam sell widget', corrected: 'foam cell widget' },
    });

    render(<SearchPage />);

    expect(await screen.findByText(/No exact matches for/)).toHaveTextContent('“foam cell widget”');
    expect(screen.queryByText(/Showing results for/)).not.toBeInTheDocument();
  });

  it('offers popular products for an empty search, labelled as not matching', async () => {
    mockSearchParams.set('search', 'zzqqxv');
    (apiClient.get as jest.Mock).mockResolvedValue({
      products: [],
      total: 0,
      suggestedProducts: [{ _id: '9', name: 'Best Seller', price: 100, images: [] }],
    });

    render(<SearchPage />);

    expect(await screen.findByRole('heading', { name: 'Popular products' })).toBeInTheDocument();
    expect(screen.getByText(/not matches for “zzqqxv”/)).toBeInTheDocument();
    // Still an empty search: the count must not include them.
    expect(screen.getByText('No products found')).toBeInTheDocument();
  });

  it('does not display "Did you mean?" when there are results', async () => {
    mockSearchParams.set('search', 'test');
    
    // Mock apiClient.get implementation to handle multiple calls
    (apiClient.get as jest.Mock).mockImplementation((url) => {
      if (url.includes('/products/suggestions')) {
        return Promise.resolve({ success: true, corrections: [] });
      }
      return Promise.resolve({
        products: [{ _id: '1', name: 'Test Product', price: 100, originalPrice: 100, images: [] }],
        total: 1,
        hasNext: false
      });
    });

    render(<SearchPage />);

    await waitFor(() => {
      // The count is split across elements (the number is bold), so read the toolbar's text.
      expect(screen.getByText((_, el) => el?.tagName === 'P' && /^Showing 1 result$/.test(el.textContent ?? ''))).toBeInTheDocument();
    });
    
    // "Did you mean?" should not be present
    expect(screen.queryByText('Did you mean:')).not.toBeInTheDocument();
  });

  describe('"Show more" survives a visit to a product and back', () => {
    const page = (n: number, hasNext: boolean) => ({
      products: [{ _id: `p${n}`, name: `Product ${n}`, slug: `product-${n}`, price: 100, images: [], stock: 'in' }],
      total: 3, hasNext,
    });
    const pageOf = (url: string) => Number(new URL(url, 'http://x').searchParams.get('page'));

    afterEach(() => window.history.replaceState(null, '', '/'));

    it('coming back with shown=3 loads pages 1–3 again', async () => {
      mockSearchParams.delete('search');
      mockSearchParams.set('q', 'seat');
      window.history.replaceState(null, '', '/products/search?q=seat&shown=3');
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        const n = pageOf(url);
        return Promise.resolve(page(n, n < 3));
      });
      render(<SearchPage />);
      await waitFor(() => expect(screen.getByText('Product 3')).toBeInTheDocument());
      expect(screen.getByText('Product 1')).toBeInTheDocument();
      expect((apiClient.get as jest.Mock).mock.calls.map(([u]) => u).filter((u: string) => u.includes('page=')).map(pageOf)).toEqual([1, 2, 3]);
    });

    it('asks for every restored page at once, and shows them in page order whatever order they arrive in', async () => {
      mockSearchParams.delete('search');
      mockSearchParams.set('q', 'seat');
      window.history.replaceState(null, '', '/products/search?q=seat&shown=3');
      const pending: Record<number, () => void> = {};
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        const n = pageOf(url);
        if (!n) return Promise.resolve({ products: [], total: 0, hasNext: false }); // not a results page
        return new Promise((resolve) => { pending[n] = () => resolve(page(n, n < 3)); });
      });
      render(<SearchPage />);
      // All three requests are out before any answer comes back.
      await waitFor(() => expect(Object.keys(pending).sort()).toEqual(['1', '2', '3']));
      pending[3](); pending[2](); pending[1]();
      await waitFor(() => expect(screen.getByText('Product 3')).toBeInTheDocument());
      const names = screen.getAllByText(/^Product \d$/).map((el) => el.textContent);
      expect(names).toEqual(['Product 1', 'Product 2', 'Product 3']);
    });

    it('a restored page that fails stops the list there, and Show more fetches it — nothing skipped', async () => {
      mockSearchParams.delete('search');
      mockSearchParams.set('q', 'seat');
      window.history.replaceState(null, '', '/products/search?q=seat&shown=3');
      let failPage2 = true;
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        const n = pageOf(url);
        if (n === 2 && failPage2) { failPage2 = false; return Promise.reject(new Error('timeout')); }
        return Promise.resolve(page(n, n < 3));
      });
      render(<SearchPage />);
      await waitFor(() => expect(screen.getByText('Product 1')).toBeInTheDocument());
      expect(screen.queryByText('Product 3')).not.toBeInTheDocument(); // not shown after a gap

      screen.getByRole('button', { name: /show more|load more/i }).click();
      await waitFor(() => expect(screen.getByText('Product 2')).toBeInTheDocument());
    });

    it('clicking Show more records the page in the address', async () => {
      mockSearchParams.delete('search');
      mockSearchParams.set('q', 'seat');
      window.history.replaceState(null, '', '/products/search?q=seat');
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        const n = pageOf(url);
        return Promise.resolve(page(n, n < 3));
      });
      render(<SearchPage />);
      await waitFor(() => expect(screen.getByText('Product 1')).toBeInTheDocument());
      screen.getByRole('button', { name: /show more|load more/i }).click();
      await waitFor(() => expect(screen.getByText('Product 2')).toBeInTheDocument());
      expect(new URL(window.location.href).searchParams.get('shown')).toBe('2');
    });
  });

  describe('first page from the server', () => {
    const card = (n: number) => ({ _id: `s${n}`, name: `Server ${n}`, slug: `server-${n}`, price: 100, images: [], stock: 'in' });
    const seedFor = (params: Record<string, string>, hasNext = false) => ({
      queryKey: searchQueryKey(params),
      result: { products: [card(1)], total: hasNext ? 3 : 1, hasNext, relaxed: false, corrections: [] },
    });
    const pageOf = (url: string) => Number(new URL(url, 'http://x').searchParams.get('page'));

    beforeEach(() => {
      for (const k of Array.from(mockSearchParams.keys())) mockSearchParams.delete(k);
      mockSearchParams.set('q', 'seat');
      window.history.replaceState(null, '', '/products/search?q=seat');
    });
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('shows the server page at once and does not fetch it again', async () => {
      (apiClient.get as jest.Mock).mockResolvedValue({ products: [], total: 0, hasNext: false });
      render(<SearchPage initial={seedFor({ q: 'seat' })} />);
      // On the very first render — no skeleton, no wait.
      expect(screen.getByText('Server 1')).toBeInTheDocument();
      expect(screen.queryByText('Loading products…')).not.toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 0));
      const listCalls = (apiClient.get as jest.Mock).mock.calls.map(([u]) => u).filter((u: string) => u.startsWith('/products?'));
      expect(listCalls).toEqual([]);
    });

    it('keeps the server page when the browser hid a tracking tag the server saw', () => {
      // Regression: it fell back to "Loading products…" on first paint (React #418).
      (apiClient.get as jest.Mock).mockResolvedValue({ products: [], total: 0, hasNext: false });
      render(<SearchPage initial={seedFor({ q: 'seat', fbclid: 'abc123' })} />);
      expect(screen.getByText('Server 1')).toBeInTheDocument();
      expect(screen.queryByText('Loading products…')).not.toBeInTheDocument();
    });

    it('ignores a server page that answers a different search', async () => {
      (apiClient.get as jest.Mock).mockResolvedValue({ products: [card(9)], total: 1, hasNext: false });
      render(<SearchPage initial={seedFor({ q: 'mat' })} />);
      expect(screen.queryByText('Server 1')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByText('Server 9')).toBeInTheDocument());
    });

    it('coming back with shown=3 keeps the server page and fetches only pages 2–3', async () => {
      window.history.replaceState(null, '', '/products/search?q=seat&shown=3');
      mockSearchParams.set('shown', '3');
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        const n = pageOf(url);
        return Promise.resolve({ products: [card(n)], total: 3, hasNext: n < 3 });
      });
      render(<SearchPage initial={seedFor({ q: 'seat' }, true)} />);
      expect(screen.getByText('Server 1')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByText('Server 3')).toBeInTheDocument());
      const pages = (apiClient.get as jest.Mock).mock.calls.map(([u]) => u).filter((u: string) => u.startsWith('/products?')).map(pageOf);
      expect(pages).toEqual([2, 3]);
      expect(screen.getAllByText(/^Server \d$/).map((el) => el.textContent)).toEqual(['Server 1', 'Server 2', 'Server 3']);
      mockSearchParams.delete('shown');
    });
  });

  describe('a failed search is an error, never "no results"', () => {
    beforeEach(() => {
      for (const k of Array.from(mockSearchParams.keys())) mockSearchParams.delete(k);
      mockSearchParams.set('q', 'seat');
      window.history.replaceState(null, '', '/products/search?q=seat');
    });
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('shows Try again instead of the empty state, and Try again loads the results', async () => {
      let fail = true;
      (apiClient.get as jest.Mock).mockImplementation(() => {
        if (fail) return Promise.reject(Object.assign(new Error('Request timeout'), { name: 'TimeoutError' }));
        return Promise.resolve({ products: [{ _id: 'r1', name: 'Recovered', slug: 'recovered', price: 100, images: [], stock: 'in' }], total: 1, hasNext: false });
      });
      jest.spyOn(console, 'error').mockImplementation(() => {});
      render(<SearchPage />);

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(SEARCH_LOAD_FAILED));
      expect(screen.queryByText(/No products found/i)).not.toBeInTheDocument();
      expect(screen.queryByText('0 results')).not.toBeInTheDocument();

      fail = false;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.getByText('Recovered')).toBeInTheDocument());
      expect(screen.queryByText(SEARCH_LOAD_FAILED)).not.toBeInTheDocument();
      (console.error as jest.Mock).mockRestore();
    });

    it('a genuinely empty search still says no products were found', async () => {
      (apiClient.get as jest.Mock).mockResolvedValue({ products: [], total: 0, hasNext: false });
      render(<SearchPage />);
      await waitFor(() => expect(screen.getByText(/No products found matching/i)).toBeInTheDocument());
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('a failed "Load more" says so and keeps the button', async () => {
      const pageOf = (url: string) => Number(new URL(url, 'http://x').searchParams.get('page'));
      (apiClient.get as jest.Mock).mockImplementation((url: string) => {
        if (pageOf(url) === 2) return Promise.reject(new Error('Request timeout'));
        return Promise.resolve({ products: [{ _id: 'p1', name: 'Product 1', slug: 'product-1', price: 100, images: [], stock: 'in' }], total: 2, hasNext: true });
      });
      jest.spyOn(console, 'error').mockImplementation(() => {});
      render(<SearchPage />);
      await waitFor(() => expect(screen.getByText('Product 1')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: /load more/i }));
      await waitFor(() => expect(screen.getByText(/Couldn’t load more products/)).toBeInTheDocument());
      expect(screen.getByRole('button', { name: /load more/i })).toBeInTheDocument();
      (console.error as jest.Mock).mockRestore();
    });
  });
});
