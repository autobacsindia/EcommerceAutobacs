/**
 * The green "online" dot: who has team chat open right now (web panel or a
 * phone — both keep the live stream open). Polled once a minute while the app
 * is in front; it is a nicety, so a failure just hides the dots.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { keys } from '../state/keys';

const EMPTY = new Set<string>();

export function useOnline(): Set<string> {
  const q = useQuery({
    queryKey: keys.presence,
    queryFn: () => api.presence(),
    staleTime: 45_000,
    refetchInterval: 60_000,
    // React Query pauses the interval while the app is in the background.
    refetchIntervalInBackground: false,
    retry: false,
  });
  return useMemo(() => (q.data ? new Set(q.data) : EMPTY), [q.data]);
}
