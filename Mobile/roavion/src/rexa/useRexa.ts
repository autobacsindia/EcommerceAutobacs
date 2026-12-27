/**
 * Is Rexa on, and which outfit is she in? Both come from the server (the admin
 * switch and the festival dates), cached for the session like other reads.
 */
import { useQuery } from '@tanstack/react-query';
import { getFestivalTheme, getRexaStatus } from './api';
import { lookFor, type RexaLook } from './rules';

export function useRexaStatus() {
  return useQuery({ queryKey: ['rexa', 'status'], queryFn: ({ signal }) => getRexaStatus(signal), staleTime: 5 * 60_000, retry: 3 });
}

export function useRexaLook(): RexaLook {
  const theme = useQuery({ queryKey: ['festival-theme'], queryFn: ({ signal }) => getFestivalTheme(signal), staleTime: 10 * 60_000, retry: 3 });
  return lookFor(theme.data ?? null);
}
