import type { Metadata } from 'next';
import ProductsClient from './ProductsClient';
import { getServerApiBase } from '@/lib/server-api';
import { notFound } from 'next/navigation';
import {
  buildProductsQuery,
  isPageRefused,
  isPastLastPage,
  normalizeProductsResponse,
  parsePageParam,
  type ProductsData,
} from '@/lib/productQuery';
import { SITE_URL } from '@/lib/siteUrl';
import JsonLd from '@/components/seo/JsonLd';
import { collectionHubJsonLd, listOffset, pageText, productPath } from '@/lib/jsonLd';

const baseMetadata: Metadata = {
  title: 'All Products',
  description:
    'Shop premium automotive accessories, body kits, and performance parts from Autobacs India.',
  alternates: { canonical: `${SITE_URL}/products` },
};

/**
 * Each plain listing page is its own canonical (/products?page=3), as the vehicle
 * listings already are: page 2+ holds different products, and pointing them all at
 * page 1 told Google to drop them. Filtered, sorted or searched views still
 * point at /products — they are the same products in another arrangement.
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = flattenParams(await searchParams);
  const page = parsePageParam(params.page);
  const onlyPage = Object.keys(params).every((key) => key === 'page');
  if (page === 1 || !onlyPage) return baseMetadata;
  return {
    ...baseMetadata,
    title: `All Products – Page ${page}`,
    alternates: { canonical: `${SITE_URL}/products?page=${page}` },
  };
}

/**
 * Flatten Next's searchParams (values can be string | string[]) to a flat map.
 * For a repeated key we take the LAST value, matching the client, which derives
 * its params via `Object.fromEntries(new URLSearchParams(...))` (last-wins). If
 * the two disagreed, the server-fetched initialData would fail the seed-gate in
 * ProductsClient and be silently discarded — a wasted SSR fetch + a client refetch.
 */
function flattenParams(sp: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    if (v == null) continue;
    out[k] = Array.isArray(v) ? (v[v.length - 1] ?? '') : v;
  }
  return out;
}

// Server-side first-page fetch. `next.revalidate` puts the backend response in
// Next's Data Cache for 300s keyed by URL, so repeated visits to the same
// filter/sort/page combo are served without re-hitting the backend (which
// itself sets `s-maxage=600`). Tagged 'product:list' so any product write purges
// it on demand via the backend revalidator.
//
// The tag MUST keep an allowlisted prefix ('product:'). It was previously the
// bare 'products', which no producer could ever emit — both the backend
// (services/frontendRevalidator.js) and the /api/revalidate route filter tags to
// the `home: product: category: nav: seo: blog:` prefixes, and 'products' matches
// none of them. The catalog listing therefore served up to 300s stale after every
// admin edit. Do not drop the colon.
//
// Unlike /categories, a fetch failure here is swallowed (returns undefined):
// the route is dynamic (reads searchParams) so nothing gets cached, and the
// client grid falls back to its own fetch + ProductFetchError UI. There is a
// single caller and no generateMetadata sharing this fetch, so no React cache()
// wrapper is needed.
/** The backend refused the page number itself (its pagination depth cap). */
const NO_SUCH_PAGE = 'no-such-page' as const;

async function getProductsPage(
  params: Record<string, string>,
): Promise<ProductsData | typeof NO_SUCH_PAGE | undefined> {
  try {
    const res = await fetch(`${getServerApiBase()}/products?${buildProductsQuery(params)}`, {
      next: { revalidate: 300, tags: ['product:list'] },
    });
    if (!res.ok) {
      return isPageRefused(res.status, await res.json().catch(() => null)) ? NO_SUCH_PAGE : undefined;
    }
    return normalizeProductsResponse(await res.json());
  } catch (error) {
    // Backend hiccup on SSR: fall back to a client fetch (initialData undefined).
    console.error('[products/page] server fetch failed:', error);
    return undefined;
  }
}

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = flattenParams(await searchParams);
  const fetched = await getProductsPage(params);
  // A page so deep the backend will not serve it (e.g. ?page=999) is not a page.
  if (fetched === NO_SUCH_PAGE) notFound();
  const initialData = fetched;

  /*
    A page past the end is "not found", not an empty grid answering as a real page
    (/products?page=999 used to show "No products match your filters"). `page=abc` and
    `page=-1` never get here: parsePageParam reads them as page 1.

    HTTP status: this page sits under loading.tsx (the listing skeleton), so by the
    time it runs Next has committed 200 — see src/app/soft404.test.ts. The real 404
    for a hard request comes from layout.tsx beside this file, which runs above that
    boundary (lib/productsListGate.ts). This call is what covers a client-side
    navigation, where the layout is not re-rendered.
  */
  if (isPastLastPage(parsePageParam(params.page), initialData)) notFound();

  return (
    <>
      <JsonLd data={productsJsonLd(parsePageParam(params.page), initialData)} />
      <ProductsClient initialData={initialData} initialParams={params} />
    </>
  );
}

/**
 * CollectionPage + ItemList of the products on THIS page, in display order, with
 * positions continuing across pages and numberOfItems = the live total. Links
 * only — full Product markup lives on each product page, once. Built from the
 * page's own server fetch; when that failed the list is left out, not faked.
 */
function productsJsonLd(page: number, data: ProductsData | undefined) {
  const products = data?.products ?? [];
  const entries = products
    .map((p) => productPath(p as { slug?: unknown }))
    .filter((path): path is string => path !== null)
    .map((path) => ({ path }));
  const total = typeof data?.pagination?.total === 'number' ? data.pagination.total : undefined;
  return collectionHubJsonLd({
    path: '/products',
    crumb: 'Products',
    text: pageText(baseMetadata),
    entries: data ? entries : null,
    listName: 'All products',
    offset: listOffset(page, products.length, { total, hasNext: data?.pagination?.hasNext }),
    total,
  });
}
