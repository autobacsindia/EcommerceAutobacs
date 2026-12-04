/**
 * Pull-to-refresh for any screen: `<Screen {...usePullRefresh(q.refetch)}>`.
 * The spinner shows only for a pull (not for background refetches, which
 * would make it flicker), a light tick marks the pull, and a failed reload
 * leaves the screen as it was — the query's own error state explains it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from './haptics';

type Reload = () => Promise<unknown> | unknown;

export function usePullRefresh(...reloads: Reload[]): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(reloads);
  useEffect(() => { latest.current = reloads; });
  const onRefresh = useCallback(() => {
    haptic.light();
    setRefreshing(true);
    Promise.allSettled(latest.current.map((r) => Promise.resolve().then(r))).finally(() => setRefreshing(false));
  }, []);
  return { refreshing, onRefresh };
}
