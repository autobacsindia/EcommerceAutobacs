/**
 * Keeping screens fresh in React Native, where React Query cannot see the app
 * coming back to the front on its own (no window focus) and tab screens stay
 * mounted (so refetch-on-mount never runs again).
 *
 *   - App back to the front → React Query "focus" → stale queries refetch.
 *   - A push arrives while open → every screen's data except the session
 *     (me, caps) is marked stale, so a "Payslip ready" or "Leave approved"
 *     push is reflected without a pull-down.
 */
import { AppState, type AppStateStatus } from 'react-native';
import { focusManager, type Query, type QueryClient } from '@tanstack/react-query';

/** Session keys stay put: refetching them would flash the whole app back to loading. */
const SESSION_ROOTS = new Set(['me', 'caps']);

export const isScreenData = (q: Pick<Query, 'queryKey'>): boolean => !SESSION_ROOTS.has(String(q.queryKey[0]));

export function wireAppFocus(): void {
  focusManager.setEventListener((handleFocus) => {
    const sub = AppState.addEventListener('change', (s: AppStateStatus) => handleFocus(s === 'active'));
    return () => sub.remove();
  });
}

export function refreshScreenData(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ predicate: isScreenData });
}
