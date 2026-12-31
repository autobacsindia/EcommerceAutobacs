/**
 * The green New Year home page (owner's design, 2026-12-31). The picture sets the look,
 * the shop sets the facts: a number that is missing hides its badge, the ₹0 strip follows
 * the server's flag, the coupon button follows its campaign, and every link is a real page.
 */
import { act, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FestivalThemeProvider } from '@/components/festival/FestivalThemeContext';
import { CurrencyProvider } from '@/context/CurrencyContext';
import type { HomeCouponOffer } from '@/lib/homeCoupon';
import { FestiveHero } from './FestiveHome';
import { NewYearBanners, NewYearCategories, NewYearCountBar, NewYearGate } from './NewYearHome';
import { buildNewYearBanners } from './StoreHome';

jest.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/context/CartContext', () => ({ useCart: () => ({ addToCart: jest.fn() }) }));

const NOW = Date.parse('2027-01-02T06:30:00.000Z');
const END = '2027-01-10T18:29:00.000Z';
const slide = (id: string) => ({ id, eyebrow: 'e', title: `slide ${id}`, subtitle: 's', cta: 'Shop', href: '/offers', images: [], tone: 'green' as const });

const show = (ui: React.ReactNode, themeKey: string | null = 'newyear', offerEnds: string | null = END) => render(
  <QueryClientProvider client={new QueryClient()}><CurrencyProvider>
    <FestivalThemeProvider theme={themeKey ? { themeKey, startsAt: null, endsAt: '2027-01-20T18:29:00.000Z', live: true } : null} countdownOffer={offerEnds ? { endsAt: offerEnds, needsSaleTheme: true } : null} initialLive={!!themeKey}>{ui}</FestivalThemeProvider>
  </CurrencyProvider></QueryClientProvider>,
);
const hero = (p: { maxOff?: number; freeDelivery?: boolean; couponOffer?: HomeCouponOffer | null } = {}) => show(
  <FestiveHero photos={[]} maxOff={p.maxOff ?? 41} dealsTotal={7} categoryCount={3} freeDelivery={p.freeDelivery ?? true} couponOffer={p.couponOffer ?? null} slides={[slide('deals'), slide('car')]} />,
);

beforeAll(() => {
  window.matchMedia = jest.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: jest.fn(), removeEventListener: jest.fn() }));
});
beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(NOW); });
afterEach(() => { jest.useRealTimers(); });

describe('the hero', () => {
  it('greets, links to the deals and shows the live discount', () => {
    hero();
    expect(screen.getByRole('heading', { name: 'Happy New Year 2027' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Shop New Year Deals/ })).toHaveAttribute('href', '/offers');
    expect(screen.getByRole('link', { name: /Up to 41% off/ })).toHaveAttribute('href', '/offers');
  });
  it('puts no figure on the tag when nothing is discounted', () => {
    hero({ maxOff: 0 });
    expect(screen.queryByText('OFF')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d+%/);
    expect(screen.getByRole('link', { name: 'New Year Deals' })).toHaveAttribute('href', '/offers'); // the drawn tag is never blank
  });
  it('shows the ₹0 strip only while checkout waives the fees', () => {
    const { unmount } = hero();
    expect(screen.getByTestId('offer-perks')).toBeInTheDocument();
    unmount();
    hero({ freeDelivery: false });
    expect(screen.queryByTestId('offer-perks')).toBeNull();
    expect(document.body.textContent).not.toContain('₹0');
  });
  it('drops the coupon button by itself when the campaign ends', () => {
    hero({ couponOffer: { slug: 'gift', endsAt: new Date(NOW + 2000).toISOString() } });
    expect(screen.getAllByText('Generate coupon').length).toBeGreaterThan(0);
    act(() => { jest.advanceTimersByTime(3000); });
    expect(screen.queryByText('Generate coupon')).toBeNull();
    expect(screen.getByRole('link', { name: /Shop New Year Deals/ })).toBeInTheDocument();
  });
  it('is the first slide, and the shop deals slide is not repeated after it', () => {
    hero();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.queryByText('slide deals')).toBeNull();
    expect(screen.getByText('slide car')).toBeInTheDocument();
  });
  it('gives the words drawn in the picture as text too', () => {
    hero();
    expect(screen.getByText(/Start the year with a better drive/)).toBeInTheDocument();
  });
  it('keeps every ₹0 benefit beside its own icon', () => {
    hero();
    const items = within(screen.getByRole('list', { name: 'New Year delivery offer' })).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    items.forEach((li) => expect(li.querySelector('svg.nyh-perk-ico')).not.toBeNull());
  });
});

describe('the countdown bar', () => {
  it('shows the time left with the real top saving and count', () => {
    show(<NewYearCountBar maxOff={41} dealsTotal={7} />);
    const bar = screen.getByTestId('newyear-bar');
    expect(bar).toHaveTextContent('New Year offers end in');
    expect(bar).toHaveTextContent('Up to 41% off');
    expect(bar).toHaveTextContent('7 products on sale');
  });
  it('leaves out the half it has no value for, and itself when it has neither', () => {
    const { unmount } = show(<NewYearCountBar maxOff={0} dealsTotal={0} />);
    expect(screen.getByTestId('newyear-bar')).not.toHaveTextContent('Up to');
    unmount();
    show(<NewYearCountBar maxOff={0} dealsTotal={0} />, 'newyear', null);
    expect(screen.queryByTestId('newyear-bar')).toBeNull();
  });
});

describe('the sections under it', () => {
  const cat = (n: number, image = 'https://res.cloudinary.com/x/a.jpg') => ({ name: `Cat ${n}`, slug: `cat-${n}`, href: `/categories/cat-${n}`, image }) as never;
  const product = (image: string | null) => ({ id: '1', name: 'p', image }) as never;

  it('has at most eight category tiles, all with a picture', () => {
    show(<NewYearCategories categories={[cat(0, ''), ...Array.from({ length: 10 }, (_, i) => cat(i + 1))]} />);
    const tiles = screen.getAllByRole('link').filter((a) => a.getAttribute('href') !== '/categories');
    expect(tiles.map((a) => a.textContent)).toEqual(Array.from({ length: 8 }, (_, i) => `Cat ${i + 1}`));
  });
  it('makes a banner only for a shelf that has a picture to show', () => {
    const b = buildNewYearBanners({ premiumPicks: [product('/p.jpg')], bestSellers: [product(null)], newArrivals: [], categoryRows: [{ category: cat(1), products: [] }] } as never);
    expect(b.large.map((x) => x.title)).toEqual(['Premium Picks']);
    expect(b.small).toEqual([expect.objectContaining({ title: 'Top in Cat 1', href: '/categories/cat-1' })]);
    show(<NewYearBanners {...b} />);
    expect(within(screen.getByLabelText('Explore the store')).getAllByRole('link')).toHaveLength(2);
  });
  it.each([['newyear', 'green'], ['christmas', 'usual'], ['blackfriday', 'usual'], [null, 'usual']])('%s gets the %s layout', (key, want) => {
    show(<><NewYearGate>green</NewYearGate><NewYearGate off>usual</NewYearGate></>, key);
    expect(screen.getByText(want)).toBeInTheDocument();
    expect(screen.queryByText(want === 'green' ? 'usual' : 'green')).toBeNull();
  });
});
