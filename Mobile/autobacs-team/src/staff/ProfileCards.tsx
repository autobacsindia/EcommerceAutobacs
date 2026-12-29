/** Everything HR holds about the person; blanks read "Not added" so gaps are easy to see. */
import type { Employee } from '../api';
import { colors } from '../theme';
import { Card, Li, T } from '../ui';
import { useAttendanceChoices } from './choices';
import { profileSections } from './profile';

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
