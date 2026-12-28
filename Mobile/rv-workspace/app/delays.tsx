/**
 * My delays (GET /staff/delays/me) — every team, same as RV web's "My delays":
 * what this person owns that is late, due today or coming up, with the reason
 * already given. Counts are the server's. A task opens the task; an order opens
 * the order when this person has an Orders list (else RV web).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { teamsApi, type DelayBucket, type DelayItem } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatMinutes, formatWhen } from '../src/lib/dates';
import { DELAYS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Card, Chip, Li, Screen, Segmented, T, type Tone } from '../src/ui';
import { Empty, PagedList, StatTile } from '../src/ui/kit';
import { Pressable } from '../src/ui/selectable';

const BUCKET: Record<DelayBucket, { label: string; tone: Tone }> = {
  late: { label: 'Late', tone: 'bad' },
  today: { label: 'Today', tone: 'warn' },
  pending: { label: 'Coming up', tone: 'grey' },
};

type Filter = 'all' | DelayBucket;

function Line({ d, last, canOpenOrder }: { d: DelayItem; last: boolean; canOpenOrder: boolean }) {
  const b = BUCKET[d.bucket];
  const open = d.task?.id
    ? () => router.push({ pathname: '/tasks/[id]', params: { id: d.task!.id } })
    : d.order?.id && canOpenOrder
      ? () => router.push({ pathname: '/orders/[id]', params: { id: d.order!.id, list: 'processing' } })
      : d.project?.id
        ? () => router.push({ pathname: '/jobs/[id]', params: { id: d.project!.id } })
        : null;
  const body = (
    <Li last={last}>
      <View style={{ flex: 1, gap: 4 }}>
        <T kind="bodyBold" numberOfLines={2}>{d.title}</T>
        {d.subtitle ? <T kind="small" numberOfLines={1}>{d.subtitle}</T> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={b.label} tone={b.tone} />
          {d.stageLabel ? <Chip label={d.stageLabel} tone="grey" /> : null}
          {d.bucket === 'late' && d.minutesLate ? <T kind="caption">{formatMinutes(d.minutesLate)} late</T> : null}
          {d.bucket !== 'late' && d.dueAt ? <T kind="caption">Due {formatWhen(d.dueAt)}</T> : null}
        </View>
        {d.reason ? (
          <T kind="caption">Reason: {d.reason.label}{d.reason.note ? ` — ${d.reason.note}` : ''}</T>
        ) : d.bucket === 'late' && d.kind === 'parcel' ? (
          <T kind="caption" style={{ color: colors.bad }}>No reason given yet — add it on RV web (Deliveries).</T>
        ) : null}
      </View>
      {open ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
    </Li>
  );
  return open ? (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`${d.title}, ${b.label}`}>{body}</Pressable>
  ) : body;
}

export default function Delays() {
  const qc = useQueryClient();
  const access = useAccess();
  const [filter, setFilter] = useState<Filter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...DELAYS_KEY, filter],
    queryFn: ({ pageParam }) => teamsApi.delays(pageParam, filter === 'all' ? undefined : filter),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const s = query.data?.pages[0]?.summary;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: DELAYS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'My delays' }} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="Late" value={s?.late} tone={s?.late ? 'bad' : 'ink'} icon="alert-circle-outline" loading={query.isPending} onPress={() => setFilter('late')} />
        <StatTile label="Due today" value={s?.today} tone={s?.today ? 'warn' : 'ink'} icon="today-outline" loading={query.isPending} onPress={() => setFilter('today')} />
        <StatTile label="Coming up" value={s?.pending} icon="time-outline" loading={query.isPending} onPress={() => setFilter('pending')} />
      </View>
      <Segmented
        value={filter}
        onChange={setFilter}
        options={[{ value: 'all', label: 'All' }, { value: 'late', label: 'Late' }, { value: 'today', label: 'Today' }, { value: 'pending', label: 'Coming up' }]}
      />
      <PagedList
        query={query}
        what="My delays"
        // The server pages one tab; the check here covers a server that does not know ?bucket= yet.
        rowsOf={(p) => p.items.filter((d) => filter === 'all' || d.bucket === filter)}
        empty={<Empty icon="checkmark-done-outline" title="Nothing late" hint="Everything you own is on time. Nice." />}
        render={(rows) => (
          <Card style={{ paddingVertical: 4 }}>
            {rows.map((d, i) => <Line key={d.key} d={d} last={i === rows.length - 1} canOpenOrder={access.orderLists.length > 0} />)}
          </Card>
        )}
      />
    </Screen>
  );
}
