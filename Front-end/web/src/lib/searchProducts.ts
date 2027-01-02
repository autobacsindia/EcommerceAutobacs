/**
 * The product-search query, shared by the search page's server component (which
 * renders the first page into the HTML) and its client component (which loads
 * every page after that, and any page the server could not).
 *
 * No 'use client' on purpose: page.tsx must be able to CALL these. A function
 * exported from a client module is only a reference on the server.
 *
 * Why the server renders the first page: the search page used to be client-only,
 * so a phone saw an empty shell until the JS bundle had loaded, hydrated and made
 * its own API call — measured 6–7 s to the first product on a throttled phone,
 * against ~1.5 s on the server-rendered /products.
 *
 * Server and client MUST build the same query; otherwise the client's later pages
 * would continue a different list from the one the server rendered.
 */

/** URL params as a plain record (what both `searchParams` shapes reduce to). */
export type SearchParamRecord = Record<string, string | undefined>;

/**
 * The params that decide what a search returns: exactly the ones
 * `buildSearchProductsQuery` reads (a test keeps the two in step).
 *
 * Everything else must not count as a different search:
 * - `shown` is how many "Show more" pages are on screen (so Back can rebuild them).
 * - Tracking tags (fbclid, gclid, utm_* …): some in-app browsers hide them from the
 *   page, so its URL differs from the one the server saw.
 */
const SEARCH_PARAMS: readonly string[] = [
  'q', 'search', 'category', 'brand', 'vehicleMake', 'vehicleModel',
  'minPrice', 'maxPrice', 'inStock', 'rating', 'sort',
];

/** Next's server `searchParams` values may be arrays (`?q=a&q=b`); the browser reads the first. */
export function toSearchParamRecord(
  input: Record<string, string | string[] | undefined> | Pick<URLSearchParams, 'keys' | 'get'>,
): SearchParamRecord {
  // Duck-typed: Next's ReadonlyURLSearchParams and test doubles both qualify.
  if (typeof (input as URLSearchParams).keys === 'function' && typeof (input as URLSearchParams).get === 'function') {
    const params = input as URLSearchParams;
    const out: SearchParamRecord = {};
    for (const key of Array.from(new Set(params.keys()))) out[key] = params.get(key) ?? undefined;
    return out;
  }
  const out: SearchParamRecord = {};
  for (const [key, value] of Object.entries(input as Record<string, string | string[] | undefined>)) {
    out[key] = Array.isArray(value) ? value[0] : value;
  }
  return out;
}

/**
 * Identity of a search: the params that change its results, in a stable order.
 * The server tags its first page with this, and the client only uses that page
 * when its own key matches — so a stale server page can never stand in for a
 * different search.
 */
export function searchQueryKey(params: SearchParamRecord): string {
  const entries = Object.entries(params)
    .filter(([key, value]) => value !== undefined && SEARCH_PARAMS.includes(key))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) as [string, string][];
  return new URLSearchParams(entries).toString();
}

/** Query string for `/products` for one page of this search. */
export function buildSearchProductsQuery(params: SearchParamRecord, page: number): string {
  const queryParams = new URLSearchParams();

  // Accept the search term under either `q` (RedesignNav / standard, shareable
  // URLs) or `search` (SearchSuggestions, "did you mean", legacy links). The
  // backend expects `search`, so normalize to it here. Without this, a
  // `?q=storm` URL sent no term and the API returned the entire catalog.
  const term = params.q ?? params.search;

  if (params.category) queryParams.append('category', params.category);
  if (term) queryParams.append('search', term);
  queryParams.append('page', String(page));
  if (params.minPrice) queryParams.append('minPrice', params.minPrice);
  if (params.maxPrice) queryParams.append('maxPrice', params.maxPrice);
  if (params.inStock) queryParams.append('inStock', params.inStock);
  if (params.rating) queryParams.append('rating', params.rating);
  if (params.brand) queryParams.append('brand', params.brand);
  if (params.vehicleMake) queryParams.append('vehicleMake', params.vehicleMake);
  if (params.vehicleModel) queryParams.append('vehicleModel', params.vehicleModel);

  switch (params.sort) {
    case 'price_asc':      queryParams.append('sortBy', 'price');         queryParams.append('order', 'asc');  break;
    case 'price_desc':     queryParams.append('sortBy', 'price');         queryParams.append('order', 'desc'); break;
    case 'name_asc':       queryParams.append('sortBy', 'name');          queryParams.append('order', 'asc');  break;
    case 'createdAt_desc': queryParams.append('sortBy', 'createdAt');     queryParams.append('order', 'desc'); break;
    case 'rating_desc':    queryParams.append('sortBy', 'averageRating'); queryParams.append('order', 'desc'); break;
    case 'sales_desc':     queryParams.append('sortBy', 'salesScore');    queryParams.append('order', 'desc'); break;
    // Relevance is an EXPLICIT sort. It used to be inferred from "sortBy=createdAt
    // plus query text", which meant there was no way to ask for it and no way back
    // to it once another sort was chosen.
    case 'relevance':      queryParams.append('sortBy', 'relevance');     break;
    default: break;
  }

  return queryParams.toString();
}

