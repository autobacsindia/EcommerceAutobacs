/**
 * Team calendar (GET /hr/team/calendar): who on my team is on approved leave,
 * and holidays, by week or month — so people can avoid clashing leave.
 * The server decides whose names come back; the reason is never sent.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage } from '../src/api';
import { formatDay, istDate } from '../src/lib/dates';
import { calendarDays, clashDays, stepAnchor, viewRange, type CalView } from '../src/lib/teamCalendar';
import { colors, spacing } from '../src/theme';
import { Card, Chip, EmptyState, ErrorState, Li, Row, Screen, Segmented, SkeletonList, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable } from '../src/ui/selectable';

function TeamCalendarScreenContent() {
  const today = istDate();
  const [view, setView] = useState<CalView>('week');
  const [anchor, setAnchor] = useState(today);
  const { from, to, dates } = viewRange(view, anchor);
  const q = useQuery({ queryKey: ['team-calendar', from, to], queryFn: () => api.teamCalendar(from, to), staleTime: 5 * 60_000 });
  const days = calendarDays(q.data, dates);
  // Month view lists only days with something on; the week shows every day.
  const shown = view === 'week' ? days : days.filter((d) => d.holiday || d.out.length);
  const clashes = clashDays(days);

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: 'week', label: 'Week' },
          { value: 'month', label: 'Month' },
        ]}
      />
      <Row>
        <Pressable onPress={() => setAnchor(stepAnchor(view, anchor, -1))} accessibilityLabel="Previous" hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <Pressable onPress={() => setAnchor(today)} accessibilityLabel="Back to today">
          <T kind="h2">
            {formatDay(from)} – {formatDay(to)}
          </T>
        </Pressable>
        <Pressable onPress={() => setAnchor(stepAnchor(view, anchor, 1))} accessibilityLabel="Next" hitSlop={12}>
          <Ionicons name="chevron-forward" size={22} color={colors.ink} />
        </Pressable>
      </Row>
      {q.isPending ? (
        <SkeletonList rows={5} />
      ) : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          {clashes ? (
            <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
              <T kind="small">
                {clashes === 1 ? '1 day has' : `${clashes} days have`} two or more people away. Try to plan your leave on other days.
              </T>
            </Card>
          ) : null}
          {shown.length ? (
            <Card style={{ paddingVertical: 4 }}>
              {shown.map((d, i) => (
                <Li key={d.date} last={i === shown.length - 1}>
                  <View style={{ flex: 1, opacity: d.date < today ? 0.55 : 1, gap: spacing.xs }}>
                    <T kind="bodyBold">
                      {formatDay(d.date)}
                      {d.date === today ? ' · Today' : ''}
                    </T>
                    {d.holiday ? <Chip label={d.holiday} tone="ok" icon="sunny-outline" /> : null}
                    {d.out.map((p) => (
                      <T key={`${p.employeeId}-${d.date}`} kind="small">
                        {p.me ? 'You' : p.name} · {p.leaveType}
                        {p.half ? ' (half day)' : ''}
                      </T>
                    ))}
                    {!d.holiday && !d.out.length ? <T kind="small">Everyone in</T> : null}
                  </View>
                </Li>
              ))}
            </Card>
          ) : (
            <Card>
              <EmptyState icon="people-outline" title="Everyone is in" message="Nobody on leave and no holidays this month." />
            </Card>
          )}
          <T kind="small">Only approved leave is shown.{q.data?.truncated ? ' The list is too long; some people are left out.' : ''}</T>
        </>
      )}
    </Screen>
  );
}

/** Feature switch "The team calendar" (Developer head, staff panel → Feature switches). */
export default function TeamCalendarScreen() {
  return <FeatureScreen feature="team-calendar" name="The team calendar"><TeamCalendarScreenContent /></FeatureScreen>;
}
