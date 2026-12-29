/**
 * Late and early counts for a month, everyone. Each person's figures are the server's own
 * month summary, the one payroll uses; a page is at most 25 small reads.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, type StaffRow } from '../../src/api';
import { formatMonth, istMonth, shiftMonth } from '../../src/lib/dates';
import { teamLabel } from '../../src/lib/staff';
import { usePages } from '../../src/lib/usePages';
import { HrGate } from '../../src/staff/Gate';
import { monthCounts } from '../../src/staff/reports';
import { colors, spacing } from '../../src/theme';
import { Card, EmptyState, ErrorState, Row, Screen, SkeletonList, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';
import { ShowMore } from '../../src/ui/ShowMore';

export default function LateEarlyScreen() {
  return <HrGate><LateEarly /></HrGate>;
}

function LateEarly() {
  const [month, setMonth] = useState(istMonth());
  const q = usePages(['staff', 'list', 'report'], (c) => api.staffList({ status: 'all' }, c));
  const last = month >= istMonth();
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Row>
        <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={12}><Ionicons name="chevron-back" size={22} color={colors.ink} /></Pressable>
        <T kind="h2">{formatMonth(month)}</T>
        <Pressable onPress={() => setMonth(shiftMonth(month, 1))} disabled={last} accessibilityRole="button" accessibilityLabel="Next month" hitSlop={12}><Ionicons name="chevron-forward" size={22} color={last ? colors.line : colors.ink} /></Pressable>
      </Row>
      <T kind="small">Late or leaving early = 1 mark. Marks cut salary in steps (days cut); payroll shows the rupees. Absent counts days without approved leave.</T>
      {q.isPending ? <SkeletonList rows={6} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : q.rows.length ? (
        q.rows.map((p) => <Person key={p.id} person={p} month={month} />)
      ) : <Card><EmptyState icon="people-outline" title="No employees yet" /></Card>}
      <ShowMore q={q} />
    </Screen>
  );
}

function Person({ person: p, month }: { person: StaffRow; month: string }) {
  const q = useQuery({ queryKey: ['staff', p.id, 'month', month], queryFn: () => api.staffMonth(p.id, month), retry: false, staleTime: 60_000 });
  return (
    <Pressable onPress={() => router.push({ pathname: '/staff/[id]', params: { id: p.id, name: p.name } })} accessibilityRole="button" accessibilityLabel={`Open ${p.name}`}>
      <Card style={{ gap: spacing.sm }}>
        <View>
          <T kind="bodyBold">{p.name}</T>
          <T kind="small">{[p.employeeCode, teamLabel(p.team)].filter(Boolean).join(' · ')}</T>
        </View>
        {q.data ? (
          <View style={{ flexDirection: 'row' }}>
            {monthCounts(q.data.summary).map(([label, value]) => <View key={label} style={{ flex: 1 }}><T kind="bodyBold">{value}</T><T kind="caption">{label}</T></View>)}
          </View>
        ) : <T kind="small">{q.isError ? errorMessage(q.error) : 'Loading…'}</T>}
      </Card>
    </Pressable>
  );
}
