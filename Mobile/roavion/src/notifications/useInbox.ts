/**
 * The in-app notification list, shared by the Updates screen and the bell badge.
 *
 * One infinite query (['inbox']) holds every loaded page; the bell reads the
 * unread count from its first page, so opening the screen costs no extra call.
 * Read state is only changed locally AFTER the server confirmed it.
 *
 * The app-icon badge (iOS / supported Android launchers) mirrors the server's
 * unread count. Where expo-notifications is unavailable (Expo Go, web) it is
 * simply skipped.
 */
import { useCallback, useEffect } from 'react';
import { AppState } from 'react-native';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { fetchInbox, markInboxRead } from '../api/inbox';
import { useApp } from '../store';
import { applyRead, flattenPages, unreadFromPages, type InboxPage } from './inboxRules';
import { loadNotifications } from './native';

export const INBOX_KEY = ['inbox'] as const;

export function useInbox() {
  const { customer } = useApp();
  const qc = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: INBOX_KEY,
    enabled: !!customer,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchInbox(pageParam, signal),
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  });

  const markRead = useCallback(
    async (ids: string[] | 'all') => {
      if (ids !== 'all' && !ids.length) return;
      const unread = await markInboxRead(ids);
      qc.setQueryData<InfiniteData<InboxPage, string | null>>(INBOX_KEY, (old) =>
        old ? { ...old, pages: applyRead(old.pages, ids, unread) } : old,
      );
    },
    [qc],
  );

  return {
    ...q,
    items: flattenPages(q.data?.pages),
    unread: customer ? unreadFromPages(q.data?.pages) : 0,
    markRead,
  };
}

/** Keep the app-icon badge equal to the unread count; refresh when the app comes back. */
export function useInboxBadgeSync() {
  const { unread, refetch } = useInbox();
  const { customer } = useApp();

  useEffect(() => {
    const N = loadNotifications();
    N?.setBadgeCountAsync(customer ? unread : 0).catch(() => {});
  }, [unread, customer]);

  useEffect(() => {
    if (!customer) return undefined;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') refetch().catch(() => {});
    });
    return () => sub.remove();
  }, [customer, refetch]);
}

/** A push arriving while the app is open: the list, orders and badge catch up at once. */
export function useRefreshOnNotification() {
  const qc = useQueryClient();
  useEffect(() => {
    const N = loadNotifications();
    if (!N) return undefined;
    const sub = N.addNotificationReceivedListener(() => {
      qc.invalidateQueries({ queryKey: INBOX_KEY }).catch(() => {});
      qc.invalidateQueries({ queryKey: ['orders'] }).catch(() => {});
      qc.invalidateQueries({ queryKey: ['order'] }).catch(() => {});
    });
    return () => sub.remove();
  }, [qc]);
}
