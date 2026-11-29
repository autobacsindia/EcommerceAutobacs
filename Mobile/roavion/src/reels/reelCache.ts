/**
 * Pure helpers for updating cached reel pages (React Query infinite data).
 * Kept free of React so they can be unit-tested with `npm test`.
 */
import type { Reel, ReelPage } from '../api/reels';

export interface PagedReels {
  pages: ReelPage[];
  pageParams: unknown[];
}

/** Apply `change` to the reel with `id` in every page; untouched pages keep identity. */
export function patchReelInPages<T extends PagedReels>(data: T | undefined, id: string, change: (r: Reel) => Reel): T | undefined {
  if (!data) return data;
  let touched = false;
  const pages = data.pages.map((p) => {
    if (!p.reels.some((r) => r.id === id)) return p;
    touched = true;
    return { ...p, reels: p.reels.map((r) => (r.id === id ? change(r) : r)) };
  });
  return touched ? { ...data, pages } : data;
}

/** Like state after a toggle: an exact server count wins; otherwise ±1, never below 0. */
export function withLike(r: Reel, liked: boolean, exactCount?: number): Reel {
  if (exactCount != null) return { ...r, viewerLiked: liked, likeCount: exactCount };
  if (r.viewerLiked === liked) return r;
  return { ...r, viewerLiked: liked, likeCount: Math.max(0, r.likeCount + (liked ? 1 : -1)) };
}

export function withSaved(r: Reel, saved: boolean): Reel {
  return r.viewerSaved === saved ? r : { ...r, viewerSaved: saved };
}