/** One page of results, as the search page uses it. */
export interface SearchPageResult<P = SearchCardProduct> {
  products: P[];
  total: number;
  hasNext: boolean;
  /** No exact match — the backend widened recall. Shown to the shopper. */
  relaxed: boolean;
  /** "Did you mean" — computed by the backend on the results path. */
  corrections: { original?: string; suggested: string }[];
  /** How a misspelled or joined-up search was read, e.g. "foam sell" → "foam cell". */
  correctedQuery: { original: string; corrected: string } | null;
  /** Popular products for a search that matched nothing. Never matches — label them. */
  suggestedProducts: P[];
}

/** The `/products` response, reshaped. Pagination is at the top level of the body. */
export function normalizeSearchResponse<P>(body: unknown): SearchPageResult<P> {
  const b = (body ?? {}) as {
    products?: unknown;
    total?: unknown;
    hasNext?: unknown;
    relaxed?: unknown;
    corrections?: unknown;
    correctedQuery?: SearchPageResult['correctedQuery'];
    suggestedProducts?: unknown;
  };
  return {
    products: Array.isArray(b.products) ? (b.products as P[]) : [],
    total: typeof b.total === 'number' ? b.total : 0,
    hasNext: Boolean(b.hasNext),
    relaxed: Boolean(b.relaxed),
    corrections: Array.isArray(b.corrections) ? (b.corrections as SearchPageResult['corrections']) : [],
    correctedQuery: b.correctedQuery?.corrected ? b.correctedQuery : null,
    suggestedProducts: Array.isArray(b.suggestedProducts) ? (b.suggestedProducts as P[]) : [],
  };
}

/**
 * The fields a search result CARD renders (ProductGrid → StoreProductCard),
 * including what the festival-offer price needs. Everything the server hands the
 * client is inlined into the HTML, and the list API returns whole documents
 * (~93 KB for 20 products), so it is trimmed to this.
 *
 * Unlike the category page, the search page does NOT refetch on mount, so this
 * list must be complete: a field missing here is missing from the card. The
 * festival fields matter most — without them a card shows the pre-offer price.
 */
const SEARCH_CARD_FIELDS = [
  '_id',
  'name',
  'slug',
  'price',
  'originalPrice',
  'priceMin',
  'priceMax',
  'productType',
  'images',
  'stock',
  'averageRating',
  'totalReviews',
  'isFeatured',
  'isNew',
  'category',
  'categories',
  'brand',
  'brandSlug',
  'festivalOfferSetting',
  'festivalOfferVariantSettings',
] as const;

export type SearchCardProduct = Record<string, unknown> & { _id: string };

export function toSearchCardProduct(product: Record<string, unknown>): SearchCardProduct {
  const card: Record<string, unknown> = {};
  for (const key of SEARCH_CARD_FIELDS) {
    if (key in product) card[key] = product[key];
  }
  // A variable product's card prices its cheapest model; only id + price are read.
  if (Array.isArray(product.variants)) {
    card.variants = (product.variants as Record<string, unknown>[])
      .filter((v) => v && typeof v === 'object')
      .map((v) => ({ _id: v._id, price: v.price }));
  }
  return card as SearchCardProduct;
}

/** The server-rendered first page, tagged with the search it answers. */
export interface InitialSearchPage {
  queryKey: string;
  result: SearchPageResult;
}
