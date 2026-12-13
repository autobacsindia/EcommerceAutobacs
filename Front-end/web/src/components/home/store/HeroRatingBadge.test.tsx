/**
 * The hero's star-rating badge. What must never regress:
 *  - it shows the real average and NEVER the review count (owner's rule);
 *  - no score (fewer than MIN_SUMMARY_REVIEWS reviews) or no reviews section → no badge at all;
 *  - it is one link to #reviews, with a clear accessible name;
 *  - the click scrolls smoothly, or instantly for reduced motion.
 * Also checked on the whole home page, in each of the three hero variants
 * (carousel, Diwali-style festive hero, Christmas sale hero).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FestivalThemeProvider } from '@/components/festival/FestivalThemeContext';
import type { PublicFestivalTheme } from '@/lib/festival/festivalTheme';
import { CurrencyProvider } from '@/context/CurrencyContext';
import HeroRatingBadge, { REVIEWS_ANCHOR, ratingLabel } from './HeroRatingBadge';
import StoreHome from './StoreHome';
import type { StoreHomeData, StoreProduct, StoreReviewSummary } from './storeData';

jest.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/hooks/queries/useVehicleMakes', () => ({
  useVehicleMakes: () => ({ data: [] }),
  useVehicleModels: () => ({ data: [], isFetching: false }),
}));
jest.mock('@/hooks/queries/useCardFeeWaivers', () => ({ useCardFeeWaivers: () => ({}) }));
jest.mock('@/context/CartContext', () => ({ useCart: () => ({ addToCart: jest.fn() }) }));
jest.mock('@/components/home/redesign/Img', () => ({ __esModule: true, default: (p: { alt?: string }) => <img alt={p.alt} /> }));

const SUMMARY: StoreReviewSummary = { average: 4.8, count: 137 };

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = jest.fn().mockImplementation((q: string) => ({
    matches: reduce && q.includes('reduce'), media: q,
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  mockReducedMotion(false);
  Element.prototype.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
});

describe('HeroRatingBadge', () => {
  it('shows the stars and the average to one decimal, and no review count', () => {
    render(<HeroRatingBadge summary={SUMMARY} />);
    const link = screen.getByTestId('hero-rating');
    expect(link).toHaveTextContent('4.8');
    expect(link.querySelectorAll('.st-stars span')).toHaveLength(5);
    // The count must not appear anywhere — text, label or attribute.
    expect(link.outerHTML).not.toContain('137');
    expect(link.textContent).not.toMatch(/review/i);
  });

  it('rounds to one decimal and keeps a trailing zero ("5.0")', () => {
    render(<HeroRatingBadge summary={{ average: 5, count: 10 }} />);
    expect(screen.getByTestId('hero-rating')).toHaveTextContent('5.0');
  });

  it('renders nothing without a summary', () => {
    const { container, rerender } = render(<HeroRatingBadge summary={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<HeroRatingBadge />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is a single link to the reviews section with a descriptive name', () => {
    render(<HeroRatingBadge summary={SUMMARY} />);
    const link = screen.getByRole('link', { name: 'Rated 4.8 out of 5 — see customer reviews' });
    expect(link).toHaveAttribute('href', `#${REVIEWS_ANCHOR}`);
    expect(REVIEWS_ANCHOR).toBe('reviews');
    expect(ratingLabel(5)).toBe('Rated 5.0 out of 5 — see customer reviews');
    // Nothing else inside is focusable or separately announced.
    expect(link.querySelectorAll('a, button')).toHaveLength(0);
  });

  it('smooth-scrolls to the section and moves focus there', () => {
    const target = document.createElement('section');
    target.id = REVIEWS_ANCHOR;
    target.tabIndex = -1;
    document.body.appendChild(target);
    const focus = jest.spyOn(target, 'focus');
    render(<HeroRatingBadge summary={SUMMARY} />);
    const notPrevented = fireEvent.click(screen.getByTestId('hero-rating'));
    expect(notPrevented).toBe(false);
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    target.remove();
  });

  it('jumps instantly for visitors who ask for reduced motion', () => {
    mockReducedMotion(true);
    const target = document.createElement('section');
    target.id = REVIEWS_ANCHOR;
    document.body.appendChild(target);
    render(<HeroRatingBadge summary={SUMMARY} />);
    fireEvent.click(screen.getByTestId('hero-rating'));
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    target.remove();
  });

  it('leaves the plain anchor jump alone when the section is missing or on a modified click', () => {
    render(<HeroRatingBadge summary={SUMMARY} />);
    const link = screen.getByTestId('hero-rating');
    expect(fireEvent.click(link)).toBe(true); // no #reviews in the DOM
    const target = document.createElement('section');
    target.id = REVIEWS_ANCHOR;
    document.body.appendChild(target);
    expect(fireEvent.click(link, { metaKey: true })).toBe(true); // open in new tab
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    target.remove();
  });
});

// ── On the home page ───────────────────────────────────────────────────────
const HOUR = 3600_000;
const theme = (themeKey: string): PublicFestivalTheme => ({
  themeKey,
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + HOUR).toISOString(),
  live: true,
});
const prod = (id: string, price: number, originalPrice?: number): StoreProduct => ({
  id, name: `Product ${id}`, href: `/products/${id}`, image: `https://img.example/${id}.jpg`,
  brand: '', price, originalPrice, rating: 0, reviews: 0, stock: 'in',
});
const base: StoreHomeData = {
  categories: [{ name: 'Lighting', slug: 'lighting', href: '/categories/lighting', image: '' }],
  deals: [prod('d1', 1620, 3840), prod('d2', 38250, 85000), prod('d3', 2176, 4352)],
  dealsTotal: 3,
  productTotal: 50,
  bestSellers: [prod('b1', 4200)],
  newArrivals: [prod('n1', 14850)],
  featured: [],
  premiumPicks: [],
  dearest: [],
  categoryRows: [],
  brands: [],
  reviews: [{ quote: 'Clean fitment.', name: 'Anil', rating: 5, verified: true }],
  reviewSummary: SUMMARY,
};

function renderHome(data: StoreHomeData, festival: PublicFestivalTheme | null = null) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CurrencyProvider>
        <FestivalThemeProvider theme={festival} initialLive={!!festival}>
          <StoreHome data={data} />
        </FestivalThemeProvider>
      </CurrencyProvider>
    </QueryClientProvider>,
  );
}

describe('hero rating on the home page', () => {
  it.each([
    ['the normal carousel', null],
    ['the festive (Diwali) hero', theme('diwali')],
    ['the Christmas sale hero', theme('christmas')],
  ])('%s: badge in the hero, pointing at the reviews section', (_label, festival) => {
    const { container } = renderHome(base, festival);
    const section = container.querySelector(`#${REVIEWS_ANCHOR}`);
    expect(section).not.toBeNull();
    expect(section).toHaveAttribute('aria-labelledby', 'sh-reviews');
    const badges = screen.getAllByTestId('hero-rating');
    expect(badges.length).toBeGreaterThan(0);
    for (const b of badges) {
      expect(b).toHaveAttribute('href', '#reviews');
      expect(b.outerHTML).not.toContain('137');
    }
    // Only one is reachable: the carousel's hidden slides are inert.
    const reachable = badges.filter((b) => !b.closest('[inert]'));
    expect(reachable).toHaveLength(1);
    // It sits in the hero, above the reviews in the page.
    expect(reachable[0].compareDocumentPosition(section!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('no badge when there is no trustworthy score (summary null)', () => {
    renderHome({ ...base, reviewSummary: null });
    expect(screen.queryByTestId('hero-rating')).not.toBeInTheDocument();
  });

  it('no badge when the reviews section is not rendered (no testimonials)', () => {
    const { container } = renderHome({ ...base, reviews: [] }, theme('christmas'));
    expect(container.querySelector(`#${REVIEWS_ANCHOR}`)).toBeNull();
    expect(screen.queryByTestId('hero-rating')).not.toBeInTheDocument();
  });
});
