/**
 * Today at work (managers / HR): counts per group from GET /hr/team/today,
 * tap a group for the names (GET /hr/team/today/people, 50 a page).
 * Counts are computed by the server over everyone this login may see.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type TodayGroup } from '../src/api';
import { formatClock, formatDay, formatTime } from '../src/lib/dates';
import { TODAY_GROUPS, groupLabel } from '../src/lib/teamCalendar';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, haptic, LinkRow, Screen, SkeletonList, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

export default function TodayScreen() {
  const [group, setGroup] = useState<TodayGroup>('not_in');
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['team-today'], queryFn: () => api.todaySummary(), refetchInterval: 60_000 });

  return (
    <Screen edges={['bottom']} onRefresh={() => qc.refetchQueries({ queryKey: ['team-today'], type: 'active' })}>
      {s.isPending ? (
        <SkeletonList rows={3} />
      ) : s.error && !s.data ? (
        <ErrorState message={errorMessage(s.error)} onRetry={() => void s.refetch()} />
      ) : (
        <>
          <T kind="small">
            {formatDay(s.data.date)} · {s.data.total} people
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {TODAY_GROUPS.map((g) => {
              const on = g.key === group;
              return (
                <Pressable
                  key={g.key}
                  onPress={() => {
                    haptic.light();
                    setGroup(g.key);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={{
                    width: '31%',
                    padding: spacing.md,
                    borderRadius: radius.md,
                    borderWidth: 1.5,
                    borderColor: on ? colors.primary : colors.line,
                    backgroundColor: colors.card,
                  }}
                >
                  <T kind="h1">{String(s.data.counts[g.key] ?? 0)}</T>
                  <T kind="caption">{g.label}</T>
                </Pressable>
              );
            })}
          </View>
          {s.data.truncated ? <T kind="small">Too many people to count them all; numbers are for the first 2000.</T> : null}
          <People group={group} date={s.data.date} />
        </>
      )}
    </Screen>
  );
}

function People({ group, date }: { group: TodayGroup; date: string }) {
  const q = useInfiniteQuery({
    queryKey: ['team-today', group],
    queryFn: ({ pageParam }) => api.todayPeople(group, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 60_000, // with the counts above, so the two agree
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isPending) return <SkeletonList rows={4} />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return (
    <>
      <T kind="h2">{groupLabel(group)}</T>
      {rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((p, i) => (
            <LinkRow key={p.id} last={i === rows.length - 1} label={`${p.name}. Open today's details`} onPress={() => router.push({ pathname: '/staff-day/[id]/[date]', params: { id: p.id, date, name: p.name } })}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{p.name}</T>
                <T kind="small">
                  {[p.designation || p.team, p.firstIn ? `In at ${formatTime(p.firstIn)}` : `Shift ${formatClock(p.shift.start)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </T>
              </View>
              {p.workFromHome ? <Chip label="From home" tone="info" /> : null}
              {p.late ? <Chip label={`Late ${p.lateMinutes}m`} tone="warn" /> : null}
              {p.off ? <Chip label={p.off === 'holiday' ? 'Holiday' : 'Weekly off'} /> : null}
            </LinkRow>
          ))}
        </Card>
      ) : (
        <Card>
          <EmptyState icon="people-outline" title="Nobody here" message="No one in this group right now." />
        </Card>
      )}
      {q.hasNextPage ? (
        <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} />
      ) : null}
    </>
  );
}
