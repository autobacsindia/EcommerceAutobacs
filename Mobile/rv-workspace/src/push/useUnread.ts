/**
 * The unread count for the bell, the Home card and the app icon badge — one
 * query, shared. Re-read every minute while the app is open and whenever a
 * notification arrives (usePush invalidates NOTICES_KEY, which this sits under).
 */
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { notifyApi } from '../api';
import { UNREAD_KEY } from './keys';
import { syncBadge } from './usePush';

export function useUnread(): number | undefined {
  const q = useQuery({ queryKey: UNREAD_KEY, queryFn: () => notifyApi.unread(), refetchInterval: 60_000 });
  useEffect(() => syncBadge(q.data), [q.data]);
  return q.data;
}
