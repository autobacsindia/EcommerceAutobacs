import type { Metadata } from 'next';
import { cache } from 'react';
import { getVehicleImageUrl } from '@/services/vehicleService';
import { getServerApiBase, internalApiHeaders } from '@/lib/server-api';
import { VEHICLE_PAGE_SIZE } from '@/lib/vehiclePaging';
import { vehicleProductsParams, type VehicleListingSeed } from '@/lib/vehicleListing';
import { toCardProduct } from '@/lib/categoryProducts';
import { resolveSeo } from '@/lib/seo';
import { hasVehiclePath, vehicleMakePath, vehiclePath } from '@/lib/vehicleUrl';
import { pageText, vehicleListingJsonLd } from '@/lib/jsonLd';

/**
 * Shared SEO metadata and data for a vehicle's listing pages
 * (/vehicles/<make>/<model> and its /page/<n>). Kept in one place so the route
 * files stay thin and can't drift apart.
 */

export interface VehicleMeta {
  name?: string;
  slug?: string;
  make?: string;
  model?: string;
  image?: string | { url?: string };
}

/**
 * cache()d so generateMetadata and the page body resolve the same slug with ONE
 * upstream call. Exported because the route files need the null answer too: a
 * slug with no Vehicle must 404, not render a listing titled after the slug.
 */
export type VehicleLookup =
  | { status: 'found'; vehicle: VehicleMeta }
  | { status: 'missing' }
  | { status: 'error' };

/**
 * Like fetchVehicle, but keeps "no such vehicle" (the API answered 404) apart from
 * "the lookup failed". Only the former may send a legacy /model/<tag> URL on to a
 * permanent search redirect — redirecting on an outage would permanently cache a
 * redirect away from a real vehicle page.
 */
export const lookupVehicle = cache(async function lookupVehicle(slug: string): Promise<VehicleLookup> {
  try {
    const res = await fetch(`${getServerApiBase()}/vehicles/slug/${slug}`, {
      next: { revalidate: 3600 },
    });
    if (res.status === 404) return { status: 'missing' };
    if (!res.ok) return { status: 'error' };
    const data = await res.json();
    return data?.success && data.vehicle
      ? { status: 'found', vehicle: data.vehicle as VehicleMeta }
      : { status: 'missing' };
  } catch (error) {
    console.error('Vehicle metadata fetch error:', error);
    return { status: 'error' };
  }
});

/**
 * How many listing pages a vehicle has, or null when the count could not be read.
 *
 * Lets /model/[slug]/page/[n] 404 past the last page: an empty page answered 200
 * with a self-canonical, which Google files as a thin page (Search Console held
 * WooCommerce-era page numbers far past today's catalogue). Counts the UNFILTERED
 * listing, so a page that exists without a ?category= filter is never 404ed.
 *
 * Null on any failure — an outage must never turn a real page into a 404. A short
 * revalidate keeps a newly-added last page from 404ing for long; limit=1 because
 * only `total` is needed.
 */
export const vehiclePageCount = cache(async function vehiclePageCount(slug: string): Promise<number | null> {
  try {
    const res = await fetch(
      `${getServerApiBase()}/products/by-vehicle/${encodeURIComponent(slug)}?page=1&limit=1`,
      { next: { revalidate: 600 } },
    );
    if (!res.ok) return null;
    const total = Number((await res.json())?.total);
    return Number.isFinite(total) && total >= 0 ? Math.ceil(total / VEHICLE_PAGE_SIZE) : null;
  } catch (error) {
    console.error('Vehicle page count fetch error:', error);
    return null;
  }
});

const SEED_TIMEOUT_MS = 4000;

/**
 * One listing page of a vehicle's products (default sort, no category filter),
 * trimmed to card fields, for the server HTML of /model/[slug] and
 * /model/[slug]/page/[n].
 *
 * Without it the listing — a client component — answered with "Loading
 * products..." and not one /products/ link, so a crawler saw an empty page.
 *
 * - Bounded: VEHICLE_PAGE_SIZE (12) per page, whatever the URL says. The route's
 *   indexed /page/N structure is page-numbered, so this follows the endpoint's
 *   page param rather than a cursor (see the PR notes).
 * - Active only: the endpoint filters `isActive: true`; the filter below is a
 *   second guard so a draft can never reach the HTML even if that changes.
 * - Cached like the category page's first page: 5 min, tagged `product:list`,
 *   which EVERY product write purges (Back-end utils/nextTags.js) — a price edit
 *   reaches this HTML within seconds. The client refetches on mount regardless.
 * - Never throws. null leaves the client to load the grid itself, exactly as
 *   before — an outage must not turn into an empty, cached listing.
 */
