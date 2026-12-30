import { MetadataRoute } from 'next';
import * as Sentry from '@sentry/nextjs';
import { getServerApiBase } from '@/lib/server-api';
import { SITE_URL as BASE_URL } from '@/lib/siteUrl';
import { blogPostUrl } from '@/lib/articleRoutes';
import { PREORDER_TERMS_PATH, isPreOrderOn } from '@/lib/preorder/preOrderSwitch';
import { VEHICLES_INDEX, hasVehiclePath, vehicleMakePath, vehiclePath } from '@/lib/vehicleUrl';

/**
 * The site's single sitemap, served at /sitemap.xml — the exact path robots.ts
 * advertises.
 *
 * ⚠️ Do NOT reintroduce `generateSitemaps()` here without also shipping a
 * `<sitemapindex>` route. Exporting it moves the output to /sitemap/0.xml,
 * /sitemap/1.xml, … and Next does NOT write an index at /sitemap.xml, so the
 * one URL robots.txt points at 404s and nothing reaches Google. That shipped:
 * every shard was well-formed and completely unreachable. The shard dispatch
 * also compared `id === 1` while Next passes `id` as a STRING, so the article
 * shard silently re-served the static shard and all 63 blog posts went missing
 * — `id >= 2` kept working because `>=` coerces, which is why products looked
 * fine and hid it.
 *
 * One file is correct at this size by a wide margin: Google's limit is 50,000
 * URLs / 50MB and the catalogue produces ~1,300. Revisit sharding above ~10k
 * URLs, and ship the index route in the same change.
 */

// Regenerate hourly. Each upstream fetch is separately revalidated too, so a
// slow source can't pin a stale sitemap for longer than this.
export const revalidate = 3600;

const PRODUCT_PAGE_SIZE = 250;
const MAX_PRODUCTS      = 20000; // hard cap — a runaway catalogue can't hang the build
const MAX_ARTICLES      = 2000;

type ChangeFreq = 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
type Entries    = MetadataRoute.Sitemap;

/**
 * Stale-while-revalidate, per source rather than per shard.
 *
 * A sitemap that suddenly drops a section reads to Google as "these pages are
 * gone", so a failing upstream must serve its last good answer rather than an
 * empty list. Sources are isolated from each other for the same reason: a dead
 * blog API must not take the 933 product URLs down with it.
 */
type Source = 'products' | 'categories' | 'articles' | 'brands' | 'vehicles' | 'installers';
const cache = new Map<Source, { data: Entries; at: number }>();
const CACHE_TTL = 86400000; // 24h

function readCache(source: Source): Entries | null {
  const hit = cache.get(source);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(source);
    return null;
  }
  return hit.data;
}

/**
 * Normalise a date-like value to a valid Date, or `undefined` to omit <lastmod>.
 *
 * Never "now" as a fallback: a made-up date is worse than none, because Google
 * stops trusting lastmod for the whole site once it sees inaccurate ones.
 */
function safeDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value as string);
  return isNaN(d.getTime()) ? undefined : d;
}

/** Deduplicate entries by URL — last writer wins. */
function dedup(entries: Entries): Entries {
  const map = new Map<string, Entries[number]>();
  for (const entry of entries) map.set(entry.url, entry);
  return Array.from(map.values());
}

async function getJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(`${getServerApiBase()}${path}`, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return (await res.json()) as T;
  } catch (err) {
    console.warn('[SITEMAP_FETCH_FAILED]', path, (err as Error).message);
    return fallback;
  }
}

/**
 * Run one source, and never let it throw into the caller. On failure fall back
 * to the last good result for that source; only an empty section is worse than
 * a stale one.
 */
