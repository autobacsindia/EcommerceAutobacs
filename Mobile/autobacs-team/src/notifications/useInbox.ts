/**
 * The bell: unread count + the notification list, shared by the tab header and
 * the Notifications screen through React Query keys.
 *
 *   useUnreadCount()       polled every minute and on app foreground; also keeps
 *                          the app-icon badge in step (no-op where unsupported)
 *   useNotificationList()  keyset-paged list (GET /hr/me/notifications)
 *   useMarkRead()          mark ids (or all) read — optimistic, reconciled with
 *                          the server's count. Read state is not money.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api, type NotificationPage } from '../api';
import { onPushReceived, setAppBadge } from '../push/push';
import { markPagesRead, unreadAmong } from './inbox';
import { refreshScreenData } from '../lib/freshness';

export const UNREAD_KEY = ['notifications', 'unread'] as const;
export const LIST_KEY = ['notifications', 'list'] as const;

type Pages = InfiniteData<NotificationPage, string | null>;

export function useUnreadCount(enabled = true) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: UNREAD_KEY,
    queryFn: () => api.unreadCount(),
    enabled,
    refetchInterval: 60_000,
    // A server without the route yet (404) just means no badge — never an error screen.
    retry: false,
  });

  // Back to the app → fresh count. A push while open → fresh count and list.
  useEffect(() => {
    if (!enabled) return;
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void qc.invalidateQueries({ queryKey: UNREAD_KEY });
    });
    // Every screen's data, not just the bell: a payslip / leave push must show without a pull-down.
    const off = onPushReceived(() => void refreshScreenData(qc));
    return () => {
      app.remove();
      off();
    };
  }, [enabled, qc]);

  const count = q.data ?? 0;
  useEffect(() => {
    if (enabled && q.data !== undefined) setAppBadge(count);
  }, [enabled, count, q.data]);

  return count;
}

export function useNotificationList() {
  const qc = useQueryClient();
  return useInfiniteQuery({
    queryKey: LIST_KEY,
    queryFn: async ({ pageParam }) => {
      const page = await api.notifications(pageParam);
      // Every page carries the server's unread count; keep the bell in step.
      qc.setQueryData(UNREAD_KEY, page.unread);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    // Background write: no buzz on failure (the next refresh simply shows it unread again).
    meta: { haptic: false },
    mutationFn: (ids: string[] | null) => api.markNotificationsRead(ids ?? undefined),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const pages = qc.getQueryData<Pages>(LIST_KEY);
      const unread = qc.getQueryData<number>(UNREAD_KEY);
      if (pages) {
        const drop = unreadAmong(pages.pages, ids);
        qc.setQueryData<Pages>(LIST_KEY, { ...pages, pages: markPagesRead(pages.pages, ids) });
        if (unread !== undefined) qc.setQueryData(UNREAD_KEY, ids ? Math.max(0, unread - drop) : 0);
      } else if (!ids) {
        qc.setQueryData(UNREAD_KEY, 0);
      }
      return { pages, unread };
    },
    onError: (_e, _ids, ctx) => {
      if (ctx?.pages) qc.setQueryData(LIST_KEY, ctx.pages);
      if (ctx?.unread !== undefined) qc.setQueryData(UNREAD_KEY, ctx.unread);
    },
    // The server's count is the truth.
    onSuccess: (unread) => qc.setQueryData(UNREAD_KEY, unread),
  });
}
