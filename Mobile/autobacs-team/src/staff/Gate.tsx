/** A screen only some logins may open. The app hides it; the server refuses anyone else on its own. */
import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useCapabilityState } from '../auth/capabilities';
import { Pick } from '../calendar/ui';
import { canSeeStaff, TEAM_OPTIONS } from '../lib/staff';
import { spacing } from '../theme';
import { Card, EmptyState, Screen, SkeletonList } from '../ui';

/** `heads`: a team head may open it too, for their own team. */
export function HrGate({ heads, children }: { heads?: boolean; children: ReactNode }) {
  const { caps, ready } = useCapabilityState();
  if (canSeeStaff(caps) || (heads && caps.canSeeToday)) return children;
  return (
    <Screen edges={['bottom']}>
      {ready ? <Card><EmptyState icon="lock-closed-outline" title="For HR only" message="Only an HR login can open this." /></Card> : <SkeletonList rows={6} />}
    </Screen>
  );
}

/** Team filter for HR; a head has one team, so there is nothing to choose. */
export function TeamPicks({ value, onChange }: { value: string; onChange: (team: string) => void }) {
  const { caps } = useCapabilityState();
  if (!canSeeStaff(caps)) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm }}>
      {TEAM_OPTIONS.map((t) => <Pick key={t.value || 'all'} label={t.label} on={t.value === value} onPress={() => onChange(t.value)} />)}
    </ScrollView>
  );
}
