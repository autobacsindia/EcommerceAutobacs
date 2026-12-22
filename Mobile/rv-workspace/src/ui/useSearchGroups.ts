import { useMemo } from 'react';
import { useAccess } from '../auth/session';
import { useFeatureFlags } from '../featureFlags';
import { searchGroups } from '../lib/globalSearch';

/** What the app-wide search covers for this person right now (role + feature switches). */
export function useSearchGroups() {
  const access = useAccess();
  const flags = useFeatureFlags();
  return useMemo(() => searchGroups(access, flags), [access, flags]);
}
