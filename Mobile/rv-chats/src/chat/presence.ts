/**
 * The green "online" dot and "last seen": who has team chat open right now (web
 * panel or a phone — both keep the live stream open), and when the others last
 * did. Polled once a minute while the app is in front; it is a nicety, so a
 * failure just hides it.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { keys } from '../state/keys';

const NO_ONE = new Set<string>();
const NEVER: Record<string, string> = {};

const usePresence = () =>
  useQuery({
    queryKey: keys.presence,
    queryFn: () => api.presence(),
    staleTime: 45_000,
    refetchInterval: 60_000,
    // React Query pauses the interval while the app is in the background.
    refetchIntervalInBackground: false,
    retry: false,
  }).data;

export function useOnline(): Set<string> {
  const online = usePresence()?.online;
  return useMemo(() => (online ? new Set(online) : NO_ONE), [online]);
}

/** Person id → when they last had chat open. Only for people who are not online now. */
export function useLastSeen(): Record<string, string> {
  return usePresence()?.lastSeen ?? NEVER;
}
