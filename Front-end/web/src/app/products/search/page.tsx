import { Suspense } from 'react';
import StorePageHeader from '@/components/store/StorePageHeader';
import { searchQueryKey, toSearchParamRecord, type SearchParamRecord } from '@/lib/searchProducts';
import SearchClient from './SearchClient';
import { getInitialSearchPage } from './initialSearchPage';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Search results, first page rendered on the server.
 *
 * This page used to be entirely client-side: a phone saw an empty shell until the
 * JS had loaded, hydrated and called the API (6–7 s on a throttled phone). Now the
 * shell and a skeleton stream at once, and page 1 follows from the server as soon
 * as the API answers — no JS needed to see products. Every later page, sorting
 * and filtering still run in SearchClient.
 *
 * The Suspense boundary is keyed by the search, so changing the term, sort or a
 * filter shows the skeleton straight away rather than holding the old results on
 * screen while the server works (App Router navigations are transitions, which
 * keep an already-shown boundary's content until the new one is ready).
 */
export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const params = toSearchParamRecord(await searchParams);
  const term = params.q || params.search || '';
  return (
    <Suspense key={searchQueryKey(params)} fallback={<SearchSkeleton term={term} />}>
      <SearchResults params={params} />
    </Suspense>
  );
}

async function SearchResults({ params }: { params: SearchParamRecord }) {
  const initial = await getInitialSearchPage(params);
  return <SearchClient initial={initial} />;
}

/** Same frame as SearchClient's loading state, so the swap does not move anything. */
function SearchSkeleton({ term }: { term: string }) {
  return (
    <div className="sp sh-theme" aria-busy="true">
      <StorePageHeader
        crumbs={[{ label: 'Search' }]}
        title={term ? <>Results for <span className="text-gold">“{term}”</span></> : 'Search results'}
        aside={term ? 'Searching…' : undefined}
      />
      <div className="sp-wrap">
        <div className="flex gap-6 pt-6">
          <aside className="hidden w-64 shrink-0 lg:block">
            <div className="h-96 rounded-xl bg-white p-5 shadow-sm" />
          </aside>
          <div className="min-w-0 flex-1">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 shadow-sm">
              <p className="text-[14px] text-ink-muted">Loading products…</p>
              <div className="h-9" />
            </div>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }, (_, index) => (
                <div key={index} className="overflow-hidden rounded-xl border border-hairline bg-white">
                  <div className="aspect-square animate-pulse bg-obsidian-deep" />
                  <div className="space-y-3 p-4">
                    <div className="h-4 w-3/4 animate-pulse rounded bg-obsidian-deep" />
                    <div className="h-5 w-1/2 animate-pulse rounded bg-obsidian-deep" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
