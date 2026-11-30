/**
 * React Query wiring for reels: the cursor-paginated feed, the viewer's saved
 * reels, the creator's own reels, likes and saves.
 *
 * Likes and saves are optimistic (cheap and reversible, like a wishlist) and roll
 * back if the server refuses. Nothing about money is optimistic here.
 */
import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { fetchMyReels, fetchReels, fetchSavedReels, likeReel, saveReel, type Reel, type ReelPage } from '../api/reels';
import { patchReelInPages, withLike, withSaved } from './reelCache';

export const reelKeys = {
  feed: ['reels', 'feed'] as const,
  mine: ['reels', 'mine'] as const,
  saved: ['reels', 'saved'] as const,
};

/** Which list a viewer swipes through: everyone's feed, or this person's saved reels. */
export type ReelSource = 'feed' | 'saved';

export function useReelFeed(source: ReelSource = 'feed', enabled = true) {
  const saved = source === 'saved';
  const q = useInfiniteQuery({
    queryKey: saved ? reelKeys.saved : reelKeys.feed,
    queryFn: ({ pageParam, signal }) => (saved ? fetchSavedReels(pageParam, signal) : fetchReels(pageParam, signal)),
    initialPageParam: null as string | null,
    getNextPageParam: (last: ReelPage) => last.nextCursor ?? undefined,
    // Saved changes from other screens; the feed can sit for a couple of minutes.
    staleTime: saved ? 0 : 2 * 60_000,
    enabled,
  });

  // Flatten and de-duplicate: a reel can shift pages between fetches.
  const reels = useMemo(() => {
    const seen = new Set<string>();
    const out: Reel[] = [];
    for (const page of q.data?.pages ?? []) {
      for (const r of page.reels) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        out.push(r);
      }
    }
    return out;
  }, [q.data]);

  return { ...q, reels };
}

export function useMyReels(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: reelKeys.mine,
    queryFn: ({ pageParam, signal }) => fetchMyReels(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last: ReelPage) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 0,
  });
}

/** Lists a reel can appear in; a like or save is reflected in every one. */
const LISTS = [reelKeys.feed, reelKeys.saved] as const;

/** Patch one reel wherever it is cached. */
function usePatchReel() {
  const qc = useQueryClient();
  return useCallback(
    (id: string, change: (r: Reel) => Reel) => {
      for (const key of LISTS) {
        qc.setQueryData<InfiniteData<ReelPage>>(key, (data) => patchReelInPages(data, id, change));
      }
    },
    [qc],
  );
}

/** Toggle (or force on) a like, optimistically, rolling back on failure. */
export function useLikeReel() {
  const patchReel = usePatchReel();

  const patch = useCallback(
    (id: string, liked: boolean, exactCount?: number) =>
      patchReel(id, (r) => withLike(r, liked, exactCount)),
    [patchReel],
  );

  return useCallback(
    async (reel: Reel, liked: boolean) => {
      if (reel.viewerLiked === liked) return;
      patch(reel.id, liked);
      try {
        const res = await likeReel(reel.id, liked);
        // Reconcile with the server's authoritative state and count.
        if (typeof res?.likeCount === 'number') patch(reel.id, res.liked ?? liked, res.likeCount);
      } catch (err) {
        patch(reel.id, !liked);
        throw err;
      }
    },
    [patch],
  );
}

/**
 * Save or unsave, optimistically, rolling back on failure. The Saved list is
 * marked stale but NOT refetched here: un-saving while swiping through Saved
 * must not pull the reel out from under the viewer. It refreshes next time the
 * Saved screen is opened.
 */
export function useSaveReel() {
  const qc = useQueryClient();
  const patchReel = usePatchReel();
  const set = useCallback((id: string, saved: boolean) => patchReel(id, (r) => withSaved(r, saved)), [patchReel]);

  return useCallback(
    async (reel: Reel, saved: boolean) => {
      if (reel.viewerSaved === saved) return;
      set(reel.id, saved);
      try {
        const res = await saveReel(reel.id, saved);
        if (typeof res?.saved === 'boolean' && res.saved !== saved) set(reel.id, res.saved);
        void qc.invalidateQueries({ queryKey: reelKeys.saved, refetchType: 'none' });
      } catch (err) {
        set(reel.id, !saved);
        throw err;
      }
    },
    [qc, set],
  );
}
