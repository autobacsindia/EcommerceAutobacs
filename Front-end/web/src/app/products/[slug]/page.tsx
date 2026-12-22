import { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import ClientPage from './ClientPage';
import { getServerApiBase, fetchEntityOrNull, internalApiHeaders } from '@/lib/server-api';
import { resolveSeo } from '@/lib/seo';
import { applyFestivalOffer, getFestivalOffer, isOfferLive } from '@/lib/festival/festivalOffer';
import { SITE_URL } from '@/lib/siteUrl';
import { productBreadcrumbJsonLd } from '@/lib/productBreadcrumbs';
import { buildProductJsonLd } from '@/lib/productJsonLd';
import { serializeJsonLd } from '@/lib/jsonLd';
import { decodeTextEntities } from '@/lib/plainText';
import { resolveLegacyTarget } from '@/lib/legacyTargetServer';

import { productSlugsForPrerender } from '@/lib/staticParams';

/**
 * Makes this route statically generatable, which is the point: a static route
 * is one <Link> can PREFETCH in full, so hovering a product card preloads the
 * whole page and the click is instant. A dynamic route can only prefetch up to
 * the nearest loading boundary, which is why this felt slow before.
 *
 * `dynamicParams` stays at its default (true): a slug absent from this list is
 * rendered on first request and then cached like a prerendered one, so the
 * entire products catalogue is ISR-backed — the list only decides what is warm
 * immediately after a deploy. See lib/staticParams.ts.
 *
 * Unknown slugs still resolve correctly: one renders on demand, the fetch misses,
 * and the page throws a permanent redirect to a product search for the slug's
 * words (never a 200 soft 404), which soft404.test.ts guards.
 */
export async function generateStaticParams() {
  return (await productSlugsForPrerender()).map((slug) => ({ slug }));
}

// Wrapped in React cache() so generateMetadata and the page component (which
// both need the product) share ONE fetch per request instead of two.
const getProductForMetadata = cache(async (slug: string) => {
  try {
    // Slug-only lookup — ObjectId URLs are permanently redirected by the backend
    // revalidate 900s is only the backstop. Every product write path (admin
    // edit, CSV import, festival offer, supplier sync) pushes `product:<slug>`
    // to /api/revalidate via the backend's nextTags.productTags, so edits show
    // within seconds. 60s cost ~4M ISR writes/month on Vercel for nothing.
    // Checkout re-prices server-side, so a stale page can never mis-charge.
    return await fetchEntityOrNull<any>(
      `${getServerApiBase()}/products/slug/${encodeURIComponent(slug)}`,
      (body: any) => body?.product ?? null,
      // internalApiHeaders: SSR and build-time prerendering leave Vercel from a
      // small pool of egress IPs, so without this every render in the fleet
      // shares one 300/min per-IP bucket and starts taking 429s under load —
      // which, now that a 429 is no longer silently treated as "missing", fails
      // the build rather than caching a 404. This route was missing it.
      { headers: internalApiHeaders(), next: { revalidate: 900, tags: [`product:${slug}`] } },
    );
  } catch (error) {
    // Rethrown on purpose. Swallowing this into `null` made a transient 429 or
    // 5xx look like "product deleted", and under ISR that 404 gets CACHED and
    // outlives the blip — observed on a production build. Let it surface
    // error.tsx, which is retryable and is not cached as a 404.
    console.error('[products/[slug]] entity fetch failed:', error);
    throw error;
  }
});

/**
 * A product slug the API confirmed does not exist: send it to the page it became
 * (a renamed product, or the vehicle it names) or 404. Never to /products/search —
 * that page is noindex, so a redirect into it left Google with a dead end.
 */
async function leaveDeadSlug(slug: string): Promise<never> {
  const target = await resolveLegacyTarget(slug, 'product');
  if (target) permanentRedirect(target);
  notFound();
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductForMetadata(slug);

  // A redirect rather than a "Product Not Found" TITLE. Returning a title here
  // rendered the page with HTTP 200 — a soft 404: Google keeps the dead product
  // URL in its index (the ~550 stale WooCommerce slugs are exactly this shape),
  // and any uptime/link check keyed on status reports a dead PDP as healthy.
  //
  // A missing product is almost always a renamed or retired one still linked from
  // ads, chats and old search results, so it is sent to the product it became, or
  // the vehicle it names (permanent redirect) — else a real 404. Not to a product
  // search: /products/search is noindex (lib/legacyTarget.ts). `product` is
  // null ONLY on a confirmed API 404 — a failed fetch throws above (error.tsx), so
  // an outage can never cache a redirect away from a live product.
  //
  // The redirect (like the 404 before it) only takes effect while there is NO
  // Suspense boundary above this segment. A `loading.tsx` at `/products/[slug]`,
  // at `/products`, or at the app root makes Next flush the shell — committing
  // HTTP 200 — before this ever throws. See src/app/soft404.test.ts.
  if (!product) await leaveDeadSlug(slug);

  // Build canonical URL — slug is the only identifier; no _id fallback
  const url = product.slug ? `${SITE_URL}/products/${product.slug}` : null;
  if (!url) {
    // Product predates slug generation — treat as unavailable for metadata
    return { title: 'Product' };
  }

  // Computed defaults derived from the product. These apply whenever the admin
  // has not set a corresponding `seo.*` override — so a brand-new product is
  // fully SEO-complete with zero extra steps.
  const computedDescription = product.shortDescription
    ? decodeTextEntities(product.shortDescription).substring(0, 160).replace(/\n/g, ' ')
    : product.description
      ? product.description.substring(0, 160).replace(/\n/g, ' ')
      : 'Shop premium automotive accessories, body kits, and performance parts.';

  // Layer admin SEO overrides on top of the computed defaults (override →
  // default → site default) via the shared resolver.
  const seo = resolveSeo(product.seo, {
    title: product.name,
    description: computedDescription,
    url,
    image: product.images?.[0] ? (typeof product.images[0] === 'string' ? product.images[0] : product.images[0]?.url) : undefined,
  });

  const title = seo.title;
  const description = seo.description;

  // Build OG image list with width/height for richer previews. seo.ogImage is
  // already the resolved choice (override if set, else the primary image).
  const ogImages: { url: string; width: number; height: number; alt: string }[] = [];
  if (seo.ogImage) {
    ogImages.push({ url: seo.ogImage, width: 1200, height: 630, alt: product.name });
  }

  // Price for open-graph product metadata
  const price: string | undefined = product.price != null
    ? String(Number(product.price).toFixed(2))
    : undefined;

  // OG/Twitter need a plain string; seo.title may be an { absolute } object
  // when the admin set a full meta title.
  const ogTitle = typeof title === 'string' ? title : title.absolute;

  return {
    title,
    description,
    alternates: { canonical: seo.canonical },
    ...(seo.robots && { robots: seo.robots }),
    openGraph: {
      title: ogTitle,
      description,
      url: seo.canonical,
      type: 'website',          // 'product' is not an official OG type; 'website' + og:price works for WhatsApp/Facebook
      images: ogImages,
      siteName: 'Autobacs India',
      ...(price && {
        // Facebook / WhatsApp pick up og:price:amount and og:price:currency
        // Next.js Metadata doesn't have typed fields for these, so we add via 'other'
      }),
    },
    twitter: {
      card: 'summary_large_image',
      title: ogTitle,
      description,
      images: ogImages.map(i => i.url),
      site: '@AutobacsIndia',
    },
    // og:price:amount / og:price:currency — passed via the 'other' field
    ...(price && {
      other: {
        'og:price:amount': price,
        'og:price:currency': 'INR',
        'product:price:amount': price,
        'product:price:currency': 'INR',
      },
    }),
  };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const product = await getProductForMetadata(slug);

  // Unknown slug => search redirect (see the note in generateMetadata). Previously
  // this fell through to <ClientPage initialProduct={null}>, which refetched on
  // the client and rendered its own "not found" state under a 200.
  if (!product) await leaveDeadSlug(slug);

  /*
    Diwali offer price for the rich result, so Google shows what the page and the
    checkout show. Simple products only (a variable product's price is per model).
    The fetch carries the `promo:festival-offer` tag, so switching the offer revalidates
    this page; `priceValidUntil` bounds it to the offer's end date regardless.
  */
  const festivalOfferCfg = await getFestivalOffer();
  const jsonLdOffer = product && product.productType !== 'variable' && isOfferLive(festivalOfferCfg)
    ? applyFestivalOffer(
      { unitPrice: Number(product.price), setting: product.festivalOfferSetting },
      festivalOfferCfg!.tiers,
      festivalOfferCfg!.code,
    )
    : null;

  // Product structured data (lib/productJsonLd.ts). Seller and return policy
  // point at the site-wide graph the root layout renders.
  const jsonLd = buildProductJsonLd({
    product,
    siteUrl: SITE_URL,
    offer: jsonLdOffer,
    offerEndsAt: festivalOfferCfg?.endsAt ?? null,
  });

  // Build breadcrumb schema for enhanced search navigation
  const breadcrumbSchema = product?.slug ? productBreadcrumbJsonLd(product, SITE_URL) : null;

  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      )}
      {breadcrumbSchema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbSchema) }}
        />
      )}
      <ClientPage slug={slug} initialProduct={product} />
    </>
  );
}
