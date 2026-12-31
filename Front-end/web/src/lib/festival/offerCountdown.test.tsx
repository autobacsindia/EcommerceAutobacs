import { act, render, screen } from '@testing-library/react';
import FestivalCountdown from '@/components/festival/FestivalCountdown';
import { FestivalThemeProvider } from '@/components/festival/FestivalThemeContext';
import type { PublicFestivalTheme } from './festivalTheme';
import { offerCountdownEnd, pickCountdownOffer, type CountdownOffer } from './offerCountdown';

jest.mock('next/navigation', () => ({ usePathname: () => '/products' }));

// The live setup on 31 Dec 2026: Christmas until midnight, New Year queued, ₹0 delivery to 10 Jan.
const CHRISTMAS_END = '2026-12-31T18:29:00.000Z';
const MIDNIGHT = '2026-12-31T18:30:00.000Z';
const OFFER_END = '2027-01-10T18:29:00.000Z';
const NOW = Date.parse('2026-12-31T11:37:00.000Z');
const delivery = (endsAt: string | null): CountdownOffer => ({ endsAt, needsSaleTheme: true });
const christmas = (over: Partial<PublicFestivalTheme> = {}): PublicFestivalTheme => ({
  themeKey: 'christmas', startsAt: null, endsAt: CHRISTMAS_END, live: true, ...over,
});
const newYearNext = { themeKey: 'newyear', startsAt: MIDNIGHT, endsAt: '2027-01-20T18:29:00.000Z' };

describe('offerCountdownEnd', () => {
  it('counts to the offer end, not the theme end (owner, 31 Dec 2026)', () => {
    expect(offerCountdownEnd(delivery(OFFER_END), christmas({ next: newYearNext }))).toBe(Date.parse(OFFER_END));
    expect(offerCountdownEnd(delivery(OFFER_END), christmas({ endsAt: null }))).toBe(Date.parse(OFFER_END));
  });
  it('an offer ending before the theme wins too', () => {
    expect(offerCountdownEnd(delivery('2026-12-30T18:29:00.000Z'), christmas())).toBe(Date.parse('2026-12-30T18:29:00.000Z'));
  });
  it('never promises ₹0 delivery past the last sale theme: checkout stops it there', () => {
    expect(offerCountdownEnd(delivery(OFFER_END), christmas())).toBe(Date.parse(CHRISTMAS_END));
    expect(offerCountdownEnd(delivery(OFFER_END), christmas({ next: { ...newYearNext, themeKey: 'diwali' } }))).toBe(Date.parse(CHRISTMAS_END));
    expect(offerCountdownEnd(delivery(OFFER_END), christmas({ next: { ...newYearNext, startsAt: '2027-01-02T18:30:00.000Z' } }))).toBe(Date.parse(CHRISTMAS_END));
  });
  it('the % price offer does not depend on the theme', () => {
    expect(offerCountdownEnd({ endsAt: OFFER_END, needsSaleTheme: false }, christmas())).toBe(Date.parse(OFFER_END));
  });
  it('no offer, no end date or no sale theme: no countdown', () => {
    expect(offerCountdownEnd(null, christmas())).toBeNull();
    expect(offerCountdownEnd(delivery(null), christmas({ endsAt: null }))).toBeNull();
    expect(offerCountdownEnd(delivery(null), christmas())).toBeNull();
    expect(offerCountdownEnd(delivery(OFFER_END), null)).toBeNull();
    expect(offerCountdownEnd(delivery(OFFER_END), christmas({ themeKey: 'diwali' }))).toBeNull();
  });
});

describe('pickCountdownOffer', () => {
  const price = { code: 'x', startsAt: null, endsAt: '2099-01-01T00:00:00.000Z', live: true, waiveDeliveryFees: false, tiers: [] };
  it('₹0 delivery first, then a running % offer, else nothing', () => {
    expect(pickCountdownOffer({ endsAt: OFFER_END }, price)).toEqual(delivery(OFFER_END));
    expect(pickCountdownOffer(null, price)).toEqual({ endsAt: price.endsAt, needsSaleTheme: false });
    expect(pickCountdownOffer(null, { ...price, endsAt: '2020-01-01T00:00:00.000Z' })).toBeNull();
    expect(pickCountdownOffer(null, null)).toBeNull();
  });
});

describe('the countdown on the page', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(NOW); });
  afterEach(() => { jest.useRealTimers(); });
  const show = (theme: PublicFestivalTheme, offer: CountdownOffer) =>
    render(<FestivalThemeProvider theme={theme} initialLive countdownOffer={offer}><FestivalCountdown /></FestivalThemeProvider>);

  it('shows the days to 10 January, and keeps the same end when New Year takes over', () => {
    show(christmas({ next: newYearNext }), delivery(OFFER_END));
    expect(screen.getByTestId('festival-countdown')).toHaveTextContent('Christmas deals end in10d 06:52:00');
    act(() => { jest.advanceTimersByTime(Date.parse(MIDNIGHT) - NOW + 1000); });
    expect(screen.getByTestId('festival-countdown')).toHaveTextContent(/New Year offers end in9d 23:58:5\d/);
  });
  it('disappears when the offer ends, though the theme stays on', () => {
    show(christmas(), delivery(new Date(NOW + 3000).toISOString()));
    expect(screen.getByTestId('festival-countdown')).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(screen.queryByTestId('festival-countdown')).toBeNull();
  });
});
