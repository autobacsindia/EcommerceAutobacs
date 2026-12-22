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
/** Godowns with their units: stale after any stock change. */
export const godownsKey = ['godowns'] as const;
/** A product's serial list, and single-serial lookups. */
export const serialsRoot = ['serials'] as const;
/** Sales insights (any period, all or one product). */
export const salesRoot = ['sales'] as const;
/** The stock-take list and each take's report. */
export const takesRoot = ['stock-takes'] as const;
/** Barcode / SKU lookups (Scan to check, Receive / Count): ['scan', code]. */
export const scanRoot = ['scan'] as const;

/** Everything a stock move can change, besides the product itself. */
export function afterStockMove(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['stock-moves'] });
  void qc.invalidateQueries({ queryKey: dashboardKey });
  void qc.invalidateQueries({ queryKey: stockReportRoot });
  void qc.invalidateQueries({ queryKey: ['listings'] });
  void qc.invalidateQueries({ queryKey: reorderKey });
  void qc.invalidateQueries({ queryKey: godownsKey });
  void qc.invalidateQueries({ queryKey: serialsRoot });
  void qc.invalidateQueries({ queryKey: salesRoot });
  void qc.invalidateQueries({ queryKey: takesRoot });
  // Scan lookups ("You have N now", Scan to check) show quantities too.
  void qc.invalidateQueries({ queryKey: scanRoot });
}

export function storeListing(qc: QueryClient, l: Listing) {
  qc.setQueryData(listingKey(l.id), l);
  // Only paged lists (useInfiniteQuery) are patched; anything else under
  // ['listings'] is left alone rather than crashing a save the server already made.
  qc.setQueriesData<InfiniteData<Page<Listing>>>({ queryKey: ['listings'] }, (data) =>
    data && Array.isArray(data.pages)
      ? { ...data, pages: data.pages.map((p) => ({ ...p, items: (p.items ?? []).map((x) => (x.id === l.id ? l : x)) })) }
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
