import { serverFetch } from '@/lib/server-api';

/** Shape of GET /delivery-fees/public, as far as the storefront needs it. */
interface DeliveryFeesPublic {
  deliveryFees?: { offer?: { live?: boolean; endsAt?: string | null } | null } | null;
}

const REVALIDATE_SECONDS = 60;
/** The root layout's own interval: a shorter one here would re-render every page that often. */
const LAYOUT_REVALIDATE_SECONDS = 300;

async function readOffer(revalidate: number) {
  try {
    const res = await serverFetch<DeliveryFeesPublic>('/delivery-fees/public', {
      next: { tags: ['promo:festival-offer'], revalidate },
    });
    const offer = res?.deliveryFees?.offer;
    return offer?.live === true ? offer : null;
  } catch {
    return null;
  }
}

/**
 * Is the Black Friday "no shipping, packing or delivery charges" offer really
 * running at checkout right now? Server-decided (fees on + waiver on + offer
 * window + Black Friday live); the storefront only uses the answer to decide
 * whether the free-delivery seal may be shown.
 *
 * The seal is a promise about money, so this fails CLOSED: any error, an older
 * backend without the endpoint, or a missing field all answer false. Cached for
 * a minute under the festival-offer tag, which the offer's admin save purges.
 */
export async function getFreeDeliveryOfferLive(): Promise<boolean> {
  return (await readOffer(REVALIDATE_SECONDS)) !== null;
}

/**
 * The running ₹0-delivery offer and its end date, for the countdown (root layout);
 * null when it is not running. Fails closed like the seal: no offer, no countdown.
 */
export async function getFreeDeliveryOffer(): Promise<{ endsAt: string | null } | null> {
  const offer = await readOffer(LAYOUT_REVALIDATE_SECONDS);
  return offer && { endsAt: offer.endsAt ?? null };
}
