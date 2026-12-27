/**
 * React Query hooks for the product-page extras. Each is DISPLAY ONLY and
 * decorative: a failed read hides its line, it never shows an error or blocks the
 * page, and none of them changes what a customer is charged.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  fetchDeliveryEstimates,
  fetchFestivalOffer,
  fetchPublicDeliveryFees,
  fetchZeroDeliveryIds,
} from '../api/productExtras';
import { getFestivalTheme } from '../rexa/api';
import { isFestivalLive } from '../rexa/rules';
import { useApp } from '../store';
import { deliveryOfferLive, idsForRequest } from './delivery';
import { msUntilOfferBoundary, offerForShopper, offerLabel } from './festivalOffer';

/** setTimeout's ceiling (~24.8 days); longer waits re-arm. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The festival price offer for THIS shopper (null for business accounts and while
 * off), and its words. Flips exactly at the start/end time on the phone's clock, the
 * same moment checkout starts/stops charging it.
 */
export function useFestivalOffer() {
  const { customer } = useApp();
  const q = useQuery({
    queryKey: ['festival-offer'],
    queryFn: ({ signal }) => fetchFestivalOffer(signal),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  // Shared with Rexa's outfit and the home banner: one request per session.
  const theme = useQuery({ queryKey: ['festival-theme'], queryFn: ({ signal }) => getFestivalTheme(signal), staleTime: 10 * 60_000, retry: 3 });

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const wait = msUntilOfferBoundary(q.data ?? null, Date.now());
    if (wait === null) return undefined;
    const t = setTimeout(() => setNow(Date.now()), Math.min(wait + 50, MAX_TIMER_MS));
    return () => clearTimeout(t);
  }, [q.data, now]);

  const offer = offerForShopper(q.data ?? null, { business: customer?.business === true, now });
  const label = offerLabel(theme.data?.themeKey ?? null, isFestivalLive(theme.data ?? null, now));
  return { offer, label };
}

/** Fee mode (charged at checkout or none) and the ₹0-delivery offer. */
export function useDeliveryFees() {
  const q = useQuery({
    queryKey: ['delivery-fees', 'public'],
    queryFn: ({ signal }) => fetchPublicDeliveryFees(signal),
    staleTime: 60_000,
    retry: 1,
  });
  const fees = q.data ?? null;
  return {
    /** Unknown counts as "shown at checkout": never promise free delivery on a failed read. */
    chargeAtCheckout: fees ? fees.chargeAtCheckout : true,
    known: !!fees,
    offerLive: deliveryOfferLive(fees),
    offerCode: fees?.offer.code || null,
  };
}

/** Delivery window per product, one request per list. */
export function useDeliveryEstimates(ids: string[]) {
  const list = useMemo(() => idsForRequest(ids), [ids]);
  const q = useQuery({
    queryKey: ['delivery-fees', 'estimates', list.join(',')],
    queryFn: ({ signal }) => fetchDeliveryEstimates(list, signal),
    enabled: list.length > 0,
    retry: false,
    staleTime: 5 * 60_000,
  });
  return q.data ?? null;
}

/** Products with ₹0 delivery right now. No request at all outside the offer. */
export function useZeroDelivery(ids: string[]): Set<string> {
  const { offerLive } = useDeliveryFees();
  const list = useMemo(() => idsForRequest(ids), [ids]);
  const q = useQuery({
    queryKey: ['delivery-fees', 'card-waivers', list.join(',')],
    queryFn: ({ signal }) => fetchZeroDeliveryIds(list, signal),
    enabled: offerLive && list.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  return useMemo(() => new Set(offerLive ? q.data ?? [] : []), [offerLive, q.data]);
}
