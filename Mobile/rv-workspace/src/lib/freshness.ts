/**
 * Keeping screens fresh in React Native, where React Query cannot see the app
 * coming back to the front on its own (no window focus) and tab screens stay
 * mounted (so refetch-on-mount never runs again). Same as RV Team's freshness.ts.
 *
 *   - App back to the front: React Query "focus", so stale queries refetch.
 *   - A push arrives while open: every screen's data except the session is
 *     marked stale, so a new task or approval shows without a pull-down.
 *
 * Refetching never touches what a person is typing: a form that fills itself
 * from a query says refetchOnWindowFocus: false or keeps its own state.
 */
import { AppState, type AppStateStatus } from 'react-native';
import { focusManager, type Query, type QueryClient } from '@tanstack/react-query';

/** Session and one-off data: refetching these would flash the app or cost money for nothing. */
const LEAVE_ALONE = new Set(['me', 'caps', 'sprocket']);

export const isScreenData = (q: Pick<Query, 'queryKey'>): boolean => !LEAVE_ALONE.has(String(q.queryKey[0]));

export function wireAppFocus(): void {
  focusManager.setEventListener((handleFocus) => {
    const sub = AppState.addEventListener('change', (s: AppStateStatus) => handleFocus(s === 'active'));
    return () => sub.remove();
  });
}

export function refreshScreenData(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ predicate: isScreenData });
}
