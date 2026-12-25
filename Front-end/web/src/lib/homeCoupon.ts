import { serverFetch } from '@/lib/server-api';

/** The offer behind the home banner's "Generate coupon" button. */
export type HomeCouponOffer = { slug: string; endsAt: string };

const REVALIDATE_SECONDS = 60;

/**
 * Which coupon offer the home page may promote right now, decided by the backend: live,
 * inside its dates and with coupons left. Any doubt (error, older backend) hides the
 * button. Cached for a minute under a tag the backend purges when staff change the offer
 * or the last coupon goes.
 */
export async function getHomeCouponOffer(): Promise<HomeCouponOffer | null> {
  try {
    const { offer } = await serverFetch<{ offer?: Partial<HomeCouponOffer> | null }>('/qr-offers', {
      next: { tags: ['promo:qr-coupon'], revalidate: REVALIDATE_SECONDS },
    });
    if (!offer?.slug || !offer.endsAt || Number.isNaN(Date.parse(offer.endsAt))) return null;
    return { slug: offer.slug, endsAt: offer.endsAt };
  } catch {
    return null;
  }
}
