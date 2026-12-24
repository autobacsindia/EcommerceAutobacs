import type { Metadata } from 'next';
import StoreHome from '@/components/home/store/StoreHome';
import { getStoreHomeData } from '@/components/home/store/storeData';
import { getFreeDeliveryOfferLive } from '@/lib/festival/freeDelivery';
import { getFestivalTheme, isFestivalLive } from '@/lib/festival/festivalTheme';
import { getHomeCouponOffer } from '@/lib/homeCoupon';
import JsonLd from '@/components/seo/JsonLd';
import { homeJsonLd } from '@/lib/jsonLd';
import { SITE_URL } from '@/lib/siteUrl';

/**
 * Home page — the light, Amazon-style store (components/home/store).
 *
 * Server Component: every shelf (deals, best sellers, category rows, new
 * arrivals, brands, reviews) is fetched server-side by getStoreHomeData() and
 * shipped in the initial HTML (SEO, no loading flash). Each section degrades to
 * empty and an empty shelf is not rendered — see storeData.ts.
 *
 * The header, promo strip and footer come from the root layout like every other
 * page — one copy, never two. Styles: components/home/store/store.css.
 */

// ISR: refresh the home page's data at most every 5 minutes (and on-demand via the
// same `home:*` cache tags the admin write paths already revalidate).
export const revalidate = 300;

// Title, description and social tags are the root layout's defaults.
export const metadata: Metadata = {
  alternates: {
    canonical: SITE_URL,
    languages: { 'en-IN': SITE_URL, en: SITE_URL },
  },
};

export default async function Home() {
  // Independent reads — the promo strip never waits on the heavier shelves.
  // Header, promo strip and footer come from the root layout, as on every page.
  // getFestivalTheme() is the same tagged fetch the root layout makes, so this
  // read is deduplicated by Next — no extra request.
  const [data, freeDelivery, theme, couponOffer] = await Promise.all([getStoreHomeData(), getFreeDeliveryOfferLive(), getFestivalTheme(), getHomeCouponOffer()]);
  return (
    <>
      {/* WebPage; its name/description are the root layout's default title and description. */}
      <JsonLd data={homeJsonLd()} />
      <StoreHome data={data} freeDelivery={freeDelivery} festive={isFestivalLive(theme)} couponOffer={couponOffer} />
    </>
  );
}
