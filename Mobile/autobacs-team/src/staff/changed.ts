/** After HR changes something for a person: every screen that shows the same record is read again. */
import { useQueryClient } from '@tanstack/react-query';
import type { Employee } from '../api';

const SHARED = ['approvals', 'leave', 'team-today', 'team-calendar', 'company-calendar', 'staff-report'];

export function useStaffChanged(id: string) {
  const qc = useQueryClient();
  return (saved?: Employee) => {
    // The answer carries the new version number, so the next change is not refused as out of date.
    if (saved) qc.setQueryData<Employee>(['staff', id, 'profile'], (was) => ({ ...was, ...saved }));
    void qc.invalidateQueries({ queryKey: ['staff', id] });
    void qc.invalidateQueries({ queryKey: ['staff', 'list'] });
    for (const key of SHARED) void qc.invalidateQueries({ queryKey: [key] });
  };
}
