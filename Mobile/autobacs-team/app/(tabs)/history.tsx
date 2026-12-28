import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage } from '../../src/api';
import { formatDay, formatMinutes, formatMonth, formatTime, istMonth, shiftMonth } from '../../src/lib/dates';
import { dayChip } from '../../src/lib/labels';
import { colors } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, EmptyState, ErrorState, FadeIn, LinkRow, Row, Screen, SkeletonList, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

export default function History() {
  const thisMonth = istMonth();
  // null = the current month, so the tab moves on by itself on the 1st.
  const [picked, setMonth] = useState<string | null>(null);
  const month = picked ?? thisMonth;
  const q = useQuery({ queryKey: ['month', month], queryFn: () => api.month(month) });
  const days = [...(q.data?.days ?? [])].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <Screen onRefresh={() => q.refetch()}>
      <Row>
        <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <T kind="h1">{formatMonth(month)}</T>
        <Pressable
          onPress={() => {
            const next = shiftMonth(month, 1);
            setMonth(next >= thisMonth ? null : next);
          }}
          disabled={month >= thisMonth}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          hitSlop={12}
          style={{ opacity: month >= thisMonth ? 0.25 : 1 }}
        >
          <Ionicons name="chevron-forward" size={22} color={colors.ink} />
        </Pressable>
      </Row>

      {q.isPending ? (
        <SkeletonList rows={5} />
      ) : q.error && !q.data ? (
        (q.error as { notAvailable?: boolean }).notAvailable ? (
          <ComingSoon what="Your attendance history" />
        ) : (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        )
      ) : days.length ? (
        <FadeIn key={month}>
          <Card style={{ paddingVertical: 4 }}>
            {days.map((d, i) => {
              const chip = dayChip(d);
              const timed = d.firstIn || d.lastOut;
              return (
                <LinkRow key={d.date} last={i === days.length - 1} label={`${formatDay(d.date)}, ${chip.label}. Open details`} onPress={() => router.push(`/day/${d.date}`)}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{formatDay(d.date)}</T>
                    {timed ? (
                      <T kind="small">
                        {formatTime(d.firstIn)} → {formatTime(d.lastOut)}
                        {d.workedMinutes ? ` · ${formatMinutes(d.workedMinutes)}` : ''}
                      </T>
                    ) : null}
                  </View>
                  <Chip label={chip.label} tone={chip.tone} />
                </LinkRow>
              );
            })}
          </Card>
        </FadeIn>
      ) : (
        <Card>
          <EmptyState icon="calendar-outline" title="Nothing here yet" message="Your clock-ins for this month will show here." />
        </Card>
      )}

      <Button label="Ask HR to fix a day" icon="create-outline" onPress={() => router.push('/fix-day')} />
      <T kind="small">
        Forgot to clock out, or the time is wrong? Pick the day, type the real time and a reason. HR approves it.
      </T>
    </Screen>
  );
}
