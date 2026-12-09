/**
 * Query keys + one helper that writes a server-returned listing into every
 * cache that shows it. Called only with the SERVER's reply — never a guess.
 */
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { Listing, Page } from '../api';

export const listingsKey = (status?: string, q = '', stock = '') => ['listings', status ?? 'all', q, stock] as const;
export const listingKey = (id: string) => ['listing', id] as const;
export const dashboardKey = ['dashboard'] as const;
/** Every stock report (any date range): stale after any stock change. */
export const stockReportRoot = ['stock-report'] as const;
/** The reorder list is built from the product pages, so it goes stale whenever they do. */
export const reorderKey = ['reorder'] as const;

export function storeListing(qc: QueryClient, l: Listing) {
  qc.setQueryData(listingKey(l.id), l);
  qc.setQueriesData<InfiniteData<Page<Listing>>>({ queryKey: ['listings'] }, (data) =>
    data
      ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((x) => (x.id === l.id ? l : x)) })) }
      : data,
  );
  void qc.invalidateQueries({ queryKey: reorderKey });
}

/** After create / status change the list order or filter membership may change. */
export function refreshLists(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: dashboardKey });
  void qc.invalidateQueries({ queryKey: stockReportRoot });
  void qc.invalidateQueries({ queryKey: reorderKey });
  return qc.invalidateQueries({ queryKey: ['listings'] });
}
