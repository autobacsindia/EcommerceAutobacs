/**
 * Server-only: fetch page 1 of a search for the server-rendered HTML.
 *
 * Kept out of page.tsx because a page module may only export what Next expects.
 */
import { getServerApiBase, internalApiHeaders } from '@/lib/server-api';
import {
  buildSearchProductsQuery,
  normalizeSearchResponse,
  searchQueryKey,
  toSearchCardProduct,
  type InitialSearchPage,
  type SearchParamRecord,
} from '@/lib/searchProducts';

/**
 * How long the server waits for the API before handing the search to the browser.
 * The shell and a skeleton are streamed first, so this does not delay the page
 * itself — it bounds how long the skeleton can stand before the client takes over.
 * Uncached searches measured 1.7–3.8 s on production; a phone takes longer than
 * this just to load and hydrate the JS, so giving up here costs nothing over the
 * old client-only page. Same value as the category page's first-page fetch.
 */
export const FIRST_PAGE_TIMEOUT_MS = 4000;

/**
 * Never throws. A failure here is not "no results": returning null just leaves the
 * client to load the page itself, which is exactly how it worked before — and the
 * client shows an error with "Try again" if that fails too.
 *
 * - `x-internal-key`: server calls leave Vercel from a few shared egress IPs, so
 *   without it every server-rendered search in the fleet would share ONE per-IP
 *   bucket of the search burst limiter (40 / 10 s). The backend gives keyed calls
 *   their own, larger bucket (middleware/rate-limit/trustedClient.js). If even that
 *   bucket 429s, this returns null and the browser fetches under its own IP's
 *   bucket — the old path — so a limiter can slow this page, never blank it.
 * - `no-store`: search terms are unbounded, so a Next data-cache entry per term
 *   would grow without limit; the backend already caches the list response in
 *   Redis (httpCache PRODUCT_LIST), purged on every product write. Prices here are
 *   therefore as live as the client fetch they replace.
 */
export async function getInitialSearchPage(params: SearchParamRecord): Promise<InitialSearchPage | null> {
  try {
    const res = await fetch(`${getServerApiBase()}/products?${buildSearchProductsQuery(params, 1)}`, {
      headers: internalApiHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(FIRST_PAGE_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[products/search] first page unavailable from server: HTTP ${res.status}`);
      return null;
    }
    const result = normalizeSearchResponse<Record<string, unknown>>(await res.json());
    return {
      queryKey: searchQueryKey(params),
      result: {
        ...result,
        products: result.products.map(toSearchCardProduct),
        suggestedProducts: result.suggestedProducts.map(toSearchCardProduct),
      },
    };
  } catch (error) {
    console.warn('[products/search] first page fetch failed; the browser will load it:', error);
    return null;
  }
}
