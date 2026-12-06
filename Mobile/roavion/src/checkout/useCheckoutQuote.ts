/**
 * The server's live price for the cart on the checkout screen.
 *
 * Re-asked whenever the cart, the coupon on it, the points switch or a complete
 * PIN changes. The last answer stays on screen while a new one loads, so totals
 * do not flash to nothing; `settled` is true only when the numbers shown are the
 * server's answer for exactly what is selected now.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchQuote } from '../api/cart';
import type { CartLine } from '../api/cart';
import { isDeliveryPin, pointsToRequest, quoteBody } from './summary';

export function useCheckoutQuote(args: { items: CartLine[]; couponCode: string | null; useKarma: boolean; pin: string }) {
  const pin = isDeliveryPin(args.pin) ? args.pin.trim() : '';
  const itemsKey = args.items.map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`).join('|');

  // Step 1: price without points. This also tells us the most this order can take.
  const base = useQuery({
    queryKey: ['quote', itemsKey, args.couponCode ?? '', pin, 0],
    queryFn: ({ signal }) =>
      fetchQuote(quoteBody({ items: args.items, couponCode: args.couponCode, redeemKarmaPoints: 0, pin }), signal),
    enabled: args.items.length > 0,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });

  // Step 2 (only with the switch on): ask for that maximum. The server clamps again.
  const points = pointsToRequest(args.useKarma, base.data?.maxRedeemablePoints ?? 0);
  const withPoints = useQuery({
    queryKey: ['quote', itemsKey, args.couponCode ?? '', pin, points],
    queryFn: ({ signal }) =>
      fetchQuote(quoteBody({ items: args.items, couponCode: args.couponCode, redeemKarmaPoints: points, pin }), signal),
    enabled: args.items.length > 0 && points > 0 && !base.isPlaceholderData && !base.isFetching,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });

  const active = points > 0 ? withPoints : base;
  return {
    quote: active.data ?? base.data ?? null,
    /** The most points this order can take (0 = none, or not known yet). */
    maxRedeemablePoints: base.data?.maxRedeemablePoints ?? 0,
    loading: base.isFetching || (points > 0 && withPoints.isFetching),
    /** The numbers on screen are the server's answer for the current selection. */
    settled:
      !!active.data && !active.isPlaceholderData && !active.isFetching && !base.isFetching && !base.isPlaceholderData,
    error: (active.error ?? base.error) as Error | null,
    refetch: () => { base.refetch(); if (points > 0) withPoints.refetch(); },
  };
}
