/**
 * The four Christmas animations (owner picked 1, 2, 3, 8 — 2026-12-01). Pins:
 *  - gating: each one is OFF when the theme is off, when the festival is not
 *    Christmas, and under reduced motion (the scratch card degrades to plain
 *    buttons instead, and is never on checkout);
 *  - truck arrival: once per visit; sleigh: once per order, never on reload;
 *  - gift flight: only on the cart's SUCCESS event, never on a refused add;
 *  - scratch card: never a gate (Skip / Tap to reveal), and it never touches money.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FestivalThemeProvider } from '../FestivalThemeContext';
import FestivalEffects from '../FestivalEffects';
import OrderCelebration from '../OrderCelebration';
import TruckArrivalLoader from '../christmas/TruckArrivalLoader';
import { clearedFraction } from '../christmas/ScratchCard';
import { resetEngineForTests } from '../loadEngine';
import DeliveryFeeBreakdown from '@/components/checkout/DeliveryFeeBreakdown';
import type { DeliveryFeesQuote } from '@/hooks/useCheckoutQuote';
import { emitCartAddIntent, emitCartAddSuccess } from '@/lib/festival/events';
import { claimOnce, hasOnce, markOnce, SCRATCH_REVEALED_KEY, TRUCK_ARRIVAL_KEY } from '@/lib/festival/christmasOnce';
import type { PublicFestivalTheme } from '@/lib/festival/festivalTheme';

let mockPath = '/';
jest.mock('next/navigation', () => ({ usePathname: () => mockPath, useRouter: () => ({ push: jest.fn() }) }));

const mockGet = jest.fn();
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a) } }));

const engine = {
  burst: jest.fn(), sparkle: jest.fn(), trail: jest.fn(), flyToCart: jest.fn(() => Promise.resolve()),
  popBadge: jest.fn(), bounceBadge: jest.fn(), fireworks: jest.fn(), destroy: jest.fn(),
};
const mockCreateEngine = jest.fn(() => engine);
jest.mock('../effects/engine', () => ({
  createEngine: (...a: unknown[]) => mockCreateEngine(...(a as [])),
  computeQuality: () => 1,
}));

function setReducedMotion(on: boolean) {
  window.matchMedia = jest.fn().mockImplementation((q: string) => ({
    matches: on && q.includes('reduce'), media: q, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(),
  }));
}

const HOUR = 3600_000;
const liveTheme = (themeKey = 'christmas'): PublicFestivalTheme => ({
  themeKey, startsAt: new Date(Date.now() - HOUR).toISOString(), endsAt: new Date(Date.now() + HOUR).toISOString(), live: true,
});
const withTheme = (ui: React.ReactNode, theme: PublicFestivalTheme | null = liveTheme()) =>
  render(<FestivalThemeProvider theme={theme} initialLive={!!theme}>{ui}</FestivalThemeProvider>);
const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });

let getContextSpy: jest.SpyInstance;
beforeEach(() => {
  mockPath = '/';
  sessionStorage.clear();
  jest.clearAllMocks();
  resetEngineForTests();
  setReducedMotion(false);
  // jsdom has no canvas: the scratch card must fall back to its buttons.
  getContextSpy = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => getContextSpy.mockRestore());

describe('christmasOnce', () => {
  it('claims a key exactly once per visit', () => {
    expect(claimOnce('k')).toBe(true);
    expect(claimOnce('k')).toBe(false);
    expect(hasOnce('k')).toBe(true);
  });

  it('storage blocked → never claims (skip rather than replay) and never throws', () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      expect(claimOnce('k2')).toBe(false);
      expect(hasOnce('k2')).toBe(false);
      expect(() => markOnce('k2')).not.toThrow();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
});

describe("1 · Santa's truck drives in (home hero)", () => {
  it('plays once while Christmas is live', async () => {
    withTheme(<TruckArrivalLoader />);
    expect(await screen.findByTestId('xmas-truck-arrival')).toBeInTheDocument();
    expect(sessionStorage.getItem(TRUCK_ARRIVAL_KEY)).toBe('1');
  });

  it('does not play again on the next visit to the home page (same session)', async () => {
    sessionStorage.setItem(TRUCK_ARRIVAL_KEY, '1');
    withTheme(<TruckArrivalLoader />);
    await flush();
    expect(screen.queryByTestId('xmas-truck-arrival')).toBeNull();
  });

  it.each([
    ['theme off', null],
    ['another festival', liveTheme('diwali')],
  ])('off when %s', async (_l, theme) => {
    withTheme(<TruckArrivalLoader />, theme);
    await flush();
    expect(screen.queryByTestId('xmas-truck-arrival')).toBeNull();
    expect(sessionStorage.getItem(TRUCK_ARRIVAL_KEY)).toBeNull();
  });

  it('off under reduced motion, and does not use up the visit', async () => {
    setReducedMotion(true);
    withTheme(<TruckArrivalLoader />);
    await flush();
    expect(screen.queryByTestId('xmas-truck-arrival')).toBeNull();
    expect(sessionStorage.getItem(TRUCK_ARRIVAL_KEY)).toBeNull();
  });
});

describe('2 · gift box flies into the cart', () => {
  const tap = () => {
    const ev = new Event('pointerdown', { bubbles: true }) as PointerEvent;
    Object.assign(ev, { clientX: 100, clientY: 200 });
    document.body.dispatchEvent(ev);
  };

  it('flies the gift only after the server confirms the add', async () => {
    withTheme(<FestivalEffects />);
    act(() => { tap(); emitCartAddIntent(); });
    await flush();
    expect(engine.flyToCart).not.toHaveBeenCalled(); // the tap alone flies nothing
    act(() => { emitCartAddSuccess(); });
    await waitFor(() => expect(engine.flyToCart).toHaveBeenCalledWith(100, 200, { gift: true }));
    expect(engine.burst).toHaveBeenCalledWith(100, 200);
  });

  it('a refused add (no success event) flies nothing', async () => {
    withTheme(<FestivalEffects />);
    act(() => { tap(); emitCartAddIntent(); });
    await flush();
    expect(engine.flyToCart).not.toHaveBeenCalled();
    expect(engine.burst).not.toHaveBeenCalled();
  });

  it('one add → one gift, even if a stray success event repeats', async () => {
    withTheme(<FestivalEffects />);
    act(() => { tap(); emitCartAddIntent(); emitCartAddSuccess(); emitCartAddSuccess(); });
    await waitFor(() => expect(engine.flyToCart).toHaveBeenCalledTimes(1));
  });

  it('a programmatic add (no tap) gets no gift', async () => {
    withTheme(<FestivalEffects />);
    act(() => { emitCartAddIntent(); emitCartAddSuccess(); });
    await flush();
    expect(engine.flyToCart).not.toHaveBeenCalled();
  });

  it('other festivals keep their lamp on the tap (unchanged)', async () => {
    withTheme(<FestivalEffects />, liveTheme('diwali'));
    act(() => { tap(); emitCartAddIntent(); });
    await waitFor(() => expect(engine.flyToCart).toHaveBeenCalledWith(100, 200));
  });

  it('off under reduced motion and when the theme is off', async () => {
    setReducedMotion(true);
    const { unmount } = withTheme(<FestivalEffects />);
    act(() => { tap(); emitCartAddIntent(); emitCartAddSuccess(); });
    await flush();
    unmount();
    setReducedMotion(false);
    withTheme(<FestivalEffects />, null);
    act(() => { tap(); emitCartAddIntent(); emitCartAddSuccess(); });
    await flush();
    expect(mockCreateEngine).not.toHaveBeenCalled();
    expect(engine.flyToCart).not.toHaveBeenCalled();
  });
});

const fees = (offer: Partial<DeliveryFeesQuote['offer']> = {}): DeliveryFeesQuote => ({
  needsPin: false, pin: '500001', place: null, distanceKm: null, origin: 'Delhi', remote: false,
  mode: 'courier', chargedKg: 2, estimated: false, gstOnFees: 18,
  lines: [{ code: 'shipping', label: 'Shipping fee', amount: 640 }],
  total: 640,
  offer: { code: 'christmas', available: true, requested: false, applied: false, saving: 0, error: null, ...offer },
});

describe('3 · scratch card in the cart', () => {
  const applyButton = () => screen.queryByRole('button', { name: /apply christmas offer/i });
  const renderCart = (theme: PublicFestivalTheme | null = liveTheme(), props: Partial<React.ComponentProps<typeof DeliveryFeeBreakdown>> = {}) => {
    const onRequestChange = jest.fn();
    withTheme(
      <DeliveryFeeBreakdown fees={fees()} requested={false} onRequestChange={onRequestChange} reducedMotionOverride christmasScratch {...props} />,
      theme,
    );
    return onRequestChange;
  };

  beforeEach(() => { mockPath = '/cart'; });

  it('shows the card in front of Apply; Skip goes straight to Apply and never applies anything itself', async () => {
    const onRequestChange = renderCart();
    expect(await screen.findByTestId('xmas-scratch-card')).toBeInTheDocument();
    expect(applyButton()).toBeNull();
    fireEvent.click(screen.getByTestId('xmas-scratch-skip'));
    expect(applyButton()).toBeInTheDocument();
    expect(onRequestChange).not.toHaveBeenCalled(); // the card never asks for the offer
    expect(sessionStorage.getItem(SCRATCH_REVEALED_KEY)).toBe('1');
    fireEvent.click(applyButton()!);
    expect(onRequestChange).toHaveBeenCalledWith(true); // only the real button does
  });

  it('"Tap to reveal" (keyboard / no canvas) shows the prize, then the Apply button', async () => {
    renderCart();
    fireEvent.click(await screen.findByTestId('xmas-scratch-reveal'));
    expect(screen.getByTestId('xmas-scratch-card')).toHaveTextContent('tap Apply to claim it');
    await waitFor(() => expect(applyButton()).toBeInTheDocument(), { timeout: 2000 });
  });

  it('already scratched this visit → plain Apply button', () => {
    sessionStorage.setItem(SCRATCH_REVEALED_KEY, '1');
    renderCart();
    expect(screen.queryByTestId('xmas-scratch-card')).toBeNull();
    expect(screen.queryByTestId('xmas-scratch-fallback')).toBeNull();
    expect(applyButton()).toBeInTheDocument();
  });

  it('chunk still loading → a plain card whose buttons already reach Apply', () => {
    renderCart();
    // Synchronously, before the lazy chunk resolves.
    const fallback = screen.getByTestId('xmas-scratch-fallback');
    fireEvent.click(fallback.querySelector('button')!);
    expect(applyButton()).toBeInTheDocument();
  });

  it.each([
    ['theme off', null, '/cart', true],
    ['another festival', liveTheme('blackfriday'), '/cart', true],
    ['checkout (colours only there)', liveTheme(), '/checkout', true],
    ['not asked for (checkout summary)', liveTheme(), '/cart', false],
  ])('no card: %s', async (_l, theme, path, scratch) => {
    mockPath = path as string;
    renderCart(theme as PublicFestivalTheme | null, { christmasScratch: scratch as boolean });
    await flush();
    expect(screen.queryByTestId('xmas-scratch-card')).toBeNull();
    expect(screen.queryByTestId('xmas-scratch-fallback')).toBeNull();
    expect(screen.getByRole('button', { name: /apply .* offer/i })).toBeInTheDocument();
  });

  it('no card once the server has applied the offer', async () => {
    renderCart(liveTheme(), { fees: fees({ requested: true, applied: true, saving: 640 }), requested: true });
    await flush();
    expect(screen.queryByTestId('xmas-scratch-card')).toBeNull();
    expect(screen.getByTestId('offer-applied')).toBeInTheDocument();
  });

  it('clearedFraction counts transparent samples', () => {
    const data = new Uint8ClampedArray(4 * 4); // 4 pixels
    data[3] = 255; data[7] = 0; data[11] = 0; data[15] = 255;
    expect(clearedFraction(data, 1)).toBe(0.5);
    expect(clearedFraction(new Uint8ClampedArray(0))).toBe(0);
  });
});

describe('4 · thank-you sleigh (order success)', () => {
  beforeEach(() => { mockPath = '/order/o1/success'; });

  it('flies once for a paid Christmas order — not again on reload', async () => {
    const first = withTheme(<OrderCelebration orderId="o1" paymentStatus="paid" orderStatus="processing" />);
    expect(await screen.findByTestId('xmas-sleigh')).toBeInTheDocument();
    expect(engine.fireworks).not.toHaveBeenCalled(); // the sleigh replaces fireworks
    first.unmount();
    withTheme(<OrderCelebration orderId="o1" paymentStatus="paid" orderStatus="processing" />);
    await flush();
    expect(screen.queryByTestId('xmas-sleigh')).toBeNull();
  });

  it('a different order flies its own sleigh', async () => {
    sessionStorage.setItem('festival_celebrated_o1', '1');
    withTheme(<OrderCelebration orderId="o2" paymentStatus="paid" orderStatus="processing" />);
    expect(await screen.findByTestId('xmas-sleigh')).toBeInTheDocument();
  });

  it('never for an unpaid order', async () => {
    withTheme(<OrderCelebration orderId="o3" paymentStatus="pending" orderStatus="pending" />);
    await flush();
    expect(screen.queryByTestId('xmas-sleigh')).toBeNull();
  });

  it('reduced motion: the greeting, no sleigh', async () => {
    setReducedMotion(true);
    withTheme(<OrderCelebration orderId="o4" paymentStatus="paid" orderStatus="processing" />);
    expect(await screen.findByTestId('order-celebration')).toBeInTheDocument();
    await flush();
    expect(screen.queryByTestId('xmas-sleigh')).toBeNull();
  });

  it.each([
    ['theme off', null],
    ['another festival', liveTheme('diwali')],
  ])('no sleigh when %s', async (_l, theme) => {
    withTheme(<OrderCelebration orderId="o5" paymentStatus="paid" orderStatus="processing" />, theme);
    await flush();
    expect(screen.queryByTestId('xmas-sleigh')).toBeNull();
  });
});
