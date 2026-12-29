/** Everything HR holds about the person; blanks read "Not added" so gaps are easy to see. */
import { useQuery } from '@tanstack/react-query';
import { staffAdminApi, type Employee } from '../api';
import { colors } from '../theme';
import { Card, Li, T } from '../ui';
import { profileSections } from './profile';

/** Shifts and work sites HR has set up. The one in use stays listed even when it is switched off. */
export function useAttendanceChoices() {
  const shifts = useQuery({ queryKey: ['hr-shifts'], queryFn: () => staffAdminApi.shifts(), retry: false, staleTime: 5 * 60_000 });
  const sites = useQuery({ queryKey: ['hr-sites'], queryFn: () => staffAdminApi.sites(), retry: false, staleTime: 5 * 60_000 });
  return { shifts: shifts.data ?? [], sites: sites.data ?? [], ready: !!shifts.data && !!sites.data, failed: shifts.isError || sites.isError };
}

export function ProfileCards({ employee }: { employee: Employee }) {
  const { shifts, sites } = useAttendanceChoices();
  return (
    <>
      {profileSections(employee, shifts, sites).map((s) => (
        <Card key={s.title} style={{ paddingBottom: 4 }}>
          <T kind="label">{s.title}</T>
          {s.rows.map(([label, value], i) => (
            <Li key={label} last={i === s.rows.length - 1}>
              <T kind="small">{label}</T>
              <T kind={value ? 'bodyBold' : 'small'} style={{ flexShrink: 1, textAlign: 'right', ...(value ? null : { color: colors.muted }) }}>{value || 'Not added'}</T>
            </Li>
          ))}
        </Card>
      ))}
    </>
  );
}
