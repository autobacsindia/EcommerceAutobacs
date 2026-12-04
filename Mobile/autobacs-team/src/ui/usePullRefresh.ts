/**
 * Pull-to-refresh state that spins ONLY for a pull the person made.
 *
 * Screens used to pass React Query's `isRefetching`, which is also true for
 * background refetches (the 1- and 5-minute polls, app back to foreground,
 * focus). The spinner then dropped down on its own while someone was reading —
 * and on iOS it could jump the list. This tracks the pull itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from './haptics';

export function usePullRefresh(refetch: () => unknown): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  const fn = useRef(refetch);
  useEffect(() => {
    fn.current = refetch;
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    haptic.light();
    Promise.resolve()
      .then(() => fn.current())
      .catch(() => {})
      .finally(() => {
        if (alive.current) setRefreshing(false);
      });
  }, []);
  return { refreshing, onRefresh };
}