async function collect(source: Source, load: () => Promise<Entries>): Promise<Entries> {
  const startedAt = Date.now();
  try {
    const entries = await load();
    if (entries.length > 0) cache.set(source, { data: entries, at: Date.now() });
    console.info('[SITEMAP_SOURCE]', { source, count: entries.length, durationMs: Date.now() - startedAt });
    return entries;
  } catch (err) {
    console.error('[SITEMAP_SOURCE_FAILED]', {
      source,
      durationMs: Date.now() - startedAt,
      error: (err as Error).message,
    });
    Sentry.captureException(err, { extra: { context: 'sitemap', source } });

    const stale = readCache(source);
    if (stale) {
      console.warn('[SITEMAP_SOURCE_STALE]', { source, count: stale.length });
      return stale;
    }
    return [];
  }
}

// ── sources ───────────────────────────────────────────────────────────────────

/**
 * Listing roots and the admin-managed static pages.
 *
 * MANAGED_PAGES must stay in step with Back-end/server/config/staticPages.js —
 * that file is the source of truth for which entity-less pages exist, and
 * sitemapStaticPages.test.ts fails if the two drift. `/shop` and `/about` are
 * deliberately absent: both are redirects, and submitting a redirect competes
 * with its own destination.
 */
const LISTING_ROOTS: Array<[string, ChangeFreq, number]> = [
  ['/products',   'daily',  0.8],
  ['/categories', 'weekly', 0.6],
  ['/brands',     'weekly', 0.6],
  ['/blog',       'daily',  0.8],
];

const MANAGED_PAGES: Array<[string, ChangeFreq, number]> = [
  ['/',          'daily',   1.0],
  ['/about-us',  'monthly', 0.5],
  ['/careers',   'monthly', 0.4],
  ['/contact',   'monthly', 0.5],
  ['/faq',       'monthly', 0.4],
  ['/help',      'monthly', 0.4],
  ['/track',     'monthly', 0.4],
  ['/shipping',  'yearly',  0.3],
  ['/returns',   'yearly',  0.3],
  ['/warranty',  'yearly',  0.3],
  ['/privacy',   'yearly',  0.3],
  ['/terms',     'yearly',  0.3],
  ['/offers',       'daily',   0.6],
  ['/super-cars',   'monthly', 0.5],
  ['/consultation', 'monthly', 0.5],
  // B2B lead page for garages / workshops / dealers (applications → GTM leads sheet).
  ['/partnership',  'monthly', 0.6],
  // The affiliate SIGN-UP page only. /account/affiliate (the portal) is private and
  // is disallowed in robots.ts — recruiting is public, earnings are not.
  ['/affiliates',   'monthly', 0.5],
  // The contract someone is asked to accept — public and indexed, like /terms.
  ['/affiliates/terms', 'yearly', 0.3],
  // Submitted only while pre-orders are switched on (staticEntries): the page is a 404 otherwise.
  [PREORDER_TERMS_PATH, 'yearly', 0.3],
  ['/media',        'monthly', 0.4],
  ['/blog/gallery', 'weekly',  0.4],
  ['/blog/videos',  'weekly',  0.4],
  // Installer Finder (map of fitting partners). Detail pages come from installerEntries().
  ['/installers',   'weekly',  0.6],
];

export const STATIC_ROUTES: Array<[string, ChangeFreq, number]> = [
  ...MANAGED_PAGES,
  ...LISTING_ROOTS,
];

/**
 * No <lastmod> on static pages, deliberately.
 *
 * These pages have no "last edited" date we can read, and stamping them with the
 * generation time told Google all 24 changed every hour. Google only trusts
 * lastmod that is "consistently and verifiably accurate", so a fake one here
 * also discounts the real dates on products and posts. Omitting it is valid
 * sitemap XML and lets Google judge these pages by crawling them.
 */
async function staticEntries(): Promise<Entries> {
  const preOrders = await isPreOrderOn();
  return STATIC_ROUTES.filter(([path]) => path !== PREORDER_TERMS_PATH || preOrders).map(([path, changeFrequency, priority]) => ({
    url: path === '/' ? BASE_URL : `${BASE_URL}${path}`,
    changeFrequency,
    priority,
  }));
}

