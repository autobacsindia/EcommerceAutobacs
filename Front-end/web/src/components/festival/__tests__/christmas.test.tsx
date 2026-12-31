/**
 * Christmas Drive (owner, 2026-12-01): the SAME sale-event offers as Black Friday,
 * dressed for Christmas. Pins:
 *  - the tokens: a sale-event theme, no hard-coded %, no "free delivery" promise;
 *  - the home page: Christmas hero (Santa, sign, ribbon with the REAL top saving,
 *    "Christmas benefits" strip only when the server says fees are waived), and
 *    switching it off gives the normal site back;
 *  - checkout words follow the SERVER's offer code (an order keeps its own name);
 *  - "Santa gave you a gift!" plays only after the server confirms the saving —
 *    never on the tap, never for ₹0, never outside Christmas;
 *  - the snow cursor trail is capped.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FestivalThemeProvider } from '@/components/festival/FestivalThemeContext';
import FestiveToran from '@/components/festival/FestiveToran';
import CouponGiftCelebration from '@/components/festival/CouponGiftCelebration';
import DeliveryFeeBreakdown from '@/components/checkout/DeliveryFeeBreakdown';
import { resetOfferCelebrated } from '@/hooks/useDeliveryFeeOffer';
import type { DeliveryFeesQuote } from '@/hooks/useCheckoutQuote';
import type { PublicFestivalTheme } from '@/lib/festival/festivalTheme';
import { FESTIVAL_THEMES, isSaleEventTheme, saleEventName } from '@/lib/festival/themes';
import { CurrencyProvider } from '@/context/CurrencyContext';
import StoreHome, { buildFestiveHero, buildSlides } from '@/components/home/store/StoreHome';
import type { StoreHomeData, StoreProduct } from '@/components/home/store/storeData';
import { createEngine } from '../effects/engine';
import SantaGiftCelebration from '@/components/festival/SantaGiftCelebration';
import ChristmasPageBand from '@/components/festival/ChristmasPageBand';
import FestivalCountdown from '@/components/festival/FestivalCountdown';
import { isCalmFestiveRoute } from '@/lib/festival/festivalTheme';

let mockPath = '/';
jest.mock('next/navigation', () => ({ usePathname: () => mockPath, useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/hooks/queries/useVehicleMakes', () => ({
  useVehicleMakes: () => ({ data: [] }),
  useVehicleModels: () => ({ data: [], isFetching: false }),
}));
jest.mock('@/context/CartContext', () => ({ useCart: () => ({ addToCart: jest.fn() }) }));
jest.mock('@/components/home/redesign/Img', () => ({ __esModule: true, default: (p: { alt?: string }) => <img alt={p.alt} /> }));

const HOUR = 3600_000;
const theme = (themeKey: string, over: Partial<PublicFestivalTheme> = {}): PublicFestivalTheme => ({
  themeKey,
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 50 * HOUR).toISOString(),
  live: true,
  ...over,
});
const prod = (id: string, price: number, originalPrice?: number): StoreProduct => ({
  id, name: `Product ${id}`, href: `/products/${id}`, image: `https://img.example/${id}.jpg`,
  brand: '', price, originalPrice, rating: 0, reviews: 0, stock: 'in',
});
const baseData: StoreHomeData = {
  categories: [{ name: 'Lighting', slug: 'lighting', href: '/categories/lighting', image: '' }],
  deals: [prod('d1', 1620, 3840), prod('d2', 38250, 85000), prod('d3', 2176, 4352)],
  dealsTotal: 76,
  productTotal: 953,
  bestSellers: [prod('b1', 4200)],
  newArrivals: [prod('n1', 14850)],
  featured: [], premiumPicks: [], dearest: [], categoryRows: [], brands: [], reviews: [],
};
const wrap = (t: PublicFestivalTheme | null, ui: React.ReactNode, offerEndsAt = new Date(Date.now() + 50 * HOUR).toISOString()) => (
  <QueryClientProvider client={new QueryClient()}>
    <CurrencyProvider>
      <FestivalThemeProvider theme={t} initialLive={!!t} countdownOffer={{ endsAt: offerEndsAt, needsSaleTheme: true }}>{ui}</FestivalThemeProvider>
    </CurrencyProvider>
  </QueryClientProvider>
);

beforeAll(() => {
  window.matchMedia = jest.fn().mockImplementation((q: string) => ({
    matches: false, media: q, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(),
  }));
});
beforeEach(() => { mockPath = '/'; resetOfferCelebrated(); });

describe('Christmas tokens', () => {
  const x = FESTIVAL_THEMES.christmas;
  it('is a sale-event theme with its own style; Diwali is not a sale event', () => {
    expect(x.style).toBe('christmas');
    expect(isSaleEventTheme(x)).toBe(true);
    expect(isSaleEventTheme(FESTIVAL_THEMES.blackfriday)).toBe(true);
    expect(isSaleEventTheme(FESTIVAL_THEMES.diwali)).toBe(false);
  });
  it('words never hard-code a percentage or promise "free" delivery', () => {
    const words = JSON.stringify({ copy: x.copy, home: x.home, ticker: x.ticker, seal: x.freeDeliverySeal, perks: x.perks });
    expect(words).not.toMatch(/\d+\s*%/);
    expect(words).not.toMatch(/free/i);
  });
  it('perks are the same real fee lines as Black Friday', () => {
    const names = (t: typeof x) => (t.perks ?? []).map((p) => p.text).sort();
    expect(names(x)).toEqual(names(FESTIVAL_THEMES.blackfriday));
  });
  it('names the offer from the server code; unknown → neutral', () => {
    expect(saleEventName('christmas')).toBe('Christmas');
    expect(saleEventName('blackfriday')).toBe('Black Friday');
    expect(saleEventName('diwali')).toBe('Festive');
    expect(saleEventName(null)).toBe('Festive');
  });
});

describe('Christmas home page', () => {
  it('live + fees waived: Christmas hero on the scene picture, real top saving and the benefits strip', () => {
    const { maxOff } = buildFestiveHero(baseData, buildSlides(baseData));
    render(wrap(theme('christmas'), <StoreHome data={baseData} freeDelivery />));
    const hero = screen.getByTestId('festive-hero');
    expect(hero).toHaveAttribute('data-fx-style', 'christmas');
    // Centrepiece: the full-bleed scene picture behind the live copy and cards —
    // decorative only, sized (no layout shift), loaded first, with a phone crop.
    const scene = hero.querySelector('.xmh-scene[aria-hidden="true"]');
    const img = scene?.querySelector('img');
    expect(img).toHaveAttribute('src', '/images/christmas/hero-1774.webp');
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('width', '1774');
    expect(img).toHaveAttribute('height', '630');
    expect(img).toHaveAttribute('fetchpriority', 'high');
    expect(scene?.querySelector('source[media="(max-width: 1100px)"][type="image/avif"]')).toHaveAttribute('srcset', '/images/christmas/hero-mobile.avif');
    // The owner's blank sign is lettered live.
    expect(scene?.querySelector('.xmh-sign')).toHaveTextContent(/Christmas\s*Specials/);
    // The real cards sit on top of the picture (not baked into it).
    expect(hero.querySelector('.xmh-body .bfh-cards')?.querySelectorAll('.bfh-card').length).toBe(3);
    expect(within(hero).getByRole('link', { name: `Up to ${maxOff}% off — shop the deals` })).toHaveAttribute('href', '/offers');
    expect(within(hero).getByRole('link', { name: /Explore Christmas Deals/ })).toHaveAttribute('href', '/offers');
    expect(screen.getByTestId('offer-perks')).toHaveTextContent(/Christmas\s*benefits/);
    expect(screen.getByTestId('festive-offers')).toHaveAttribute('data-fx-style', 'christmas');
    expect(screen.getByTestId('hero-countdown')).toHaveTextContent('Christmas deals end in');
    // No neon pieces, no round seal over the cards on the Christmas hero.
    expect(hero.querySelector('.bfh-tag')).toBeNull();
    expect(screen.queryByTestId('free-delivery-seal')).toBeNull();
  });

  it('fees NOT waived (server): no "₹0" benefits strip is promised', () => {
    render(wrap(theme('christmas'), <StoreHome data={baseData} freeDelivery={false} />));
    expect(screen.queryByTestId('offer-perks')).toBeNull();
  });

  it('switched off → the normal home page, nothing festive left', () => {
    const { container } = render(wrap(null, <StoreHome data={baseData} />));
    expect(screen.queryByTestId('festive-hero')).toBeNull();
    expect(container.querySelector('[data-fx-style="christmas"]')).toBeNull();
  });

  it('ended on the visitor clock → off', () => {
    render(wrap(theme('christmas', { endsAt: new Date(Date.now() - 1000).toISOString() }), <StoreHome data={baseData} />));
    expect(screen.queryByTestId('festive-hero')).toBeNull();
  });

  it('ticker carries the poster words, Christmas-styled', () => {
    render(wrap(theme('christmas'), <FestiveToran />));
    const t = screen.getByTestId('festive-toran');
    expect(t).toHaveAttribute('data-fx-style', 'christmas');
    expect(t).toHaveTextContent('Christmas Drive Sale');
    expect(t).toHaveTextContent('Festive offers on premium car upgrades');
  });
});

const fees = (offer: Partial<DeliveryFeesQuote['offer']> = {}): DeliveryFeesQuote => ({
  needsPin: false, pin: '500001', place: null, distanceKm: null, origin: 'Delhi', remote: false,
  mode: 'courier', chargedKg: 2, estimated: false, gstOnFees: 18,
  lines: [{ code: 'shipping', label: 'Shipping fee', amount: 640 }],
  total: 640,
  offer: { code: 'christmas', available: true, requested: false, applied: false, saving: 0, error: null, ...offer },
});

describe('checkout: Christmas offer (server-confirmed)', () => {
  const base = { requested: false, onRequestChange: jest.fn(), reducedMotionOverride: true };

  it('names the offer from the server code', () => {
    mockPath = '/checkout';
    render(wrap(theme('christmas'), <DeliveryFeeBreakdown {...base} fees={fees()} />));
    expect(screen.getByRole('button', { name: /Apply Christmas offer — save/ })).toBeInTheDocument();
  });

  it('Santa plays only once the SERVER says applied — not on the tap', () => {
    mockPath = '/checkout';
    const { rerender } = render(wrap(theme('christmas'), <DeliveryFeeBreakdown {...base} requested loading fees={fees({ requested: true })} />));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
    rerender(wrap(theme('christmas'), <DeliveryFeeBreakdown {...base} requested fees={fees({ requested: true, applied: true, saving: 640 })} />));
    const dlg = screen.getByTestId('santa-gift');
    expect(dlg).toHaveTextContent('Santa gave you a gift!');
    expect(dlg).toHaveTextContent(/You saved\s*₹640/);
    expect(screen.getByText(/Christmas offer applied — every delivery fee is ₹0/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Continue' }));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
  });

  it('Black Friday code keeps the old celebration', () => {
    const { rerender } = render(wrap(theme('blackfriday'), <DeliveryFeeBreakdown {...base} requested loading fees={fees({ code: 'blackfriday', requested: true })} />));
    rerender(wrap(theme('blackfriday'), <DeliveryFeeBreakdown {...base} requested fees={fees({ code: 'blackfriday', requested: true, applied: true, saving: 640 })} />));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
    expect(screen.getByRole('dialog')).toHaveTextContent('Congratulations!');
  });
});

describe('cart: coupon gift (server-confirmed)', () => {
  const fmt = (n: number) => `₹${n}`;
  const ui = (p: Partial<React.ComponentProps<typeof CouponGiftCelebration>>, t: PublicFestivalTheme | null = theme('christmas')) =>
    wrap(t, <CouponGiftCelebration armedCode="XMAS10" onDisarm={jest.fn()} quotedCode={null} discount={null} loading={false} pinReady format={fmt} {...p} />);

  it('waits for the quote with that code, then shows the server discount', () => {
    const onDisarm = jest.fn();
    const { rerender } = render(ui({ onDisarm, loading: true }));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
    rerender(ui({ onDisarm, loading: false, quotedCode: null }));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
    rerender(ui({ onDisarm, loading: false, quotedCode: 'XMAS10', discount: 450 }));
    expect(onDisarm).toHaveBeenCalled();
    expect(screen.getByTestId('santa-gift')).toHaveTextContent(/You saved\s*₹450/);
  });

  it('PIN code first: stays armed and silent until the PIN is in, then shows once', () => {
    const onDisarm = jest.fn();
    const { rerender } = render(ui({ onDisarm, pinReady: false, quotedCode: 'XMAS10', discount: 450 }));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
    expect(onDisarm).not.toHaveBeenCalled();
    // The quote for the PIN lands (its own server figure).
    rerender(ui({ onDisarm, pinReady: true, quotedCode: 'XMAS10', discount: 500 }));
    expect(onDisarm).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('santa-gift')).toHaveTextContent(/You saved\s*₹500/);
  });

  it('a coupon that saves nothing → no gift', () => {
    render(ui({ quotedCode: 'XMAS10', discount: 0 }));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
  });

  it('outside Christmas → nothing', () => {
    render(ui({ quotedCode: 'XMAS10', discount: 450 }, theme('blackfriday')));
    expect(screen.queryByTestId('santa-gift')).toBeNull();
  });

  it('closes itself (never blocks checkout)', () => {
    jest.useFakeTimers();
    render(ui({ quotedCode: 'XMAS10', discount: 450 }));
    expect(screen.getByTestId('santa-gift')).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(6100); });
    expect(screen.queryByTestId('santa-gift')).toBeNull();
    jest.useRealTimers();
  });
});

describe('snow cursor trail', () => {
  it('is capped however fast the mouse moves, and draws on a click-through canvas', () => {
    const fns: Record<string, jest.Mock> = {};
    const ctx = new Proxy({}, {
      get: (_t, k: string) => (fns[k] ??= jest.fn()),
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const engine = createEngine({ colors: ['#fff'], lamp: '🎁', glow: '#fff', quality: 1, trailStyle: 'snow' });
    for (let i = 0; i < 500; i++) engine.trail(i, i);
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-festival-fx]');
    expect(canvas?.style.pointerEvents).toBe('none');
    // Count what is alive through a frame: the trail never exceeds MAX_TRAIL (90) + one push.
    let alive = 0;
    (ctx.arc as unknown as jest.Mock).mockClear();
    const frame = raf.mock.calls[0][0] as FrameRequestCallback;
    frame(16);
    alive = (ctx.arc as unknown as jest.Mock).mock.calls.length;
    // Each flake draws a halo arc (+ a dot arc when small): at most 2 arcs per flake.
    expect(alive).toBeLessThanOrEqual(92 * 2);
    expect(alive).toBeGreaterThan(0);
    engine.destroy();
    getContext.mockRestore();
    raf.mockRestore();
  });
});

describe('Christmas across the whole store (owner, 2026-12-01)', () => {
  afterEach(() => {
    delete document.documentElement.dataset.festival;
    delete document.documentElement.dataset.festivalStyle;
  });

  it('only checkout is a "calm" route (colours only)', () => {
    expect(isCalmFestiveRoute('/checkout')).toBe(true);
    expect(isCalmFestiveRoute('/checkout/')).toBe(true);
    expect(isCalmFestiveRoute('/checkout/success')).toBe(true);
    for (const p of ['/', '/cart', '/payment', '/admin/festival-theme', '/checkouts-guide']) expect(isCalmFestiveRoute(p)).toBe(false);
  });

  it('shopping pages get the festive band, words only — no number, no offer promise', () => {
    mockPath = '/cart';
    render(wrap(theme('christmas'), <ChristmasPageBand />));
    const band = screen.getByTestId('christmas-band');
    expect(band).toHaveTextContent('Merry Christmas from Team Autobacs');
    expect(band.textContent).not.toMatch(/₹|\d|free/i);
    expect(document.documentElement.dataset.festivalStyle).toBe('christmas');
    expect(document.documentElement.dataset.festival).toBe('christmas');
  });

  it('checkout: Christmas colours and band, but no festive motion switch (data-festival stays off)', () => {
    mockPath = '/checkout';
    render(wrap(theme('christmas'), <ChristmasPageBand />));
    expect(screen.getByTestId('christmas-band')).toBeInTheDocument();
    expect(document.documentElement.dataset.festivalStyle).toBe('christmas');
    expect(document.documentElement.dataset.festival).toBeUndefined();
  });

  it('checkout stays plain for every other festival', () => {
    mockPath = '/checkout';
    render(wrap(theme('blackfriday'), <ChristmasPageBand />));
    expect(screen.queryByTestId('christmas-band')).toBeNull();
    expect(document.documentElement.dataset.festivalStyle).toBeUndefined();
  });

  it('switched off or ended → no band and no html attribute: the site is back to normal', () => {
    mockPath = '/cart';
    const { unmount } = render(wrap(null, <ChristmasPageBand />));
    expect(screen.queryByTestId('christmas-band')).toBeNull();
    expect(document.documentElement.dataset.festivalStyle).toBeUndefined();
    unmount();
    render(wrap(theme('christmas', { endsAt: new Date(Date.now() - 1000).toISOString() }), <ChristmasPageBand />));
    expect(screen.queryByTestId('christmas-band')).toBeNull();
    expect(document.documentElement.dataset.festivalStyle).toBeUndefined();
  });

  it('home page: the hero holds the only countdown; other pages keep the countdown bar', () => {
    mockPath = '/';
    const { unmount } = render(wrap(theme('christmas'), <FestivalCountdown />));
    expect(screen.queryByTestId('festival-countdown')).toBeNull();
    unmount();
    mockPath = '/products';
    render(wrap(theme('christmas'), <FestivalCountdown />));
    expect(screen.getByTestId('festival-countdown')).toBeInTheDocument();
  });

  // Live bug 2026-12-01: Vercel re-renders the ISR home page as '/index'. The server
  // then drew the bar, the browser (at '/') did not, and React left the server's bar
  // orphaned and frozen at "--:--:--".
  it("Vercel's ISR '/index' render of home draws no bar either, so it hydrates cleanly at '/'", () => {
    mockPath = '/index';
    const html: string = renderToString(wrap(theme('christmas'), <FestivalCountdown />));
    expect(html).not.toContain('festival-countdown');
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    const errors: unknown[] = [];
    mockPath = '/';
    act(() => { hydrateRoot(host, wrap(theme('christmas'), <FestivalCountdown />), { onRecoverableError: (e: unknown) => errors.push(e) }); });
    expect(errors).toEqual([]);
    expect(host.querySelector('[data-testid="festival-countdown"]')).toBeNull();
    host.remove();
  });

  it('on other pages the bar ticks: the time fills in after mount and counts down', () => {
    jest.useFakeTimers();
    try {
      mockPath = '/products/some-part';
      render(wrap(theme('christmas', { endsAt: new Date(Date.now() + 3 * 3600_000).toISOString() }), <FestivalCountdown />));
      const time = () => screen.getByTestId('festival-countdown').querySelector('.fx-countdown-time')!.textContent;
      expect(time()).toMatch(/^0[23]:\d\d:\d\d$/);
      const before = time();
      act(() => { jest.advanceTimersByTime(2000); });
      expect(time()).not.toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });

  it('Black Friday home page keeps its countdown bar', () => {
    mockPath = '/';
    render(wrap(theme('blackfriday'), <FestivalCountdown />));
    expect(screen.getByTestId('festival-countdown')).toBeInTheDocument();
  });

  it('offer tiles sit first, carry icons, and the ₹0 tile never says "free"', () => {
    render(wrap(theme('christmas'), <StoreHome data={baseData} freeDelivery />));
    const tiles = screen.getByTestId('festive-offers');
    expect(tiles).toHaveTextContent(/₹0 shipping & packing/);
    expect(tiles).toHaveTextContent(/No delivery charges on Christmas orders/);
    expect(tiles).toHaveTextContent(/Make it Christmas-ready/);
    expect(tiles.textContent).not.toMatch(/free/i);
    expect(tiles.querySelectorAll('svg.bfo-ico').length).toBe(3);
  });

  it('the ₹0 tile is only there while the server says fees are waived', () => {
    render(wrap(theme('christmas'), <StoreHome data={baseData} freeDelivery={false} />));
    expect(screen.getByTestId('festive-offers')).not.toHaveTextContent(/₹0 shipping/);
  });
});

describe('Santa gift popup (owner design 376)', () => {
  const fmt = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const rows = [
    { label: 'Shipping & fees waived', amount: 8518.66, total: false, struck: true },
    { label: 'Discount', amount: 9000, total: false },
    { label: 'Total savings', amount: 17518.66, total: true },
  ];

  it('shows the server rows as given: waived fees struck through, discount, and the exact total', () => {
    render(<SantaGiftCelebration rows={rows} note="Every delivery fee is ₹0 on this order." format={fmt} onClose={jest.fn()} reduced />);
    const dlg = screen.getByTestId('santa-gift');
    expect(within(dlg).getByRole('heading', { name: 'Santa gave you a gift!' })).toBeInTheDocument();
    const waived = within(dlg).getByText('₹8,518.66');
    expect(waived).toHaveClass('line-through');
    expect(within(dlg).getByText('₹9,000.00')).not.toHaveClass('line-through');
    expect(dlg).toHaveTextContent(/You saved\s*₹17,518.66/);
    expect(dlg).toHaveTextContent('Every delivery fee is ₹0 on this order.');
    // Artwork is decorative.
    dlg.querySelectorAll('img').forEach((img) => expect(img).toHaveAttribute('alt', ''));
    expect(within(dlg).getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });

  it('one close × only: no sparkle that turns into a second × beside the Discount row', () => {
    render(<SantaGiftCelebration rows={rows} format={fmt} onClose={jest.fn()} reduced={false} />);
    const dlg = screen.getByTestId('santa-gift');
    expect(within(dlg).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    // The pill's "+" sparkle rotated 45° and read as a stray ×.
    expect(dlg.querySelector('.xg-pill-star')).toBeNull();
    expect(dlg.querySelector('style')?.textContent).not.toContain('xg-pill-star');
  });

  it('the count-up is display only: readers get the total at once, and the number lands on exactly the server figure', () => {
    jest.useFakeTimers();
    let now = 0;
    const raf: FrameRequestCallback[] = [];
    const perf = jest.spyOn(performance, 'now').mockImplementation(() => now);
    const req = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { raf.push(cb); return raf.length; });
    render(<SantaGiftCelebration rows={rows} format={fmt} onClose={jest.fn()} reduced={false} />);
    const dlg = screen.getByTestId('santa-gift');
    expect(dlg).toHaveTextContent(/You saved\s*₹17,518.66/); // screen-reader copy, from the start
    const shown = () => dlg.querySelector('dd span[aria-hidden]')?.textContent;
    expect(shown()).toBe('₹0.00');
    act(() => { now = 500; raf.shift()?.(now); });
    expect(shown()).not.toBe('₹17,518.66');
    act(() => { now = 2000; while (raf.length) raf.shift()?.(now); });
    expect(shown()).toBe('₹17,518.66');
    perf.mockRestore();
    req.mockRestore();
    jest.useRealTimers();
  });

  it('a coupon-only gift has just the total', () => {
    render(<SantaGiftCelebration rows={[{ label: 'You saved', amount: 450, total: true }]} format={fmt} onClose={jest.fn()} reduced />);
    const dlg = screen.getByTestId('santa-gift');
    expect(dlg).toHaveTextContent(/You saved\s*₹450.00/);
    expect(dlg).not.toHaveTextContent('Discount');
  });
});
