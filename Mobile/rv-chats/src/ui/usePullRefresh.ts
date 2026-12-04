/**
 * Pull-to-refresh that spins only for a real pull.
 *
 * Bug this replaces: lists used `refreshing={q.isRefetching}`, which is also
 * true for every BACKGROUND refetch — and live chat refetches the chats list on
 * each new message — so the spinner popped down by itself mid-scroll. Now it
 * shows only between the person's pull and that refetch finishing, with a
 * light tap of haptics as it starts (like Telegram).
 */
import { useCallback, useRef, useState } from 'react';
import { tapHaptic } from '../chat/haptics';

/** One pull: haptic, spinner on, refetch, spinner off — even when the refetch fails (the screen shows its own error). */
export function pullOnce(refetch: () => Promise<unknown>, setPulling: (on: boolean) => void, haptic: () => void = tapHaptic): Promise<void> {
  haptic();
  setPulling(true);
  return Promise.resolve()
    .then(refetch)
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => setPulling(false));
}

/** The pull minus React: pure for tests/pullRefresh.test.ts. Overlapping pulls share one run. */
export function makePull(refetch: () => Promise<unknown>, setPulling: (on: boolean) => void, haptic: () => void = tapHaptic) {
  let running: Promise<void> | null = null;
  return (): Promise<void> => {
    running ??= pullOnce(refetch, setPulling, haptic).finally(() => {
      running = null;
    });
    return running;
  };
}

export function usePullRefresh(refetch: () => Promise<unknown>): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const running = useRef<Promise<void> | null>(null);
  const onRefresh = useCallback(() => {
    running.current ??= pullOnce(refetch, setRefreshing).finally(() => {
      running.current = null;
    });
  }, [refetch]);
  return { refreshing, onRefresh };
}
