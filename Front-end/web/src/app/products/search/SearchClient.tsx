'use client';

import Link from 'next/link';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { SlidersHorizontal, X } from 'lucide-react';
import ProductGrid from '@/components/products/ProductGrid';
import Filters from '@/components/products/redesign/Filters';
import StorePageHeader from '@/components/store/StorePageHeader';
import apiClient from '@/lib/api';
import { trackViewItemList } from '@/lib/analytics';
import {
  buildSearchProductsQuery,
  normalizeSearchResponse,
  searchQueryKey,
  toSearchParamRecord,
  type InitialSearchPage,
  type SearchPageResult,
  type SearchParamRecord,
} from '@/lib/searchProducts';

/** Shown instead of "no results" when the search itself failed — the two must never look alike. */
export const SEARCH_LOAD_FAILED = 'We couldn’t load the results. Check your connection and try again.';

/** How many "Show more" pages Back may rebuild. */
const MAX_RESTORED_PAGES = 10;

async function getProducts(params: SearchParamRecord, page: number): Promise<SearchPageResult<any>> {
  const endpoint = `/products?${buildSearchProductsQuery(params, page)}`;
  try {
    return normalizeSearchResponse<any>(await apiClient.get(endpoint));
  } catch (error: any) {
    if (error.name !== 'AbortError') {
      console.error('Error fetching products:', {
        error: error.message || error.toString(),
        name: error.name,
        endpoint,
        timestamp: new Date().toISOString()
      });
    }
    throw error;
  }
}

interface SearchClientProps {
  /**
   * Page 1 as the server rendered it, or null when it could not (slow or failed
   * API) — then this component loads it itself, exactly as it did before.
   */
  initial?: InitialSearchPage | null;
}

