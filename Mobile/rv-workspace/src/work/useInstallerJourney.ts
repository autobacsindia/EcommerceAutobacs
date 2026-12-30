import { useQuery } from '@tanstack/react-query';
import { opsApi } from '../api';
import type { Access } from '../lib/roles';

/** Is the installer journey on? Asked only for the teams with a step in it; unknown counts as off. */
export function useInstallerJourney(access: Access): boolean {
  const q = useQuery({ queryKey: ['installer-journey-on'], queryFn: () => opsApi.installerJourneyOn(), enabled: access.installerSteps, staleTime: 5 * 60_000, retry: 1 });
  return q.data === true;
}
