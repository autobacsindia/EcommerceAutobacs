/**
 * My late/early marks for a month (GET /hr/me/attendance?month=).
 * Every count is the server's; the app words it (src/lib/marks.ts).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage } from '../src/api';
import { formatDay, formatMonth, istMonth, shiftMonth } from '../src/lib/dates';
import { markRows, marksVerdict, minutesText, ruleLines, totalMarks } from '../src/lib/marks';
import { colors, spacing } from '../src/theme';
import { Card, Chip, EmptyState, ErrorState, LinkRow, Row, Screen, SkeletonList, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

export default function Marks() {
  const thisMonth = istMonth();
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({ queryKey: ['month', month], queryFn: () => api.month(month) });

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Row>
        <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityLabel="Previous month" hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <T kind="h2">{formatMonth(month)}</T>
        <Pressable
          onPress={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= thisMonth}
          accessibilityLabel="Next month"
          hitSlop={12}
          style={{ opacity: month >= thisMonth ? 0.3 : 1 }}
        >
          <Ionicons name="chevron-forward" size={22} color={colors.ink} />
        </Pressable>
      </Row>

      {q.isPending ? (
        <SkeletonList rows={4} />
      ) : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Stat label="Marks" value={String(totalMarks(q.data.summary))} />
            <Stat label="Late" value={String(q.data.summary.lateCount ?? q.data.summary.lateMarks)} />
            <Stat label="Early" value={q.data.summary.earlyCount != null ? String(q.data.summary.earlyCount) : '–'} />
          </View>
          <Card>
            <T kind="bodyBold">{marksVerdict(q.data.summary)}</T>
          </Card>

          <Days rows={markRows(q.data.days)} />

          <Card style={{ gap: 6 }}>
            <T kind="label">How it works</T>
            {ruleLines(q.data.summary).map((l) => (
              <T key={l} kind="small">
                • {l}
              </T>
            ))}
            <T kind="small">A wrong time? Ask HR to fix the day from History.</T>
          </Card>
        </>
      )}
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card style={{ flex: 1, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center', gap: 2 }}>
      <T kind="bodyBold">{value}</T>
      <T kind="caption" style={{ textAlign: 'center' }}>
        {label}
      </T>
    </Card>
  );
}

function Days({ rows }: { rows: ReturnType<typeof markRows> }) {
  if (!rows.length) {
    return (
      <Card>
        <EmptyState icon="checkmark-circle-outline" title="A clean month" message="No late or early days this month." />
      </Card>
    );
  }
  return (
    <Card style={{ paddingVertical: 4 }}>
      {rows.map((r, i) => (
        <LinkRow key={r.date} last={i === rows.length - 1} label={`${formatDay(r.date)}. Open details`} onPress={() => router.push(`/day/${r.date}`)}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold">{formatDay(r.date)}</T>
            <T kind="small">
              {[
                r.late ? `Late ${minutesText(r.late)}` : '',
                r.early ? `Left ${minutesText(r.early)} early${r.allowed ? ' (approved)' : ''}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </T>
          </View>
          <View style={{ gap: 4, alignItems: 'flex-end' }}>
            {r.marks ? <Chip label={r.marks === 2 ? '2 marks' : '1 mark'} tone="warn" /> : null}
          </View>
        </LinkRow>
      ))}
    </Card>
  );
}