async function productEntries(): Promise<Entries> {
  const count = await getJson<{ total?: number; pagination?: { total?: number } }>(
    '/products/count',
    {},
  );
  const total = Math.min(count.pagination?.total ?? count.total ?? 0, MAX_PRODUCTS);
  if (total === 0) throw new Error('product count returned 0');

  const pages = Math.ceil(total / PRODUCT_PAGE_SIZE);
  const results = await Promise.all(
    Array.from({ length: pages }, (_, i) =>
      getJson<{ products?: Array<{ slug: string; updatedAt: string }> }>(
        `/products/sitemap?limit=${PRODUCT_PAGE_SIZE}&page=${i + 1}`,
        {},
      ),
    ),
  );

  return results.flatMap((page) =>
    (page.products ?? [])
      .filter((p) => p.slug)
      .map((p) => ({
        url: `${BASE_URL}/products/${p.slug}`,
        lastModified: safeDate(p.updatedAt),
        changeFrequency: 'daily' as ChangeFreq,
        priority: 0.6,
      })),
  );
}

async function categoryEntries(): Promise<Entries> {
  const data = await getJson<{ categories?: Array<{ slug?: string; _id?: string; updatedAt?: string }> }>(
    '/categories/sitemap',
    {},
  );
  return (data.categories ?? [])
    .filter((c) => c.slug || c._id)
    .map((c) => ({
      url: `${BASE_URL}/categories/${c.slug || c._id}`,
      lastModified: safeDate(c.updatedAt),
      changeFrequency: 'weekly' as ChangeFreq,
      priority: 0.7,
    }));
}

async function brandEntries(): Promise<Entries> {
  const data = await getJson<{ brands?: Array<{ slug: string; updatedAt?: string }> }>(
    '/brands/sitemap',
    {},
  );
  return (data.brands ?? [])
    .filter((b) => b.slug)
    .map((b) => ({
      url: `${BASE_URL}/brands/${b.slug}`,
      lastModified: safeDate(b.updatedAt),
      changeFrequency: 'weekly' as ChangeFreq,
      priority: 0.6,
    }));
}

/** Installer detail pages — active, not noindex, not demo (the endpoint filters). */
async function installerEntries(): Promise<Entries> {
  const data = await getJson<{ installers?: Array<{ slug: string; updatedAt?: string }> }>('/installers/sitemap', {});
  return (data.installers ?? [])
    .filter((i) => i.slug)
    .map((i) => ({
      url: `${BASE_URL}/installers/${encodeURIComponent(i.slug)}`,
      lastModified: safeDate(i.updatedAt),
      changeFrequency: 'monthly' as ChangeFreq,
      priority: 0.5,
    }));
}

/**
 * Vehicle fitment pages — the long-tail catalogue surface ("Hilux accessories").
 *
 * Since 2026-12-10 these are the /vehicles URLs, built from the same backend list
 * (/vehicles/sitemap) the pages themselves are gated on:
 *
 *  - /vehicles                      the index
 *  - /vehicles/<make>               one per make that has a listed vehicle
 *  - /vehicles/<make>/<model>       each vehicle with active products
 *
 * /model/<slug> is NOT listed any more: it permanently redirects to the
 * /vehicles/<make>/<model> page (the canonical), and submitting a redirect
 * competes with its own destination. Deep pages (/page/N) self-canonicalise but
 * are for crawlers to follow through real <a href> pagination, not for us to list.
 *
 * noindex: the index and make pages take their SEO from PageSeo, so the endpoint
 * returns the /vehicles paths an admin set to noindex and they are dropped here.
 * Vehicles have no seo subdoc; a vehicle is hidden by deactivating it (or having
 * no active products), which the endpoint already filters on.
 *
 * URLs come from lib/vehicleUrl.ts — the same helper as the links, canonicals and
 * redirects, so the sitemap can never list a spelling the page does not claim.
 *
 * A failed or malformed response THROWS rather than returning [], so collect()
 * serves the last good list instead of telling Google ~110 pages vanished.
 */
type SitemapVehicle = { slug?: string; make?: string; model?: string; updatedAt?: string };

