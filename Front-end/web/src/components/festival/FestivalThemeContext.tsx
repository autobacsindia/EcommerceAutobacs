'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  isFestivalLive,
  isCalmFestiveRoute,
  isFestiveRoute,
  isStaffPanelRoute,
  msUntilNextBoundary,
  themeAt,
  type PublicFestivalTheme,
} from '@/lib/festival/festivalTheme';
import { offerCountdownEnd, type CountdownOffer } from '@/lib/festival/offerCountdown';
import { FESTIVAL_THEMES, getThemeTokens, hasCalmChrome, type FestivalThemeTokens } from '@/lib/festival/themes';

interface FestivalState {
  theme: PublicFestivalTheme | null;
  tokens: FestivalThemeTokens | null;
  /** Inside its date window AND on a route that may be decorated. */
  live: boolean;
  /** Inside its date window AND on a route with a sparkle trail (festive routes + staff panels). */
  trailLive: boolean;
  /** Inside its date window, on ANY route (the cart and checkout name the offer too). */
  windowLive: boolean;
  /** Header/page colours: every decorated route, plus checkout for Christmas (calm: no motion). */
  chromeLive: boolean;
  /** When the running OFFER ends (ms), or null: what the countdowns count to. */
  countdownEnd: number | null;
}

const FestivalContext = createContext<FestivalState>({ theme: null, tokens: null, live: false, trailLive: false, windowLive: false, chromeLive: false, countdownEnd: null });

/** setTimeout's ceiling (~24.8 days); longer waits just re-arm. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Holds the festival switch for the whole storefront.
 *
 * `initialLive` comes from the server render so the first client render matches
 * the HTML (no hydration mismatch, and the toran's space is already in the SSR
 * markup). After mount it is re-checked on the visitor's clock and a timer flips
 * it at the start/end time — so a page cached before the end date still switches
 * itself off on time, with no deploy. A queued theme (Christmas → New Year) is
 * swapped in the same way, on an open page, the moment it starts.
 */
export function FestivalThemeProvider({
  theme: served,
  initialLive,
  countdownOffer = null,
  children,
}: {
  theme: PublicFestivalTheme | null;
  initialLive: boolean;
  /** The offer running right now (server), for the countdown; none = no countdown. */
  countdownOffer?: CountdownOffer | null;
  children: ReactNode;
}) {
  const [live, setLive] = useState(initialLive);
  const [theme, setTheme] = useState(served);
  // Read once here rather than in every consumer: a badge on every product
  // tile then costs a context read, not a router subscription each.
  const pathname = usePathname();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = themeAt(served);
      setTheme(current);
      setLive(isFestivalLive(current));
      const wait = msUntilNextBoundary(current);
      if (wait !== null) timer = setTimeout(tick, Math.min(wait + 50, MAX_TIMER_MS));
    };
    tick();
    return () => clearTimeout(timer);
  }, [served]);

  const tokens = getThemeTokens(theme?.themeKey);
  const active = live && !!tokens && isFestiveRoute(pathname);
  const trailActive = active || (live && !!tokens && isStaffPanelRoute(pathname));
  const chromeActive = active || (live && !!tokens && hasCalmChrome(tokens) && isCalmFestiveRoute(pathname));

  // Page-wide accents (rangoli behind headings) hang off <html data-festival>.
  // Set after hydration and purely decorative: it adds a background, never size.
  // `data-festival` (cursor, motion) only on decorated routes; checkout's calm
  // Christmas chrome gets the style attribute alone.
  useEffect(() => {
    const root = document.documentElement;
    if (!chromeActive || !tokens) return;
    if (active) root.dataset.festival = tokens.key;
    root.dataset.festivalStyle = tokens.style;
    root.style.setProperty('--fx-primary', tokens.colors.primary);
    root.style.setProperty('--fx-accent', tokens.colors.accent);
    return () => {
      delete root.dataset.festival;
      delete root.dataset.festivalStyle;
      root.style.removeProperty('--fx-primary');
      root.style.removeProperty('--fx-accent');
    };
  }, [active, chromeActive, tokens]);

  return (
    <FestivalContext.Provider value={{ theme, tokens, live: active, trailLive: trailActive, windowLive: live && !!tokens, chromeLive: chromeActive, countdownEnd: offerCountdownEnd(countdownOffer, theme) }}>
      {children}
    </FestivalContext.Provider>
  );
}

/**
 * The active festival for THIS page, or null. Null on admin/team, sign-in and the
 * checkout/payment path, and whenever the theme is off or outside its window.
 */
export function useFestival(): { theme: PublicFestivalTheme; tokens: FestivalThemeTokens } | null {
  const { theme, tokens, live } = useContext(FestivalContext);
  if (!live || !theme || !tokens) return null;
  return { theme, tokens };
}

/** Milliseconds left on the running offer (null before mount), or `end: null` for no countdown. */
export function useOfferCountdown(): { end: number | null; left: number | null } {
  const { countdownEnd: end } = useContext(FestivalContext);
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (end === null) return;
    const tick = () => setLeft(end - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [end]);
  // The offer is over: nothing left to count, whatever the theme is doing.
  return { end: left !== null && left <= 0 ? null : end, left };
}

/**
 * How price lines name the extra festival price offer ("🪔 Diwali offer −3%",
 * "🏷️ Black Friday offer −3%"). Follows the festival in its date window on every
 * route — the cart and checkout too, where the decoration itself is off — and
 * falls back to the Diwali words when no theme is running (the offer has its own
 * switch and may outlast the decoration). Words only; never a number.
 */
export function useFestivalOfferLabel(): { icon: string; name: string; before: string } {
  const { tokens, windowLive } = useContext(FestivalContext);
  const t = windowLive && tokens ? tokens : FESTIVAL_THEMES.diwali;
  return { icon: t.icons.lamp, name: t.copy.offerName, before: t.copy.offerBefore };
}

/**
 * The festival in its date window on ANY route (cart and checkout included), or
 * null — for words and the "offer applied" celebration's look, never for money.
 */
export function useFestivalWindowTokens(): FestivalThemeTokens | null {
  const { tokens, windowLive } = useContext(FestivalContext);
  return windowLive && tokens ? tokens : null;
}

/** The theme tokens if THIS page has a sparkle trail, or null. */
export function useFestivalTrail(): FestivalThemeTokens | null {
  const { tokens, trailLive } = useContext(FestivalContext);
  return trailLive ? tokens : null;
}

/**
 * The theme tokens for the page CHROME (header colours, garland), or null: every
 * decorated route, plus checkout while Christmas or New Year runs. Looks only — no offers,
 * no motion, never money.
 */
export function useFestivalChrome(): FestivalThemeTokens | null {
  const { tokens, chromeLive } = useContext(FestivalContext);
  return chromeLive ? tokens : null;
}
