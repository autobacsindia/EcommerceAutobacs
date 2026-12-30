/** After HR changes something for a person: every screen that shows the same record is read again. */
import { useQueryClient } from '@tanstack/react-query';
import type { Employee } from '../api';

const SHARED = ['approvals', 'leave', 'team-today', 'team-calendar', 'company-calendar', 'comp-off'];

export function useStaffChanged(id: string) {
  const qc = useQueryClient();
  return (saved?: Employee) => {
    // The answer carries the new version number, so the next change is not refused as out of date.
    // Only a single read names the manager, so that name is kept.
    if (saved) qc.setQueryData<Employee>(['staff', id, 'profile'], (was) => ({ ...was, ...saved, managerName: was?.managerName }));
    void qc.invalidateQueries({ queryKey: ['staff', id] });
    void qc.invalidateQueries({ queryKey: ['staff', 'list'] });
    for (const key of SHARED) void qc.invalidateQueries({ queryKey: [key] });
  };
}
