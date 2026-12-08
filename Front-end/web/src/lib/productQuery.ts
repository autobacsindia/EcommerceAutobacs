/**
 * Product-listing query helpers — SERVER-SAFE (no 'use client', no browser APIs).
 *
 * Extracted from the client `useProducts` hook so the server component
 * (app/products/page.tsx) and the client hook build the SAME backend query and
 * normalize the response the SAME way. This is what makes the server→client
 * `initialData` handoff sound: the server-fetched page and the first client
 * query key resolve to identical data.
 */

import type { Product, Pagination as PaginationType } from '@/lib/types';

export interface ProductsData {
  products: Product[];
  pagination: PaginationType;
}

const SORTS: Record<string, { sortBy: string; order: string }> = {
  price_asc: { sortBy: 'price', order: 'asc' },
  price_desc: { sortBy: 'price', order: 'desc' },
  name_asc: { sortBy: 'name', order: 'asc' },
  rating_desc: { sortBy: 'averageRating', order: 'desc' },
  createdAt_desc: { sortBy: 'createdAt', order: 'desc' },
  // Time-decayed trailing sales — the commercial ranking signal that replaced the
  // dead isFastMoving flag. See Back-end/server/services/salesScoreService.js.
  sales_desc: { sortBy: 'salesScore', order: 'desc' },
  // Relevance is explicit rather than inferred from "createdAt + query text",
  // which is what made it unreachable from the UI.
  relevance: { sortBy: 'relevance', order: 'desc' },
};

const PASSTHROUGH = [
  'category', 'page', 'minPrice', 'maxPrice', 'inStock',
  'isFeatured', 'isFastMoving', 'rating', 'vehicleMake', 'vehicleModel', 'brand',
];

/**
 * The search term, under either spelling, normalized to ONE name.
 *
 * The storefront's shareable URLs use `q`; older links and the suggestion
 * dropdown use `search`. This page read only `search`, while the filter sidebar
 * forwards the WHOLE query string to /products/facets — so `/products?q=bmw` ran
 * the grid over all 928 products beside a panel counting the 54 real matches.
 *
 * Normalized here rather than passed through as two params so that everything
 * downstream keyed on `search` — the analytics list-view event in particular —
 * keeps working instead of silently reporting a search as an unfiltered browse.
 * Mirrors resolveSearchTerm on the backend, including the falsy fallthrough, and
 * the search page's own q→search normalization.
 */
export const resolveTerm = (params: Record<string, string>): string =>
  params.q || params.search || '';

/**
 * The page number a listing URL asks for. Anything that is not a whole number of 1 or
 * more — `abc`, `-1`, `0`, `1.5`, `2x`, empty — is page 1.
 *
 * Those used to go to the backend as typed, which answered 200 with an empty grid
 * ("No products match your filters") for a URL that should simply be the first page.
 * Strict on purpose: `parseInt('2x')` would quietly read as page 2.
 */
export function parsePageParam(raw: string | null | undefined): number {
  if (!raw || !/^\d+$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/**
 * Is the requested page past the last one?
 *
 * Only when the page count is KNOWN: a failed or malformed fetch (`data` undefined, no
 * `pages`) renders the listing as before and lets the client retry — a backend hiccup
 * must never turn a real page into "not found". A filter that matches nothing has 0
 * pages; its page 1 is still a valid (empty) listing, so the floor is 1.
 *
 * Lives here, not in the page file: Next allows a page module to export only its
 * own fields (default, metadata, …) and fails the build on anything else.
 */
export function isPastLastPage(page: number, data: ProductsData | undefined): boolean {
  const pages = data?.pagination?.pages;
  if (typeof pages !== 'number' || !Number.isFinite(pages)) return false;
  return page > Math.max(1, pages);
}

/**
 * Did the backend refuse the PAGE NUMBER itself?
 *
 * The API caps pagination depth and answers a deep page (e.g. `?page=999`) with a 400
 * whose `errors` name the `page` field, rather than an empty page with a page count.
 * A page the backend will never serve is not a page — the same answer as one past
 * the end. Any other 400 (a bad filter value) is NOT this: only an error on `page`.
 */
export function isPageRefused(status: number, body: unknown): boolean {
  if (status !== 400 || !body || typeof body !== 'object') return false;
  const errors = (body as { errors?: unknown }).errors;
  return Array.isArray(errors) && errors.some((e) => (e as { field?: unknown } | null)?.field === 'page');
}

/** Turn the page's raw searchParams into the backend query string. */
export function buildProductsQuery(params: Record<string, string>): string {
  const q = new URLSearchParams();
  PASSTHROUGH.forEach((k) => {
    if (!params[k]) return;
    // Server render and client hook both come through here, so a junk `page` is
    // page 1 on both — and the server-fetched first page still seeds the client.
    q.append(k, k === 'page' ? String(parsePageParam(params[k])) : params[k]);
  });
  const term = resolveTerm(params);
  if (term) q.append('search', term);
  if (params.showAll === 'true') q.append('limit', '500');
  const sort = SORTS[params.sort ?? 'createdAt_desc'] ?? SORTS.createdAt_desc;
  q.append('sortBy', sort.sortBy);
  q.append('order', sort.order);
  return q.toString();
}

/** Normalize the backend `/products` response into ProductsData. */
export function normalizeProductsResponse(
  data: (Record<string, unknown> & { products?: Product[] }) | null | undefined,
): ProductsData {
  if (data && data.products) {
    const { total, pages, currentPage, hasNext, hasPrev, count } = data as Record<string, number | boolean>;
    return {
      products: data.products,
      pagination: { total, pages, currentPage, hasNext, hasPrev, count } as PaginationType,
    };
  }
  return { products: [], pagination: {} as PaginationType };
}
