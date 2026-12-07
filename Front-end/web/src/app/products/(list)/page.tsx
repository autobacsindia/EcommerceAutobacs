import type { Metadata } from 'next';
import ProductsClient from './ProductsClient';
import { getServerApiBase } from '@/lib/server-api';
import { notFound } from 'next/navigation';
import {
  buildProductsQuery,
  isPastLastPage,
  normalizeProductsResponse,
  parsePageParam,
  type ProductsData,
} from '@/lib/productQuery';
import { SITE_URL } from '@/lib/siteUrl';

export const metadata: Metadata = {
  title: 'All Products',
  description:
    'Shop premium automotive accessories, body kits, and performance parts from Autobacs India.',
  alternates: { canonical: `${SITE_URL}/products` },
};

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
async function getProductsPage(params: Record<string, string>): Promise<ProductsData | undefined> {
  try {
    const res = await fetch(`${getServerApiBase()}/products?${buildProductsQuery(params)}`, {
      next: { revalidate: 300, tags: ['product:list'] },
    });
    if (!res.ok) return undefined;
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
  const initialData = await getProductsPage(params);

  /*
    A page past the end is "not found", not an empty grid answering as a real page
    (/products?page=999 used to show "No products match your filters"). `page=abc` and
    `page=-1` never get here: parsePageParam reads them as page 1.

    ⚠ HTTP status: this route has a loading.tsx (the listing skeleton), and a Suspense
    boundary above a page makes Next commit 200 before notFound() can throw — see
    src/app/soft404.test.ts. So the shopper gets the not-found page and Next marks it
    noindex, but the status line stays 200 until that skeleton is given up or moved.
    That is a deliberate, separate decision — not something to do in passing here.
  */
  if (isPastLastPage(parsePageParam(params.page), initialData)) notFound();

  return <ProductsClient initialData={initialData} initialParams={params} />;
}
