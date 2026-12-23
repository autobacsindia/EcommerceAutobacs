/**
 * Live visitor counts, shared between the engine (livePresence.ts) and the badges.
 *
 * A tiny external store, not context: a new number every 20 s re-renders the badge that
 * shows it and nothing else on the page. Kept apart from the engine so the product page
 * bundle carries only this file; the engine is its own chunk, loaded after idle.
 */
import { useSyncExternalStore } from 'react';

export interface LiveCounts {
  /** People on the website now; null = nothing to show. */
  site: number | null;
  /** People viewing `productId` now; null = nothing to show. */
  product: number | null;
  productId: string | null;
  /** People who visited in the last 7 days (a real, dated figure); null = nothing to show. */
  week: number | null;
  /** People who viewed `productId` in the last 28 days (real, dated); null = nothing to show. */
  viewers: number | null;
}

export const NO_COUNTS: LiveCounts = Object.freeze({ site: null, product: null, productId: null, week: null, viewers: null });

let counts: LiveCounts = NO_COUNTS;
let viewing: string | null = null;
const countListeners = new Set<() => void>();
const viewingListeners = new Set<() => void>();

const subscribe = (set: Set<() => void>) => (listener: () => void) => {
  set.add(listener);
  return () => { set.delete(listener); };
};
const subscribeCounts = subscribe(countListeners);

export function setLiveCounts(next: LiveCounts): void {
  if (next.site === counts.site && next.week === counts.week && next.viewers === counts.viewers && next.product === counts.product && next.productId === counts.productId) return;
  counts = next;
  countListeners.forEach((l) => l());
}

/** The product page on screen, if any. */
export const viewingProduct = () => viewing;
export const onViewingChange = subscribe(viewingListeners);

/** Called by the product page while it is mounted. Returns its undo. */
export function viewProduct(productId: string): () => void {
  const set = (next: string | null) => {
    if (viewing === next) return;
    viewing = next;
    viewingListeners.forEach((l) => l());
  };
  set(productId);
  // The next product may already have taken over: only clear what is still ours.
  return () => { if (viewing === productId) set(null); };
}

export const useLiveSiteCount = (): number | null =>
  useSyncExternalStore(subscribeCounts, () => counts.site, () => null);

export const useWeeklyVisitors = (): number | null =>
  useSyncExternalStore(subscribeCounts, () => counts.week, () => null);

/** Never another product's number: null until the answer for THIS product is in. */
export const useLiveProductCount = (productId: string): number | null =>
  useSyncExternalStore(subscribeCounts, () => (counts.productId === productId ? counts.product : null), () => null);

/** Same rule for the 28-day figure. */
export const useProductViewers = (productId: string): number | null =>
  useSyncExternalStore(subscribeCounts, () => (counts.productId === productId ? counts.viewers : null), () => null);
