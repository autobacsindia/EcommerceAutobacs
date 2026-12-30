/**
 * Delays, as RV web's "My delays":
 *   Mine       GET /staff/delays/me           what this person owns that is late, due today or coming up
 *   My team    GET /staff/delays              a head: their own team; the admin: everyone (the server decides)
 *   A person   GET /staff/delays/people/:id   opened from the team list (this screen with ?person=)
 * On a row: say why a parcel is overdue, mark a task done, or open the record.
 * Counts and lateness are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, teamsApi, type DelayBucket, type DelayItem, type DelayPerson } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { canExplainHere, delayFacts, delayWhen, officeTime, STAFF_TEAMS } from '../src/lib/delays';
import { listFilters, type ListQuery } from '../src/lib/listFilters';
import { canOpenOrders } from '../src/lib/roles';
import { OverdueReasonForm } from '../src/orders/OverdueReason';
import { TASKS_ROOT } from '../src/tasks/keys';
import { DELAYS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Li, Screen, Segmented, T, type Tone } from '../src/ui';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { Empty, PagedList, StatTile } from '../src/ui/kit';
import { Pressable } from '../src/ui/selectable';
import { showToast } from '../src/ui/toast';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const BUCKET: Record<DelayBucket, { label: string; tone: Tone }> = {
  late: { label: 'Late', tone: 'bad' },
  today: { label: 'Today', tone: 'warn' },
  pending: { label: 'Coming up', tone: 'grey' },
};

type Filter = 'all' | DelayBucket;

function Line({ d, last, canOpenOrder }: { d: DelayItem; last: boolean; canOpenOrder: boolean }) {
  const qc = useQueryClient();
  const [explaining, setExplaining] = useState(false);
  // Not optimistic: the row leaves when the server's new list says so.
  const done = useMutation({
    meta: { haptic: true },
    mutationFn: () => teamsApi.finishTask(d.task!),
    onSuccess: () => showToast({ text: 'Task marked done', icon: 'checkmark-circle-outline', tone: 'ok' }),
    onSettled: () => Promise.all([DELAYS_KEY, TASKS_ROOT].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const b = BUCKET[d.bucket];
  const open = d.task?.id
    ? () => router.push({ pathname: '/tasks/[id]', params: { id: d.task!.id } })
    : d.order?.id && canOpenOrder
      ? () => router.push({ pathname: '/orders/[id]', params: { id: d.order!.id, list: 'processing' } })
      : d.project?.id
        ? () => router.push({ pathname: '/jobs/[id]', params: { id: d.project!.id } })
        : null;
  const facts = delayFacts(d);
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <View style={{ flex: 1, gap: 4 }}>
        <T kind="bodyBold" numberOfLines={2}>{d.title}</T>
        {d.subtitle ? <T kind="small" numberOfLines={1}>{d.subtitle}</T> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={b.label} tone={b.tone} />
          {d.stageLabel ? <Chip label={d.stageLabel} tone="grey" /> : null}
          <T kind="caption">{delayWhen(d)}</T>
        </View>
        {d.reason ? <T kind="caption">Reason: {d.reason.label}{d.reason.note ? ` — ${d.reason.note}` : ''}</T>
          : d.bucket === 'late' ? <T kind="caption" style={{ color: colors.bad }}>No reason yet</T> : null}
        {facts.length ? <T kind="caption">{facts.join(' · ')}</T> : null}
      </View>
      {open ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
    </View>
  );
  return (
    <Li last={last}>
      <View style={{ flex: 1, gap: spacing.sm }}>
        {open ? <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`${d.title}, ${b.label}`}>{body}</Pressable> : body}
        {explaining ? (
          <OverdueReasonForm orderId={d.order!.id} shipmentId={d.shipmentId!} expectedDate={d.etaDay ?? null} withFile={false} onClose={() => setExplaining(false)} />
        ) : canExplainHere(d) ? (
          <Button label={d.reason ? 'Change reason' : 'Give reason'} icon="chatbox-ellipses-outline" onPress={() => setExplaining(true)} />
        ) : null}
        {d.task && d.task.rev != null ? <Button label="Mark done" icon="checkmark-circle-outline" loading={done.isPending} onPress={() => done.mutate()} /> : null}
        {done.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(done.error)}</T> : null}
      </View>
    </Li>
  );
}

/** One person's list: my own, or (with `personId`) someone a head or the admin opened. */
function DelayList({ personId, filters }: { personId?: string; filters?: ListQuery }) {
  const access = useAccess();
  const [filter, setFilter] = useState<Filter>('all');
  const query = useInfiniteQuery({
    queryKey: personId ? [...DELAYS_KEY, 'person', personId, filters, filter] : [...DELAYS_KEY, filter],
    queryFn: ({ pageParam }) => (personId
      ? teamsApi.personDelays(personId, pageParam, { ...filters, ...(filter === 'all' ? {} : { bucket: filter }) })
      : teamsApi.delays(pageParam, filter === 'all' ? undefined : filter)),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const first = query.data?.pages[0];
  const s = first?.summary;
  return (
    <>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="Late" value={s?.late} tone={s?.late ? 'bad' : 'ink'} icon="alert-circle-outline" loading={query.isPending} onPress={() => setFilter('late')} />
        <StatTile label="Due today" value={s?.today} tone={s?.today ? 'warn' : 'ink'} icon="today-outline" loading={query.isPending} onPress={() => setFilter('today')} />
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="Coming up" value={s?.pending} icon="time-outline" loading={query.isPending} onPress={() => setFilter('pending')} />
        <StatTile label="Late, no reason" value={s?.noReason} tone={s?.noReason ? 'bad' : 'ink'} icon="help-circle-outline" loading={query.isPending} />
      </View>
      <Segmented
        value={filter}
        onChange={setFilter}
        options={[{ value: 'all', label: 'All' }, { value: 'late', label: 'Late' }, { value: 'today', label: 'Today' }, { value: 'pending', label: 'Coming up' }]}
      />
      {first?.truncated ? <T kind="caption">The list is capped, so the oldest work may be missing.</T> : null}
      <PagedList
        query={query}
        what="Delays"
        // The server pages one tab; the check here covers a server that does not know ?bucket= yet.
        rowsOf={(p) => p.items.filter((d) => filter === 'all' || d.bucket === filter)}
        empty={<Empty icon="checkmark-done-outline" title="Nothing here" hint="Nothing late, due today or coming up in this list." />}
        render={(rows) => (
          <Card style={{ paddingVertical: 4 }}>
            {rows.map((d, i) => <Line key={d.key} d={d} last={i === rows.length - 1} canOpenOrder={canOpenOrders(access)} />)}
          </Card>
        )}
      />
    </>
  );
}

function PersonCard({ p, filters }: { p: DelayPerson; filters: ListQuery }) {
  const { control, from, to } = filters;
  const body = (
    <Card style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{p.name}</T>
        <Chip label={`${p.late} late`} tone={p.late ? 'bad' : 'grey'} />
      </View>
      <T kind="caption">{p.teamLabel}{p.id ? '' : ' · no one to own it: the team has no head'}</T>
      <T kind="small">{[`${p.today} due today`, `${p.pending} coming up`, `${officeTime(p.minutesLate)} late in all`, `${p.noReason} with no reason`].join(' · ')}</T>
    </Card>
  );
  if (!p.id) return body;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${p.name}, ${p.late} late`}
      onPress={() => router.push({ pathname: '/delays', params: { person: p.id!, name: p.name, team: p.teamLabel, ...(control && { control }), ...(from && { from }), ...(to && { to }) } })}
    >
      {body}
    </Pressable>
  );
}

function People({ admin }: { admin: boolean }) {
  // A head's list is their own team: the server refuses another, so no team choice is shown.
  const list = useListFilters(listFilters.delayPeople(admin ? Object.entries(STAFF_TEAMS).map(([value, label]) => ({ value, label })) : []));
  const query = useInfiniteQuery({
    queryKey: [...DELAYS_KEY, 'people', list.query],
    queryFn: ({ pageParam }) => teamsApi.delayPeople(pageParam, list.query),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const first = query.data?.pages[0];
  const t = first?.totals;
  return (
    <>
      <ListFilters list={list} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="Late" value={t?.late} tone={t?.late ? 'bad' : 'ink'} icon="alert-circle-outline" loading={query.isPending} />
        <StatTile label="Due today" value={t?.today} tone={t?.today ? 'warn' : 'ink'} icon="today-outline" loading={query.isPending} />
        <StatTile label="Late, no reason" value={t?.noReason} tone={t?.noReason ? 'bad' : 'ink'} icon="help-circle-outline" loading={query.isPending} />
      </View>
      {first ? (
        <T kind="caption">
          {[t?.outside != null ? `${t.outside} late for reasons outside our control` : '', first.asOf ? `as of ${formatWhen(first.asOf)}` : '', first.truncated ? 'the list is capped' : ''].filter(Boolean).join(' · ')}
        </T>
      ) : null}
      <PagedList
        query={query}
        what="Delays by person"
        rowsOf={(p) => p.people}
        empty={<Empty icon="checkmark-done-outline" title="Nobody has anything late, due today or coming up" />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => <PersonCard key={p.key} p={p} filters={list.query} />)}</View>}
      />
    </>
  );
}

export default function Delays() {
  const qc = useQueryClient();
  const access = useAccess();
  const { person, name, team, control, from, to } = useLocalSearchParams<{ person?: string; name?: string; team?: string; control?: string; from?: string; to?: string }>();
  const [view, setView] = useState<'mine' | 'people'>('mine');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: DELAYS_KEY }));
  // Only the admin has no hot soup of their own (lib/roles.ts).
  const admin = access.teamSummary && !access.hotSoup;
  if (person) {
    return (
      <Screen {...pull}>
        <Stack.Screen options={{ title: name || 'Delays' }} />
        {team ? <T kind="small">{team}</T> : null}
        <DelayList personId={person} filters={{ ...(control && { control }), ...(from && { from }), ...(to && { to }) }} />
      </Screen>
    );
  }
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'My delays' }} />
      {access.teamSummary ? <Segmented value={view} onChange={setView} options={[{ value: 'mine', label: 'Mine' }, { value: 'people', label: admin ? 'Everyone' : 'My team' }]} /> : null}
      {view === 'people' && access.teamSummary ? <People admin={admin} /> : <DelayList />}
    </Screen>
  );
}
