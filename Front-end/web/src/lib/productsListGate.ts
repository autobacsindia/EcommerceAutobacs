/**
 * Real HTTP 404 for a /products page past the last one — SERVER-SAFE, no 'use client'.
 *
 * The listing page already calls notFound() for an out-of-range `?page=`, but it sits
 * under `(list)/loading.tsx`, and a Suspense boundary above a page makes Next commit
 * HTTP 200 before the page can throw (src/app/soft404.test.ts). The shopper saw the
 * not-found page; a crawler or `curl -I` still saw 200.
 *
 * A LAYOUT renders above that boundary, so it can still decide the status — but a
 * layout is not given searchParams. The middleware therefore forwards the query
 * string of a paged /products request in one request header, and
 * `(list)/layout.tsx` runs the bound check from it.
 *
 * Kept deliberately narrow:
 *   - only `/products` itself, and only when the URL carries `page` at all;
 *   - only page 2+ waits for the page count — page 1 can never be past the end, so
 *     the common request still streams its skeleton exactly as before;
 *   - the fetch is byte-for-byte the page's own (same URL, same cache options), so
 *     React dedupes the two into ONE backend call per request.
 */

import { getServerApiBase } from '@/lib/server-api';
import {
  buildProductsQuery,
  isPageRefused,
  isPastLastPage,
  normalizeProductsResponse,
  parsePageParam,
} from '@/lib/productQuery';

/** Request header the middleware sets for the listing layout. Never trusted from a client. */
export const PRODUCTS_QUERY_HEADER = 'x-products-list-query';

/** A query string longer than this is not forwarded (the page still handles it). */
const MAX_FORWARDED_QUERY = 2048;

/**
 * What the middleware should put in PRODUCTS_QUERY_HEADER for this request, or null.
 * `search` is `URL.search` — already percent-encoded ASCII, so it is header-safe.
 */
export function forwardedProductsQuery(pathname: string, search: string): string | null {
  if (pathname !== '/products') return null;
  const query = search.startsWith('?') ? search.slice(1) : search;
  if (!query || query.length > MAX_FORWARDED_QUERY) return null;
  return new URLSearchParams(query).has('page') ? query : null;
}

/**
 * Is this forwarded query asking for a page beyond the last one?
 *
 * True as well when the backend refuses the page number itself (its depth cap).
 * False whenever it cannot be known — no header, page 1, a failed or malformed
 * fetch — so a backend hiccup never turns a real page into a 404.
 */
export async function requestsPagePastEnd(forwardedQuery: string | null | undefined): Promise<boolean> {
  if (!forwardedQuery) return false;
  // Last value wins for a repeated key — the same rule as the page's flattenParams
  // and the client's Object.fromEntries(searchParams), so all three build one URL.
  const params = Object.fromEntries(new URLSearchParams(forwardedQuery));
  const page = parsePageParam(params.page);
  if (page <= 1) return false;

  try {
    // ⚠ Keep this call identical to getProductsPage in app/products/(list)/page.tsx
    // (URL and `next` options): that is what makes it the SAME request, deduped and
    // served from the same Data Cache entry. productsListGate.test.ts pins it.
    const res = await fetch(`${getServerApiBase()}/products?${buildProductsQuery(params)}`, {
      next: { revalidate: 300, tags: ['product:list'] },
    });
    // The depth cap: the backend refuses the page number outright (400 on `page`).
    if (!res.ok) return isPageRefused(res.status, await res.json().catch(() => null));
    return isPastLastPage(page, normalizeProductsResponse(await res.json()));
  } catch {
    return false;
  }
}