/** Newest of two optional ISO dates (undefined when neither parses). */
function newer(a: Date | undefined, b: Date | undefined): Date | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

async function vehicleEntries(): Promise<Entries> {
  const data = await getJson<{ vehicles?: SitemapVehicle[]; noindexPaths?: string[] }>(
    '/vehicles/sitemap',
    {},
  );
  if (!Array.isArray(data.vehicles)) throw new Error('vehicles sitemap returned no list');

  // PageSeo stores paths lowercased; compare the same way.
  const hidden = new Set((data.noindexPaths ?? []).map((p) => String(p).toLowerCase()));
  const isHidden = (path: string) => hidden.has(path.toLowerCase());

  const models: Entries = [];
  // Case-insensitive per make: the make page canonicalises to one stored spelling.
  const makes = new Map<string, { make: string; lastModified?: Date }>();
  let newest: Date | undefined;

  for (const v of data.vehicles) {
    if (!hasVehiclePath(v)) continue; // no /vehicles URL without both parts
    const lastModified = safeDate(v.updatedAt);
    newest = newer(newest, lastModified);
    const key = v.make.trim().toLowerCase();
    const seen = makes.get(key);
    makes.set(key, { make: seen?.make ?? v.make.trim(), lastModified: newer(seen?.lastModified, lastModified) });
    const path = vehiclePath(v);
    if (isHidden(path)) continue;
    models.push({ url: `${BASE_URL}${path}`, lastModified, changeFrequency: 'weekly' as ChangeFreq, priority: 0.7 });
  }

  const makeEntries: Entries = [...makes.values()]
    .map(({ make, lastModified }) => ({ path: vehicleMakePath(make), lastModified }))
    .filter(({ path }) => !isHidden(path))
    .map(({ path, lastModified }) => ({
      url: `${BASE_URL}${path}`,
      lastModified,
      changeFrequency: 'weekly' as ChangeFreq,
      priority: 0.6,
    }));

  const index: Entries = isHidden(VEHICLES_INDEX)
    ? []
    : [{ url: `${BASE_URL}${VEHICLES_INDEX}`, lastModified: newest, changeFrequency: 'weekly' as ChangeFreq, priority: 0.7 }];

  return [...index, ...makeEntries, ...models];
}

async function articleEntries(): Promise<Entries> {
  const data = await getJson<{
    data?: Array<{ slug: string; updatedAt?: string; publishedAt?: string }>;
  }>(`/media/articles/sitemap?limit=${MAX_ARTICLES}`, {});

  // Blog posts live at /blog/<slug> (moved from the site root in 2026-11; the
  // old root URLs 301 there). One helper builds the URL everywhere.
  return (data.data ?? [])
    .filter((a) => a.slug)
    .map((a) => ({
      url: blogPostUrl(a.slug, BASE_URL),
      lastModified: safeDate(a.updatedAt ?? a.publishedAt),
      changeFrequency: 'weekly' as ChangeFreq,
      priority: 0.7,
    }));
}

// ── sitemap ───────────────────────────────────────────────────────────────────

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const startedAt = Date.now();

  const [statics, products, categories, brands, vehicles, articles, installers] = await Promise.all([
    staticEntries(),
    collect('products', productEntries),
    collect('categories', categoryEntries),
    collect('brands', brandEntries),
    collect('vehicles', vehicleEntries),
    collect('articles', articleEntries),
    collect('installers', installerEntries),
  ]);

  // Static first so dedup() can never let a fetched entry silently override a
  // curated priority — the listing roots also appear as no other source's URL.
  const entries = dedup([
    ...statics,
    ...products,
    ...categories,
    ...brands,
    ...vehicles,
    ...articles,
    ...installers,
  ]);

  console.info('[SITEMAP_BUILT]', {
    total: entries.length,
    products: products.length,
    categories: categories.length,
    brands: brands.length,
    vehicles: vehicles.length,
    articles: articles.length,
    installers: installers.length,
    durationMs: Date.now() - startedAt,
  });

  return entries;
}
