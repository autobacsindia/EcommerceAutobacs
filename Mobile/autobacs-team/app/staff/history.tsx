/** Who changed what in HR, newest first (GET /hr/history): everyone's, or one person's with ?id=. The server words it. */
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { errorMessage, staffAdminApi } from '../../src/api';
import { formatDay, formatTime, istDate } from '../../src/lib/dates';
import { usePages } from '../../src/lib/usePages';
import { HrGate } from '../../src/staff/Gate';
import { historyBy } from '../../src/staff/reports';
import { Card, EmptyState, ErrorState, Li, Screen, SkeletonList, T } from '../../src/ui';
import { ShowMore } from '../../src/ui/ShowMore';

export default function HistoryScreen() {
  return <HrGate><History /></HrGate>;
}

function History() {
  const { id, name } = useLocalSearchParams<{ id?: string; name?: string }>();
  const q = usePages(['staff', id || 'everyone', 'history'], (c) => staffAdminApi.history(id || null, c));
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {name ? <Stack.Screen options={{ title: `${name}: history` }} /> : null}
      <T kind="small">Nobody can change or delete this list. Salary amounts are not shown here.</T>
      {q.isPending ? <SkeletonList rows={6} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : q.rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {q.rows.map((r, i) => (
            <Li key={r.id} last={i === q.rows.length - 1}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{[r.text, id ? '' : r.employee?.name].filter(Boolean).join(' · ')}</T>
                <T kind="small">{`${historyBy(r)} · ${formatDay(istDate(new Date(r.at)))}, ${formatTime(r.at)}`}</T>
                {r.changes.map((c, n) => <T key={`${n}-${c}`} kind="small">{`• ${c}`}</T>)}
                {r.reason ? <T kind="small">{`Reason: ${r.reason}`}</T> : null}
              </View>
            </Li>
          ))}
        </Card>
      ) : <Card><EmptyState icon="time-outline" title="No changes yet" message="When HR or an admin changes something, it shows here." /></Card>}
      <ShowMore q={q} />
    </Screen>
  );
}
