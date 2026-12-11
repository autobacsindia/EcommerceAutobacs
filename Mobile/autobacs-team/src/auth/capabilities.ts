/**
 * What this login may do in the app (GET /hr/me/app). Decides only what the
 * app SHOWS — every approval is still checked by the server on its own.
 * Fails closed: an error or an older server means "no Approvals tab".
 */
import { useQuery } from '@tanstack/react-query';
import { api, type AppCapabilities } from '../api';
import { NO_CAPS } from '../lib/approvals';

export { canApproveAnything, NO_CAPS } from '../lib/approvals';

export const CAPS_KEY = ['caps'] as const;

function useCapsQuery() {
  return useQuery({ queryKey: CAPS_KEY, queryFn: () => api.capabilities(), staleTime: 10 * 60_000, retry: 1 });
}

export function useCapabilities(): AppCapabilities {
  return useCapsQuery().data ?? NO_CAPS;
}

/** Same, plus whether the answer is in yet (so an HR screen can wait instead of saying "no"). */
export function useCapabilityState(): { caps: AppCapabilities; ready: boolean } {
  const q = useCapsQuery();
  return { caps: q.data ?? NO_CAPS, ready: !q.isPending };
}
