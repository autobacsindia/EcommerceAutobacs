/** The shifts and work sites HR has set up. One in use stays listed even when it is switched off. */
import { useQuery } from '@tanstack/react-query';
import { staffAdminApi } from '../api';

export const useSites = (enabled = true) => useQuery({ queryKey: ['hr-sites'], queryFn: () => staffAdminApi.sites(), enabled, retry: false, staleTime: 5 * 60_000 });
export function useAttendanceChoices() {
  const shifts = useQuery({ queryKey: ['hr-shifts'], queryFn: () => staffAdminApi.shifts(), retry: false, staleTime: 5 * 60_000 });
  const sites = useSites();
  return { shifts: shifts.data ?? [], sites: sites.data ?? [], ready: !!shifts.data && !!sites.data, failed: shifts.isError || sites.isError };
}
