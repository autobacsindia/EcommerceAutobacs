import type { PublicFestivalOffer } from './festivalOffer';
import { isOfferLive } from './festivalOffer';
import type { PublicFestivalTheme } from './festivalTheme';
import { getThemeTokens, isSaleEventTheme } from './themes';

/** The offer customers are counting down to. The theme only decides how it looks. */
export interface CountdownOffer {
  endsAt: string | null;
  /** The ₹0-delivery offer: checkout honours it only while a sale-event theme is on. */
  needsSaleTheme: boolean;
}

/** Which running offer the countdown follows: ₹0 delivery first, then the % price offer. */
export function pickCountdownOffer(
  delivery: { endsAt: string | null } | null,
  price: PublicFestivalOffer | null,
): CountdownOffer | null {
  if (delivery) return { endsAt: delivery.endsAt, needsSaleTheme: true };
  if (price && isOfferLive(price)) return { endsAt: price.endsAt, needsSaleTheme: false };
  return null;
}

/** "Ends 11:59 PM" followed by "starts 12:00 AM" is one continuous run. */
const HANDOVER_GAP_MS = 60_000;

const isSale = (key: string) => isSaleEventTheme(getThemeTokens(key));

/** When the run of sale-event themes stops (a queued sale theme extends it). */
function saleThemesEnd(theme: PublicFestivalTheme | null): number {
  if (!theme || !isSale(theme.themeKey)) return NaN;
  const end = theme.endsAt ? Date.parse(theme.endsAt) : Infinity;
  const next = theme.next;
  if (!next) return end;
  const start = Date.parse(next.startsAt);
  if (start > end + HANDOVER_GAP_MS) return end;
  if (!isSale(next.themeKey)) return Math.min(end, start);
  return next.endsAt ? Date.parse(next.endsAt) : Infinity;
}

/**
 * The time the countdown counts to, or null for no countdown: the OFFER's end date,
 * never the theme's (owner, 2026-12-31). One limit: checkout stops waiving delivery
 * when no sale theme is on, so the countdown never promises a later time than that.
 */
export function offerCountdownEnd(offer: CountdownOffer | null, theme: PublicFestivalTheme | null): number | null {
  const offerEnd = offer?.endsAt ? Date.parse(offer.endsAt) : NaN;
  const end = offer?.needsSaleTheme ? Math.min(offerEnd, saleThemesEnd(theme)) : offerEnd;
  return Number.isFinite(end) ? end : null;
}
