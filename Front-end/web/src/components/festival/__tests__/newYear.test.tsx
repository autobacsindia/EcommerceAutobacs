/**
 * New Year 2027 (owner, 2026-12-31): takes over from Christmas at midnight by itself and
 * keeps the same ₹0-delivery-fee sale event to 10 January. Pins the hand-over on an open
 * page, the end date, and that no Christmas piece or invented promise is left behind.
 */
import { act, render, screen } from '@testing-library/react';
import { FestivalThemeProvider, useFestival } from '@/components/festival/FestivalThemeContext';
import ChristmasPageBand from '@/components/festival/ChristmasPageBand';
import { isFestivalLive, msUntilNextBoundary, themeAt, type PublicFestivalTheme } from '@/lib/festival/festivalTheme';
import { FESTIVAL_THEMES, hasCalmChrome, isSaleEventTheme, saleEventName } from '@/lib/festival/themes';

let mockPath = '/';
jest.mock('next/navigation', () => ({ usePathname: () => mockPath }));

const MIDNIGHT = Date.parse('2026-12-31T18:30:00.000Z'); // 1 Jan 2027, 12:00 AM IST
const END = Date.parse('2027-01-10T18:29:00.000Z');
const served: PublicFestivalTheme = {
  themeKey: 'christmas', startsAt: null, endsAt: new Date(MIDNIGHT).toISOString(), live: true,
  next: { themeKey: 'newyear', startsAt: new Date(MIDNIGHT).toISOString(), endsAt: new Date(END).toISOString() },
};
function Probe() {
  const f = useFestival();
  return <p data-testid="probe">{f?.tokens.style ?? 'none'}</p>;
}

describe('themeAt', () => {
  it('keeps the first theme until the queued one starts, then swaps', () => {
    expect(themeAt(served, MIDNIGHT - 1)).toBe(served);
    expect(themeAt(served, MIDNIGHT)).toMatchObject({ themeKey: 'newyear', live: true });
    expect(themeAt(null, MIDNIGHT)).toBeNull();
  });
  it('is live without a gap from 11:59:59 PM to 10 January, then off', () => {
    expect(isFestivalLive(themeAt(served, MIDNIGHT - 1), MIDNIGHT - 1)).toBe(true);
    expect(isFestivalLive(themeAt(served, MIDNIGHT), MIDNIGHT)).toBe(true);
    expect(isFestivalLive(themeAt(served, END), END)).toBe(false);
    expect(msUntilNextBoundary(served, MIDNIGHT - 5000)).toBe(5000);
  });
});

describe('an open page', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(MIDNIGHT - 60_000); });
  afterEach(() => { jest.useRealTimers(); mockPath = '/'; });

  it('changes from Christmas to New Year at midnight with no reload', () => {
    render(<FestivalThemeProvider theme={served} initialLive><Probe /><ChristmasPageBand /></FestivalThemeProvider>);
    expect(screen.getByTestId('probe')).toHaveTextContent('christmas');
    expect(screen.getByTestId('christmas-band')).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(62_000); });
    expect(screen.getByTestId('probe')).toHaveTextContent('newyear');
    expect(screen.queryByTestId('christmas-band')).toBeNull();
    expect(screen.getByTestId('newyear-band')).toHaveTextContent('Happy New Year');
    expect(document.documentElement.dataset.festivalStyle).toBe('newyear');
  });
});

describe('New Year tokens', () => {
  const t = FESTIVAL_THEMES.newyear;
  it('runs the sale event, so the ₹0 delivery offer keeps going', () => {
    expect(isSaleEventTheme(t)).toBe(true);
    expect(hasCalmChrome(t)).toBe(true);
    expect(saleEventName('newyear')).toBe('New Year');
    const names = (k: string) => (FESTIVAL_THEMES[k].perks ?? []).map((p) => p.text).sort();
    expect(names('newyear')).toEqual(names('christmas'));
  });
  it('words have no invented percentage, no "free", and nothing left from Christmas', () => {
    const words = JSON.stringify({ ...t, colors: null });
    expect(words).not.toMatch(/\d+\s*%/);
    expect(words).not.toMatch(/\bfree\b(?!Delivery)/i);
    expect(words).not.toMatch(/christmas|santa|🎄/i);
  });
});
