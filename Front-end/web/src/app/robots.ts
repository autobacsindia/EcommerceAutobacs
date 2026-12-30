import { MetadataRoute } from 'next'
import { SITE_URL as BASE_URL } from '@/lib/siteUrl'

/**
 * Dynamic robots.txt (env-driven host). Allows crawling of public content so
 * Google can read per-page `noindex` tags, and blocks only private/system
 * paths. Points crawlers at the dynamic sitemap.
 *
 * NOTE: this replaces the former static public/robots.txt, which hard-coded a
 * Railway preview domain and shadowed this route.
 */
// Private/system paths no crawler should walk. Shared by every rule below so a
// path can never be blocked for one agent and left open for another.
const DISALLOW = [
  '/admin',
  '/api/',
  '/cart',
  '/checkout',
  // Booking a pre-order. The slash matters: /pre-order-terms is public.
  '/pre-order/',
  // A customer's private on-order booking link.
  '/on-order/',
  '/profile',
  // Signed-in customer area. Listed in middleware.ts PROTECTED_ROUTES but, unlike
  // /profile and /orders, it was never disallowed here — a pre-existing gap, closed
  // now that /account/affiliate puts an affiliate's earnings behind it.
  '/account',
  '/order',
  '/orders',
  // The customer's own ticket list — private, and never in the sitemap.
  '/support',
  '/wishlist',
  '/auth/',
  '/login',
  '/register',
  '/reset-password',
  '/forgot-password',
  '/verify-email',
  '/claim-order',
  // Signed "rate our team" links from the post-delivery email — private, one per order.
  '/rate/',
  // Internal staff panel and its invite-redemption page.
  '/team',
  '/staff-invite',
  // HR panel: employee records, attendance, leave and payroll.
  '/hr',
  // Private campaign landing pages — reached only by the QR printed on a
  // thank-you card. Never indexed, never in the sitemap.
  '/festive',
  // The thank-you card QR path; redirects to /hilux-owners. Keep crawlers off both.
  '/onam',
  '/hilux-owners',
  // Anonymous year-end staff survey — shared with staff by direct link only.
  '/thank-you-2026',
  // Dev-only visual harnesses. They 404 in production; this is the second line of
  // defence for preview/test tiers, which are publicly reachable.
  '/dev',
  '/integration-tests',
  // NOT listed, deliberately: /_next/static/ (the site's CSS, JS and fonts). Google
  // renders pages like a browser; blocked assets make it see an unstyled, broken
  // page, which hurts mobile-friendliness and ranking. Google's guidance is never
  // to block the resources a page needs to render.
  // NOT listed, deliberately: internal search (/products/search, ?search=, ?s=)
  // and legacy WooCommerce parameters (?add-to-cart=, ?per_page=, ?layout=, …).
  // Both used to be Disallowed here, which is exactly why Google could never drop
  // them: a crawler that may not fetch a URL cannot see its noindex or its redirect,
  // so the URLs sat in Search Console forever. The middleware now 301s the WooCommerce
  // parameters to the clean URL and sends `X-Robots-Tag: noindex, follow` on search
  // results (lib/legacyQuery.ts) — both of which need the crawl to be allowed.
]

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: DISALLOW },

      // AdsBot-Google DELIBERATELY IGNORES `User-agent: *`.
      //
      // Google documents this: the AdsBot crawlers obey only rules that name them
      // explicitly, so an advertiser cannot accidentally block the landing-page
      // quality check that their ad spend depends on. The practical effect here was
      // that AdsBot walked straight past the `/api/` and `/cart` disallow above and
      // hammered `/api/v1/cart` — one logged rate-limit block showed attemptCount
      // 534 from a single AdsBot IP.
      //
      // These rules re-state the SAME disallow list for the AdsBot agents. Note
      // `allow: '/'` is kept: AdsBot must still reach real landing pages or Google
      // reports "destination not working" and ad quality suffers. This blocks the
      // API and private routes only — it does not block the ads crawler from the
      // storefront.
      { userAgent: 'AdsBot-Google', allow: '/', disallow: DISALLOW },
      { userAgent: 'AdsBot-Google-Mobile', allow: '/', disallow: DISALLOW },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
    host: BASE_URL,
  }
}
