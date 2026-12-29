/** Everyone who has comp-off, and how many days (GET /hr/comp-off/balances). To read only. */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, staffAdminApi } from '../../src/api';
import { halfDaysToDays } from '../../src/lib/format';
import { teamLabel } from '../../src/lib/staff';
import { HrGate } from '../../src/staff/Gate';
import { Card, EmptyState, ErrorState, LinkRow, Screen, SkeletonList, T } from '../../src/ui';

export default function CompOffScreen() {
  return <HrGate><CompOff /></HrGate>;
}

function CompOff() {
  const q = useQuery({ queryKey: ['comp-off'], queryFn: () => staffAdminApi.compOffBalances() });
  const items = q.data?.items ?? [];
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {q.isPending ? <SkeletonList rows={5} /> : !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !q.data.enabled ? (
        <Card><EmptyState icon="time-outline" title="Comp-off is not switched on yet" /></Card>
      ) : items.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {items.map((r, i) => (
            <LinkRow key={r.employeeId} last={i === items.length - 1} label={`Open ${r.name}`} onPress={() => router.push({ pathname: '/staff/[id]', params: { id: r.employeeId, name: r.name } })}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{r.name}</T>
                <T kind="small">{[r.employeeCode, teamLabel(r.team)].filter(Boolean).join(' · ')}</T>
              </View>
              <T kind="bodyBold">{halfDaysToDays(r.balance)} {r.balance === 2 ? 'day' : 'days'}</T>
            </LinkRow>
          ))}
        </Card>
      ) : <Card><EmptyState icon="time-outline" title="Nobody has comp-off yet" message="It appears here the morning after someone works a weekly off or holiday." /></Card>}
    </Screen>
  );
}