export const vehicleListingSeed = cache(async function vehicleListingSeed(
  slug: string,
  page: number,
): Promise<VehicleListingSeed | null> {
  try {
    const params = vehicleProductsParams({ page });
    const qs = new URLSearchParams(
      Object.entries(params).map(([k, v]) => [k, String(v)] as [string, string]),
    );
    const res = await fetch(
      `${getServerApiBase()}/products/by-vehicle/${encodeURIComponent(slug)}?${qs}`,
      {
        headers: internalApiHeaders(),
        next: { revalidate: 300, tags: ['product:list'] },
        signal: AbortSignal.timeout(SEED_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const body = await res.json();
    if (!Array.isArray(body?.products)) return null;
    const products = (body.products as Array<Record<string, unknown>>)
      .filter((p) => p && p.isActive !== false && (p._id || p.slug))
      .slice(0, VEHICLE_PAGE_SIZE)
      .map((p) => {
        const card = toCardProduct(p) as Record<string, unknown>;
        // A card shows images[0] only. The full arrays were 13 KB of the 17 KB this
        // inlines into every /model page's HTML (measured on toyota-hilux-travo);
        // the client refetch brings the rest back for anything that wants them.
        if (Array.isArray(card.images)) card.images = card.images.slice(0, 1);
        return card;
      });
    const total = Number(body.total ?? body.pagination?.total);
    return {
      page: params.page,
      products,
      total: Number.isFinite(total) && total >= products.length ? total : products.length,
    };
  } catch (error) {
    console.error('[model/[slug]] server product fetch failed:', error);
    return null;
  }
});

export const fetchVehicle = cache(async function fetchVehicle(slug: string): Promise<VehicleMeta | null> {
  const result = await lookupVehicle(slug);
  return result.status === 'found' ? result.vehicle : null;
});

/**
 * Metadata for a vehicle's accessories listing (/vehicles/<make>/<model>, page n).
 *
 * Config-driven, like every entity page: resolveSeo(admin override → computed
 * default → site default). Vehicles carry no admin `seo` subdoc yet, so the
 * override is null and the computed default below is what ships; adding one
 * later is a model + SeoPanel change, not an edit here.
 *
 * The canonical is the /vehicles URL (lib/vehicleUrl.ts) — since 2026-12-10 the
 * address we index; /model/<slug> permanently redirects there. Pass `known` when
 * the caller already holds the vehicle, to skip the slug lookup.
 */
export async function buildVehicleMetadata(slug: string, page = 1, known?: VehicleMeta | null): Promise<Metadata> {
  const vehicle = known ?? (await fetchVehicle(slug));

  const vehicleName = vehicle
    ? vehicle.name || `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim()
    : slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  // The root layout applies a `%s | Autobacs India` title template, so the
  // brand suffix is intentionally omitted here to avoid doubling it.
  const pageSuffix = page > 1 ? ` – Page ${page}` : '';
  const computedTitle = `${vehicleName} Accessories${pageSuffix}`;
  const computedDescription = `Shop premium accessories, body kits, and parts for ${vehicleName} at Autobacs India. Best prices and wide selection.`;

  const vehicleImage = vehicle?.image
    ? (typeof vehicle.image === 'string' ? vehicle.image : vehicle.image.url ?? '') || null
    : null;

  // Each paginated URL self-canonicalises so deep pages are indexable without
  // duplicating page 1 (rel=next/prev is deprecated by Google). Without a make
  // and model there is no /vehicles URL to name — keep such a page out of the
  // index rather than point its canonical at the index page.
  const canonical = hasVehiclePath(vehicle) ? vehiclePath(vehicle, page) : null;

  const seo = resolveSeo(null, {
    title: computedTitle,
    description: computedDescription,
    url: canonical ?? '',
    // Only a photo that exists — a guessed path gave 49 vehicles a broken share
    // image. With none, the site's default share image (same as the root layout's);
    // an empty list would drop it, since openGraph replaces the parent object.
    image: vehicleImage || getVehicleImageUrl(slug) || '/og-image.jpg',
  });

  const title = typeof seo.title === 'string' ? seo.title : seo.title.absolute;
  // OG/Twitter titles bypass the layout template, so add the brand explicitly.
  const socialTitle = typeof seo.title === 'string' ? `${title} | Autobacs India` : title;
  const images = seo.ogImage ? [seo.ogImage] : [];

  return {
    title: seo.title,
    description: seo.description,
    ...(canonical ? { alternates: { canonical } } : { robots: { index: false, follow: true } }),
    ...(seo.robots && { robots: seo.robots }),
    openGraph: { title: socialTitle, description: seo.description, images, type: 'website', ...(canonical && { url: canonical }) },
    twitter: { card: 'summary_large_image', title: socialTitle, description: seo.description, images },
  };
}

/**
 * Structured data for a vehicle's listing page (lib/jsonLd vehicleListingJsonLd).
 * name/description come from the very metadata this page ships
 * (buildVehicleMetadata with the vehicle already in hand: no extra fetch), and
 * the product list is the seed the page already renders. Null when the vehicle
 * has no make/model URL (that page is noindex anyway).
 */
export async function vehicleJsonLd(
  vehicle: VehicleMeta & { slug: string },
  page: number,
  seed: VehicleListingSeed | null,
) {
  if (!hasVehiclePath(vehicle)) return null;
  const metadata = await buildVehicleMetadata(vehicle.slug, page, vehicle);
  return vehicleListingJsonLd({
    make: vehicle.make.trim(),
    model: vehicle.model.trim(),
    page,
    pageSize: VEHICLE_PAGE_SIZE,
    products: (seed?.products ?? []) as Array<{ slug?: unknown }>,
    total: seed?.total,
    text: pageText(metadata),
    pagePath: vehiclePath(vehicle, page),
    vehiclePathname: vehiclePath(vehicle),
    makePathname: vehicleMakePath(vehicle.make),
  });
}
