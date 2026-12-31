/**
 * The "Generate coupon" button in whichever banner the home page shows: there while the
 * server says an offer is open, gone when it says none or when the end time passes.
 */
import { act, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FestivalThemeProvider } from '@/components/festival/FestivalThemeContext';
import { CurrencyProvider } from '@/context/CurrencyContext';
import GenerateCouponButton from '@/components/gift/GenerateCouponButton';
import { getHomeCouponOffer, type HomeCouponOffer } from '@/lib/homeCoupon';
import HeroBanners from './HeroBanners';
import { FestiveHero, FestiveSwitch } from './FestiveHome';

jest.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/context/CartContext', () => ({ useCart: () => ({ addToCart: jest.fn() }) }));

const HOUR = 3600_000;
const offer = (ms = HOUR): HomeCouponOffer => ({ slug: 'new-year', endsAt: new Date(Date.now() + ms).toISOString() });
const slide = (id: string) => ({ id, eyebrow: 'e', title: id, subtitle: 's', cta: 'Shop the deals', href: '/offers', images: [], tone: 'green' as const });

const home = (themeKey: string | null, couponOffer: HomeCouponOffer | null) => {
  const theme = themeKey ? { themeKey, startsAt: null, endsAt: null, live: true } : null;
  return render(
    <QueryClientProvider client={new QueryClient()}><CurrencyProvider>
      <FestivalThemeProvider theme={theme} initialLive={!!theme}>
        <FestiveSwitch
          festive={<FestiveHero photos={[]} maxOff={0} dealsTotal={0} categoryCount={0} couponOffer={couponOffer} />}
          normal={<HeroBanners slides={[slide('a')]} couponOffer={couponOffer} />}
        />
      </FestivalThemeProvider>
    </CurrencyProvider></QueryClientProvider>,
  );
};

beforeAll(() => {
  window.matchMedia = jest.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: jest.fn(), removeEventListener: jest.fn() }));
});

describe.each([[null], ['newyear'], ['christmas'], ['blackfriday'], ['diwali']])('banner: %s', (themeKey) => {
  it('has the button beside its own ones while the offer is open', () => {
    home(themeKey, offer());
    // The sale banners carry two: one for phones, one for wide screens (CSS shows one).
    for (const link of screen.getAllByRole('link', { name: 'Generate coupon' })) expect(link).toHaveAttribute('href', '/q/new-year?s=home');
    expect(screen.getAllByRole('link').length).toBeGreaterThan(1);
  });

  it('has none when there is no open offer', () => {
    home(themeKey, null);
    expect(screen.queryByText('Generate coupon')).toBeNull();
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });
});

describe('the button', () => {
  it('is in the server HTML, so the banner does not move when the page loads', () => {
    expect(renderToString(<GenerateCouponButton offer={offer()} className="x" />)).toContain('Generate coupon');
  });

  it('goes by itself at the end time, and at once on a page cached past it', () => {
    jest.useFakeTimers();
    try {
      const { unmount } = render(<GenerateCouponButton offer={offer(2000)} className="x" />);
      expect(screen.getByText('Generate coupon')).toBeInTheDocument();
      act(() => { jest.advanceTimersByTime(2001); });
      expect(screen.queryByText('Generate coupon')).toBeNull();
      unmount();
      render(<GenerateCouponButton offer={offer(-1)} className="x" />);
      expect(screen.queryByText('Generate coupon')).toBeNull();
    } finally { jest.useRealTimers(); }
  });
});

describe('getHomeCouponOffer', () => {
  const answers = (body: unknown, ok = true) => { global.fetch = jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 500, statusText: 'x', json: async () => body }); };

  it('passes on the open offer, cached under the tag the backend purges', async () => {
    const o = offer();
    answers({ offer: o });
    expect(await getHomeCouponOffer()).toEqual(o);
    expect((global.fetch as jest.Mock).mock.calls[0][1].next).toEqual({ tags: ['promo:qr-coupon'], revalidate: 60 });
  });

  it.each([['none open', { offer: null }, true], ['an older backend', { success: true }, true], ['a bad date', { offer: { slug: 'a', endsAt: 'x' } }, true], ['a server error', {}, false]])(
    'answers null for %s', async (_, body, ok) => { answers(body, ok); expect(await getHomeCouponOffer()).toBeNull(); },
  );

  it('answers null when the server cannot be reached', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('down'));
    expect(await getHomeCouponOffer()).toBeNull();
  });
});
