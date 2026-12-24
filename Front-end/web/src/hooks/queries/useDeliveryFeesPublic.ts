'use client';

import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { deliveryFeeKeys } from './keys';

export interface PublicDeliveryFees {
  /** Delivery fees are charged online at checkout (else: no delivery fee — nothing is collected at the door). */
  chargeAtCheckout: boolean;
  offer: { code: string; live: boolean; endsAt: string | null };
}

async function fetchPublicDeliveryFees(): Promise<PublicDeliveryFees | null> {
  const res = await apiClient.get<{ deliveryFees?: PublicDeliveryFees }>(API_ENDPOINTS.DELIVERY_FEES_PUBLIC, { retries: 0 });
  return res?.deliveryFees ?? null;
}

/**
 * DISPLAY ONLY: drives product-page wording ("delivery fees shown at checkout" vs
 * "no delivery fee") and the Black Friday hint. What anyone is charged comes from the
 * checkout quote, never from this. `offer.live` also stops at `endsAt` on this clock.
 *
 * Until the server answers (server-rendered HTML, first paint, a failed request) the mode is
 * unknown, so we word it as "fees shown at checkout". Only a confirmed `false` may promise
 * "no delivery fee": that promise was reaching Google while fees were being charged.
 */
export function useDeliveryFeesPublic() {
  const q = useQuery({
    queryKey: deliveryFeeKeys.public(),
    queryFn: fetchPublicDeliveryFees,
    staleTime: 60 * 1000,
    retry: 1,
  });
  const data = q.data ?? null;
  const offerLive = Boolean(
    data?.chargeAtCheckout && data.offer.live && (!data.offer.endsAt || Date.parse(data.offer.endsAt) > Date.now()),
  );
  return { chargeAtCheckout: data?.chargeAtCheckout ?? true, offerLive, offerCode: data?.offer.code ?? null, isLoading: q.isLoading };
}