export default function SearchClient({ initial = null }: SearchClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  /*
    "Show more" must survive a visit to a product and back. How many pages are on
    screen is kept in the address (`shown`), and the scroll position in session
    storage — so Back rebuilds the same list and lands on the same product instead
    of dropping the shopper on page 1. `shown` is not part of the search itself:
    the fetch below keys on everything EXCEPT it, so writing it never refetches.
  */
  const queryKey = useMemo(() => searchQueryKey(toSearchParamRecord(searchParams)), [searchParams]);
  const scrollKey = `search-scroll:${queryKey}`;

  // Use the server's page 1 only for the exact search it answers.
  const seed = initial && initial.queryKey === queryKey ? initial.result : null;

  const [products, setProducts]     = useState<any[]>(seed?.products ?? []);
  const [total, setTotal]           = useState(seed?.total ?? 0);
  /** Size of page 1, used to tell "there was more than one page" from "there wasn't". */
  const [firstPageSize, setFirstPageSize] = useState(seed?.products.length ?? 0);
  const [hasNext, setHasNext]       = useState(seed?.hasNext ?? false);
  const [loading, setLoading]       = useState(!seed);
  const [loadingMore, setLoadingMore] = useState(false);
  // Set when page 1 could not be loaded. Without it a failed or timed-out search
  // fell through to "No products found" — telling the shopper we have nothing,
  // when really we never got an answer.
  const [loadError, setLoadError]   = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  // Bumped by "Try again" to re-run the load effect.
  const [reloadKey, setReloadKey]   = useState(0);
  const [corrections, setCorrections] = useState<SearchPageResult['corrections']>(
    seed && seed.products.length === 0 ? seed.corrections : [],
  );
  // True when the backend found no exact match and widened recall to return
  // related products. Shown to the shopper — presenting widened results as if
  // they were direct hits is what makes a search feel broken.
  const [relaxed, setRelaxed]       = useState(seed?.relaxed ?? false);
  // Set when the search was read as something other than what was typed.
  const [readAs, setReadAs]         = useState(seed?.correctedQuery?.corrected ?? null);
  // Offered under "nothing found". Kept apart from `products`: these are not matches.
  const [popular, setPopular]       = useState<any[]>(seed?.suggestedProducts ?? []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pageRef = useRef(1);
  /** The search whose page 1 is already on screen from the server (consumed once). */
  const seededKeyRef = useRef<string | null>(seed ? queryKey : null);

  const currentSort = searchParams.get('sort') || 'relevance';
  const searchTerm  = searchParams.get('q') || searchParams.get('search') || '';

  // Load page 1 (plus any restored "Show more" pages) whenever the search changes.
  useEffect(() => {
    let isMounted = true;
    pageRef.current = 1;

    const resolved = Object.fromEntries(new URLSearchParams(queryKey).entries()) as SearchParamRecord;
    const shown = Math.min(MAX_RESTORED_PAGES, Math.max(1, Number(new URLSearchParams(window.location.search).get('shown')) || 1));

    // The server already rendered page 1 of this exact search: keep it on screen,
    // and only fetch the extra pages Back has to rebuild. A search the shopper
    // changes to afterwards, or a "Try again", loads normally.
    const seeded = seededKeyRef.current === queryKey && reloadKey === 0;
    seededKeyRef.current = null;

    const fetchData = async () => {
      if (seeded) {
        trackViewItemList({
          listType: 'search',
          listName: resolved.q || resolved.search || resolved.brand || resolved.category,
          searched: resolved.q || resolved.search,
          itemCount: initial?.result.products.length ?? 0,
        });
        if (shown <= 1 || !initial?.result.hasNext) return;
      } else {
        setLoading(true);
        setLoadError(false);
        setProducts([]);
      }
      setLoadMoreError(false);

      try {
        // Coming back to a list that had "Show more" pages open: load them again —
        // all at once, not one after another. Measured on production: an uncached
        // page takes 1.7–3.8 s, so three pages in sequence kept the shopper waiting
        // ~8 s on Back; in parallel it is the slowest single page. Same number of
        // requests either way (well inside the 40-per-10s search burst limit).
        const firstFetched = seeded ? 2 : 1;
        const settled = await Promise.allSettled(
          Array.from({ length: shown - firstFetched + 1 }, (_, i) => getProducts(resolved, firstFetched + i)),
        );
        if (!isMounted) return;

        let result: SearchPageResult<any>;
        if (seeded) {
          result = initial!.result;
        } else {
          if (settled[0].status === 'rejected') throw settled[0].reason;
          result = settled[0].value;
        }

        const firstPage: any[] = result.products;
        let fetched: any[] = firstPage;
        let more = result.hasNext;
        let last = result;
        // Pages are joined in order and stop at the first gap: a page that failed
        // leaves "Show more" to fetch it, so nothing is skipped or duplicated.
        for (let page = 2; page <= shown && more; page += 1) {
          const next = settled[page - firstFetched];
          if (!next || next.status !== 'fulfilled') break;
          fetched = [...fetched, ...next.value.products];
          more = next.value.hasNext;
          last = next.value;
          pageRef.current = page;
        }
        setProducts(fetched);
        // Measured, not assumed. This page never sends `limit`, so the page size is
        // whatever the backend defaults to — and that default differs per engine.
        // A hardcoded constant here was wrong for years (12 against a real 20) and
        // would quietly go wrong again on any engine or default change.
        setFirstPageSize(firstPage.length);
        setTotal(result.total);
        setHasNext(last.hasNext);
        setRelaxed(result.relaxed);
        setReadAs(result.correctedQuery?.corrected ?? null);
        setPopular(result.suggestedProducts);

        if (!seeded) {
          trackViewItemList({
            listType: 'search',
            listName: resolved.q || resolved.search || resolved.brand || resolved.category,
            searched: resolved.q || resolved.search,
            itemCount: fetched.length,
          });
        }

        // Corrections arrive WITH the results rather than from a second request to
        // /products/suggestions — one probe per search, on the real hit count.
        setCorrections(searchTerm && fetched.length === 0 ? result.corrections : []);
      } catch (error: any) {
        if (error.name !== 'AbortError' && isMounted) {
          console.error('Error in search page:', {
            message: error.message || 'Unknown error',
            name: error.name,
            timestamp: new Date().toISOString()
          });
          setProducts([]);
          setTotal(0);
          setHasNext(false);
          setCorrections([]);
          setRelaxed(false);
          setReadAs(null);
          setPopular([]);
          setLoadError(true);
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchData().then(() => {
      // Back to where the shopper was (saved as they scrolled), once the rows exist.
      try {
        const y = Number(sessionStorage.getItem(scrollKey));
        if (isMounted && y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
      } catch { /* storage blocked — just start at the top */ }
    });
    return () => { isMounted = false; };
    // queryKey, not searchParams: writing `shown` must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, reloadKey]);

  // Remember the scroll position for this search (throttled), for the way back.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        try { sessionStorage.setItem(scrollKey, String(window.scrollY)); } catch { /* ignore */ }
      }, 200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (t) clearTimeout(t); };
  }, [scrollKey]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasNext) return;
    setLoadingMore(true);
    setLoadMoreError(false);
    const nextPage = pageRef.current + 1;
    const resolved = Object.fromEntries(new URLSearchParams(queryKey).entries()) as SearchParamRecord;

    try {
      const result = await getProducts(resolved, nextPage);
      setProducts(prev => [...prev, ...result.products]);
      setTotal(result.total);
      setHasNext(result.hasNext);
      setRelaxed(result.relaxed);
      pageRef.current = nextPage;
      // Record it in the address (no navigation, no refetch) so Back restores it.
      const url = new URL(window.location.href);
      url.searchParams.set('shown', String(nextPage));
      window.history.replaceState(window.history.state, '', url.toString());
    } catch (error: any) {
      if (error.name !== 'AbortError') {
        console.error('Error loading more products:', {
          message: error.message || 'Unknown error',
          timestamp: new Date().toISOString()
        });
        setLoadMoreError(true);
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSortChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const sortValue = e.target.value;
    const currentParams = new URLSearchParams(searchParams.toString());
    currentParams.delete('shown'); // a new search starts on page 1
    currentParams.delete('sort');
    if (sortValue !== 'relevance') currentParams.set('sort', sortValue);
    currentParams.delete('page');
    router.push(`/products/search?${currentParams.toString()}`);
  };

  const handleCorrectionClick = (correctedTerm: string) => {
    const currentParams = new URLSearchParams(searchParams.toString());
    currentParams.delete('shown'); // a new search starts on page 1
    // Write the term under the canonical `q` and clear any legacy `search` so the
    // two can't disagree (the page reads `q` first).
    currentParams.set('q', correctedTerm);
    currentParams.delete('search');
    router.push(`/products/search?${currentParams.toString()}`);
  };

  const remaining = Math.max(0, total - products.length);

  return (
    <div className="sp sh-theme">
      <StorePageHeader
        crumbs={[{ label: 'Search' }]}
        title={searchTerm ? <>Results for <span className="text-gold">“{searchTerm}”</span></> : 'Search results'}
      />

      <div className="sp-wrap">
        <div className="flex gap-6 pt-6">
          {/* Filters Sidebar */}
          <aside className="hidden w-64 shrink-0 lg:block">
            <div className="rounded-xl bg-white p-5 shadow-sm">
              <Filters basePath="/products/search" />
            </div>
          </aside>

          {/* Products Grid */}
          <div className="min-w-0 flex-1">
            {/* Relaxed-recall notice. Only meaningful when the widened search
                actually returned something — with zero results the empty state
                already says there are none. */}
            {relaxed && !loading && products.length > 0 && (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3" role="status">
                <p className="text-[14px] text-amber-900">
                  No exact matches for <strong>“{readAs ?? searchTerm}”</strong> — showing related results.
                </p>
              </div>
            )}

            {readAs && !relaxed && !loading && products.length > 0 && (
              <p className="mb-4 text-[15px] text-ink" role="status">
                Showing results for <strong>{readAs}</strong>
              </p>
            )}

            {/* "Did you mean?" suggestions */}
            {corrections.length > 0 && (
              <div className="mb-4 rounded-xl bg-gold/10 px-4 py-3">
                <p className="text-[15px] text-ink">
                  Did you mean:
                  {corrections.map((correction, index) => (
                    <span key={index}>
                      {index > 0 && ', '}
                      <button
                        onClick={() => handleCorrectionClick(correction.suggested)}
                        className="ml-1 font-semibold text-gold underline hover:text-[#0b6b3c]"
                      >
                        {correction.suggested}
                      </button>
                    </span>
                  ))}?
                </p>
              </div>
            )}

            {/* Results Header */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 shadow-sm">
              <p className="text-[14px] text-ink-muted">
                {loading ? (
                  'Loading products…'
                ) : loadError ? (
                  'Results unavailable'
                ) : products.length > 0 ? (
                  <>
                    Showing <span className="font-semibold text-ink">{products.length}</span>
                    {total > products.length ? <> of <span className="font-semibold text-ink">{total}</span></> : ''}
                    {' '}result{products.length !== 1 ? 's' : ''}
                  </>
                ) : (
                  'No products found'
                )}
              </p>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex items-center gap-2 rounded-full border border-hairline bg-white px-4 py-2 text-[14px] font-semibold text-ink transition-colors hover:border-gold hover:text-gold lg:hidden"
                >
                  <SlidersHorizontal className="h-4 w-4" /> Filters
                </button>

                {/* Sort Dropdown */}
                <label htmlFor="sort" className="flex items-center gap-2 text-[14px] text-ink-muted">
                  <span className="hidden sm:inline">Sort by</span>
                  <select
                    id="sort"
                    className="rounded-full border border-hairline bg-white px-4 py-2 text-[14px] font-medium text-ink outline-none focus:border-gold"
                    value={currentSort}
                    onChange={handleSortChange}
                    disabled={loading}
                  >
                    <option value="relevance">Relevance</option>
                    <option value="sales_desc">Best Selling</option>
                    <option value="createdAt_desc">Newest</option>
                    <option value="price_asc">Price: Low to High</option>
                    <option value="price_desc">Price: High to Low</option>
                    <option value="name_asc">Name: A–Z</option>
                    <option value="rating_desc">Top rated</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Loading skeleton */}
            {loading ? (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
                {[...Array(8)].map((_, index) => (
                  <div key={index} className="overflow-hidden rounded-xl border border-hairline bg-white">
                    <div className="aspect-square animate-pulse bg-obsidian-deep" />
                    <div className="space-y-3 p-4">
                      <div className="h-4 w-3/4 animate-pulse rounded bg-obsidian-deep" />
                      <div className="h-5 w-1/2 animate-pulse rounded bg-obsidian-deep" />
                    </div>
                  </div>
                ))}
              </div>
            ) : loadError ? (
              <div className="sp-card sp-empty" role="alert">
                <p className="sp-empty-title">Something went wrong</p>
                <p>{SEARCH_LOAD_FAILED}</p>
                <div className="flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setReloadKey((k) => k + 1)}
                    className="sh-btn sh-btn-primary"
                  >
                    Try again
                  </button>
                </div>
              </div>
            ) : products.length > 0 ? (
              <>
                <ProductGrid products={products} />

                {loadMoreError && (
                  <p className="mt-8 text-center text-sm text-ink-muted" role="alert">
                    Couldn’t load more products. Tap the button to try again.
                  </p>
                )}

                {/* Load More */}
                {hasNext && (
                  <div className="mt-8 flex justify-center">
                    <button
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="sh-btn sh-btn-primary sh-btn-lg disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {loadingMore ? (
                        <>
                          <svg className="h-4 w-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                          </svg>
                          Loading…
                        </>
                      ) : (
                        `Load more (${remaining} more product${remaining !== 1 ? 's' : ''})`
                      )}
                    </button>
                  </div>
                )}

                {!hasNext && firstPageSize > 0 && total > firstPageSize && (
                  <p className="mt-8 text-center text-sm text-ink-muted">
                    All {total} products loaded
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="sp-card sp-empty">
                  <p className="sp-empty-title">No products found matching your criteria</p>
                  <p>Check the spelling, try a shorter term, or ask us — we can often source the part.</p>
                  <div className="flex flex-wrap justify-center gap-3">
                    <Link href="/products" className="sh-btn sh-btn-outline">Browse all products</Link>
                    <Link href="/consultation" className="sh-btn sh-btn-primary">Ask a specialist</Link>
                  </div>
                </div>
                {popular.length > 0 && (
                  <section className="mt-8" aria-labelledby="popular-heading">
                    <h2 id="popular-heading" className="text-[18px] font-bold text-ink">Popular products</h2>
                    <p className="mb-4 text-[14px] text-ink-muted">
                      Suggestions from our best sellers. These are not matches for “{searchTerm}”.
                    </p>
                    <ProductGrid products={popular} />
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Mobile filter drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[100] lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setDrawerOpen(false)} aria-hidden />
          <div className="absolute inset-y-0 left-0 flex w-[86vw] max-w-sm flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
              <span className="text-[17px] font-bold text-ink">Filters</span>
              <button onClick={() => setDrawerOpen(false)} aria-label="Close filters" className="grid h-9 w-9 place-items-center rounded-full text-ink-muted hover:bg-obsidian-deep hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <Filters basePath="/products/search" onApplied={() => setDrawerOpen(false)} />
            </div>
            {/* Result count on the CTA. A bottom-sheet filter panel without one
                forces the shopper to close it just to learn whether the filter
                they picked left anything — the count is what makes the drawer
                usable rather than a guess. */}
            <div className="border-t border-hairline p-4">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="w-full rounded-full bg-gold px-4 py-3 text-[15px] font-bold text-white"
              >
                {typeof total === 'number' ? `Show ${total} ${total === 1 ? 'result' : 'results'}` : 'Show results'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
