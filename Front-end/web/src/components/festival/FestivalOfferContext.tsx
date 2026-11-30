'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  applyFestivalOffer,
  festivalPriceRange,
  isOfferLive,
  msUntilOfferBoundary,
  type FestivalOfferResult,
  type FestivalOfferSetting,
  type FestivalRange,
  type FestivalRangeProduct,
  type PublicFestivalOffer,
} from '@/lib/festival/festivalOffer';

interface OfferState { offer: PublicFestivalOffer | null; live: boolean }

const OfferContext = createContext<OfferState>({ offer: null, live: false });

/** setTimeout's ceiling (~24.8 days); longer waits just re-arm. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Holds the festival price-offer switch for the storefront (display only).
 *
 * `initialLive` comes from the server render so the first client render matches the
 * HTML. After mount it is re-checked on the visitor's clock and a timer flips it at the
 * start/end time, so a cached page stops showing the offer price exactly when the
 * checkout stops charging it.
 */
export function FestivalOfferProvider({
  offer,
  initialLive,
  children,
}: {
  offer: PublicFestivalOffer | null;
  initialLive: boolean;
  children: ReactNode;
}) {
  const [live, setLive] = useState(initialLive);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      setLive(isOfferLive(offer));
      const wait = msUntilOfferBoundary(offer);
      if (wait !== null) timer = setTimeout(tick, Math.min(wait + 50, MAX_TIMER_MS));
    };
    tick();
    return () => clearTimeout(timer);
  }, [offer]);

  return <OfferContext.Provider value={{ offer, live }}>{children}</OfferContext.Provider>;
}

/**
 * Business (B2B) accounts get no website offers (owner 2026-11-30), so for them the
 * festival offer is OFF on every product card, buy box and cart — the same prices
 * the server charges them. Mounted inside AuthProvider (the offer provider sits
 * outside it). The first render has no user yet, matching the cached HTML, so
 * there is no hydration mismatch; the switch happens after sign-in resolves.
 */
export function HideOffersForBusiness({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const parent = useContext(OfferContext);
  if (user?.accountType !== 'enterprise') return <>{children}</>;
  return <OfferContext.Provider value={{ offer: parent.offer, live: false }}>{children}</OfferContext.Provider>;
}

/** The live offer, or null. */
export function useFestivalOffer(): PublicFestivalOffer | null {
  const { offer, live } = useContext(OfferContext);
  return live && offer ? offer : null;
}

/**
 * The Diwali offer for ONE unit at this selling price, or null (offer off). Display
 * only — cart/checkout show the server quote instead. The M.R.P. plays no part: the
 * offer stacks on top of whatever the product currently sells for.
 */
export function useFestivalOfferPrice(
  price: number | null | undefined,
  setting?: FestivalOfferSetting | null,
): FestivalOfferResult | null {
  const offer = useFestivalOffer();
  if (!offer || typeof price !== 'number') return null;
  return applyFestivalOffer({ unitPrice: price, setting }, offer.tiers, offer.code);
}

/**
 * The Diwali price range of a product across its models, each priced with its OWN
 * setting (see festivalPriceRange). Null while the offer is off — callers then show
 * the normal range.
 */
export function useFestivalPriceRange(product: FestivalRangeProduct | null | undefined): FestivalRange | null {
  const offer = useFestivalOffer();
  if (!offer || !product) return null;
  return festivalPriceRange(product, offer.tiers, offer.code);
}
