/** Everyone who has comp-off, and how many days; "Check attendance now" runs tonight's check early. */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, leaveSetupApi, staffAdminApi } from '../../src/api';
import { Note } from '../../src/calendar/ui';
import { halfDaysToDays } from '../../src/lib/format';
import { teamLabel } from '../../src/lib/staff';
import { HrGate } from '../../src/staff/Gate';
import { compOffRunText } from '../../src/staff/leaveSetup';
import { useSend } from '../../src/staff/useSend';
import { Button, Card, EmptyState, ErrorState, LinkRow, Screen, SkeletonList, T } from '../../src/ui';

export default function CompOffScreen() {
  return <HrGate><CompOff /></HrGate>;
}

function CompOff() {
  const q = useQuery({ queryKey: ['comp-off'], queryFn: () => staffAdminApi.compOffBalances() });
  const items = q.data?.items ?? [];
  const [done, setDone] = useState('');
  const qc = useQueryClient();
  const run = useSend(() => leaveSetupApi.runCompOff(), {
    success: (r) => {
      setDone(compOffRunText(r));
      void qc.invalidateQueries({ queryKey: ['comp-off'] });
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
  });
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {q.data?.enabled ? (
        <>
          <T kind="small">Worked weekly offs and holidays are added every night from attendance. Open a person to add or take back by hand.</T>
          <Button label="Check attendance now" icon="refresh" loading={run.busy} onPress={() => { setDone(''); run.send(); }} />
          {done ? <Note tone="info">{done}</Note> : run.error ? <Note tone="bad">{errorMessage(run.error)}</Note> : null}
        </>
      ) : null}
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
