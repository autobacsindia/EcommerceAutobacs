/**
 * Tasks tab — four ways to look at my work (ClickUp / Linear style):
 *   List   Late / Today / Upcoming / No date, swipe a card: Done · Tomorrow · Reassign
 *   Board  To do · In progress · Waiting · Done columns, side by side
 *   Week   a Monday–Sunday strip with a dot per busy day; tap a day for its tasks
 *   Jobs   the fitting / service jobs I am on
 * Search and the filter chips are the panel's own list filters (q, due,
 * priority, state) — the server filters; the phone never filters a page it
 * was given. Every list is cursor-paged ("Show more").
 */
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn } from 'react-native-reanimated';
import { tasksApi, errorMessage, type Job, type TaskFilter, type TaskView, type TaskRow } from '../../src/api';
import { addDays, formatDay, istDate } from '../../src/lib/dates';
import { boardColumns, byDay, groupTasks, jobVehicle, weekOf } from '../../src/lib/tasks';
import { TaskCard } from '../../src/tasks/TaskCard';
import { JOBS_KEY, MY_TASKS_KEY, TASKS_ROOT } from '../../src/tasks/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Li, Screen, T } from '../../src/ui';
import { ListSkeleton } from '../../src/ui/kit';
import { ChipRow, Fab, FilterChip, Illustrated, ProgressBar, SearchBar, SectionTitle } from '../../src/ui/premium';
import { haptic } from '../../src/ui/haptics';
import { loaded } from '../../src/lib/queryState';
import { FeatureScreen } from '../../src/featureFlags';
import { FilterRow, FilterSelect } from '../../src/ui/FilterSelect';
import { Pressable, Text } from '../../src/ui/selectable';

type View_ = 'list' | 'board' | 'week' | 'jobs';
type Quick = 'all' | 'overdue' | 'today' | 'week' | 'urgent' | 'high' | 'done';

const VIEWS: { value: View_; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'board', label: 'Board', icon: 'albums-outline' },
  { value: 'week', label: 'Week', icon: 'calendar-outline' },
  { value: 'jobs', label: 'Jobs', icon: 'construct-outline' },
];
const QUICK: { value: Quick; label: string; icon?: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'all', label: 'All open' },
  { value: 'overdue', label: 'Late', icon: 'alert-circle-outline' },
  { value: 'today', label: 'Today', icon: 'today-outline' },
  { value: 'week', label: 'This week' },
  { value: 'urgent', label: 'Urgent', icon: 'flag' },
  { value: 'high', label: 'High', icon: 'flag-outline' },
  { value: 'done', label: 'Done', icon: 'checkmark-done' },
];
const WHOSE: { value: TaskView; label: string }[] = [
  { value: 'mine', label: 'My tasks' },
  { value: 'created', label: 'Tasks I gave' },
  { value: 'following', label: 'Tasks I follow' },
  { value: 'team', label: 'My team’s tasks' },
];
const TASK_SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'updated', label: 'Recently changed' },
];
const filterFor = (k: Quick, q: string): TaskFilter => ({
  ...(k === 'overdue' || k === 'today' || k === 'week' ? { due: k } : {}),
  ...(k === 'urgent' || k === 'high' ? { priority: k } : {}),
  ...(k === 'done' ? { state: 'done' as const } : {}),
  ...(q.trim() ? { q: q.trim() } : {}),
});

function useDebounced<V>(v: V, ms = 300): V {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

function useTaskPages(filter: TaskFilter, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...MY_TASKS_KEY, filter],
    queryFn: ({ pageParam }) => tasksApi.myTasks(pageParam, filter),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

function Failed({ error, retry, what }: { error: unknown; retry: () => void; what: string }) {
  return (error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what={what} /> : <ErrorState message={errorMessage(error)} onRetry={retry} />;
}

// ── list ─────────────────────────────────────────────────────────────────────

function ListView({ filter, searching }: { filter: TaskFilter; searching: boolean }) {
  const q = useTaskPages(filter);
  const v = loaded(q);
  if (v.kind === 'loading') return <ListSkeleton />;
  if (v.kind === 'failed') return <Failed error={v.error} retry={() => void q.refetch()} what="Tasks" />;
  const rows = v.data.pages.flatMap((p) => p.tasks);
  if (!rows.length) {
    return (
      <Card style={{ padding: 0 }}>
        {searching ? (
          <Illustrated icon="search-outline" title="No tasks match" hint="Try fewer words, or another filter." />
        ) : filter.state === 'done' ? (
          <Illustrated icon="checkmark-done-outline" title="Nothing done yet" hint="Finished tasks show here." />
        ) : (
          <Illustrated icon="sparkles-outline" tone="done" title="All clear" hint="No open tasks here. New work from your team shows up straight away." />
        )}
      </Card>
    );
  }
  const groups = filter.state === 'done' ? [{ key: 'done', title: 'Done', tasks: rows }] : filter.sort ? [{ key: 'sorted', title: 'Tasks', tasks: rows }] : groupTasks(rows, istDate());
  return (
    <>
      {groups.map((g) => (
        <View key={g.key} style={{ gap: spacing.sm }}>
          <SectionTitle title={g.title} count={g.tasks.length} tone={g.key === 'overdue' ? 'bad' : g.key === 'today' ? 'warn' : g.key === 'done' ? 'ok' : 'ink'} />
          {g.tasks.map((t) => <TaskCard key={t.id} t={t} />)}
        </View>
      ))}
      {q.hasNextPage ? <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
      {filter.state !== 'done' ? <T kind="caption" style={{ textAlign: 'center' }}>Swipe right for Done · left for Tomorrow or Reassign</T> : null}
    </>
  );
}

// ── board ────────────────────────────────────────────────────────────────────

function BoardView({ filter }: { filter: TaskFilter }) {
  const { width } = useWindowDimensions();
  const open = useTaskPages({ ...filter, state: 'open' });
  const done = useTaskPages({ ...filter, state: 'done' });
  const v = loaded(open);
  if (v.kind === 'failed') return <Failed error={v.error} retry={() => void open.refetch()} what="Tasks" />;
  if (v.kind === 'loading' || (done.data === undefined && !done.error)) return <ListSkeleton />;
  const cols = boardColumns(v.data.pages.flatMap((p) => p.tasks), done.data?.pages[0]?.tasks ?? []);
  const colW = Math.min(300, Math.max(250, width * 0.78));
  const tone: Record<string, string> = { todo: colors.muted, in_progress: colors.info, waiting: colors.warn, done: colors.green };
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={colW + 10} decelerationRate="fast" contentContainerStyle={{ gap: 10, paddingRight: spacing.lg }} style={{ marginRight: -spacing.lg }}>
        {cols.map((c) => (
          <View key={c.key} style={{ width: colW, backgroundColor: colors.track, borderRadius: radius.lg, padding: 8, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingTop: 2 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone[c.key] }} />
              <Text style={{ fontFamily: font.heading, fontSize: 14, color: colors.ink }}>{c.title}</Text>
              <T kind="caption">{c.tasks.length}</T>
            </View>
            {c.tasks.length ? c.tasks.map((t) => <TaskCard key={t.id} t={t} compact swipe={false} />) : (
              <View style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, borderRadius: radius.md, padding: 18, alignItems: 'center' }}>
                <T kind="caption">Nothing here</T>
              </View>
            )}
          </View>
        ))}
      </ScrollView>
      {open.hasNextPage ? <Button label="Load more open tasks" onPress={() => void open.fetchNextPage()} loading={open.isFetchingNextPage} /> : null}
      <T kind="caption" style={{ textAlign: 'center' }}>Open a task to change its status. Done shows the most recent.</T>
    </>
  );
}

// ── week ─────────────────────────────────────────────────────────────────────

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function WeekView({ filter }: { filter: TaskFilter }) {
  const today = istDate();
  const [anchor, setAnchor] = useState(today);
  const [day, setDay] = useState(today);
  const days = useMemo(() => weekOf(anchor), [anchor]);
  const q = useQuery({
    queryKey: [...MY_TASKS_KEY, 'week', days[0], filter],
    queryFn: () => tasksApi.myTasks(null, { ...filter, due: undefined, dueFrom: days[0], dueTo: days[6] }),
  });
  const grouped = byDay(q.data?.tasks ?? [], days);
  const shift = (n: number) => {
    haptic.light();
    const next = addDays(anchor, n * 7);
    setAnchor(next);
    setDay(weekOf(next).includes(today) ? today : weekOf(next)[0]);
  };
  return (
    <>
      <Card style={{ gap: 10, paddingHorizontal: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable onPress={() => shift(-1)} hitSlop={10} accessibilityLabel="Previous week"><Ionicons name="chevron-back" size={20} color={colors.ink} /></Pressable>
          <T kind="bodyBold">{`${formatDay(days[0]).slice(4)} – ${formatDay(days[6]).slice(4)}`}</T>
          <Pressable onPress={() => shift(1)} hitSlop={10} accessibilityLabel="Next week"><Ionicons name="chevron-forward" size={20} color={colors.ink} /></Pressable>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {days.map((d, i) => {
            const on = d === day;
            const n = grouped[d]?.length ?? 0;
            const late = grouped[d]?.some((t) => t.overdue);
            return (
              <Pressable key={d} onPress={() => { haptic.light(); setDay(d); }} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${formatDay(d)}, ${n} tasks`}
                style={{ alignItems: 'center', gap: 4, width: 42, paddingVertical: 8, borderRadius: 14, backgroundColor: on ? colors.green : 'transparent' }}>
                <Text style={{ fontFamily: font.medium, fontSize: 11, color: on ? colors.white : colors.muted }} maxFontSizeMultiplier={1}>{DOW[i]}</Text>
                <Text style={{ fontFamily: font.extrabold, fontSize: 17, color: on ? colors.white : d === today ? colors.green : colors.ink }} maxFontSizeMultiplier={1}>{Number(d.slice(8))}</Text>
                <View style={{ flexDirection: 'row', gap: 2, height: 5 }}>
                  {Array.from({ length: Math.min(n, 3) }, (_, k) => (
                    <View key={k} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: on ? colors.white : late ? colors.bad : colors.green }} />
                  ))}
                </View>
              </Pressable>
            );
          })}
        </View>
      </Card>
      {q.data === undefined && !q.error ? <ListSkeleton rows={3} /> : q.data === undefined ? <Failed error={q.error} retry={() => void q.refetch()} what="Tasks" /> : (
        <Animated.View key={day} entering={FadeIn.duration(180)} style={{ gap: spacing.sm }}>
          <SectionTitle title={day === today ? 'Today' : formatDay(day)} count={grouped[day]?.length ?? 0} />
          {grouped[day]?.length ? grouped[day].map((t: TaskRow) => <TaskCard key={t.id} t={t} />) : (
            <Card style={{ padding: 0 }}><Illustrated icon="cafe-outline" title="Nothing due this day" hint="Tasks without a date are in the List view." /></Card>
          )}
          {q.data?.nextCursor ? <T kind="caption" style={{ textAlign: 'center' }}>A busy week — the List view has the rest.</T> : null}
        </Animated.View>
      )}
    </>
  );
}

// ── jobs ─────────────────────────────────────────────────────────────────────

function JobLine({ j, last }: { j: Job; last: boolean }) {
  const vehicle = jobVehicle(j.details);
  return (
    <Pressable onPress={() => router.push({ pathname: '/jobs/[id]', params: { id: j.id } })} accessibilityRole="button" accessibilityLabel={j.name}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 6 }}>
          <T kind="bodyBold" numberOfLines={2}>{j.name}</T>
          {vehicle ? <T kind="small">{vehicle}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <T kind="caption">{j.code}</T>
            <Chip label={j.statusLabel} tone={j.status === 'late' ? 'bad' : j.status === 'at_risk' ? 'warn' : j.status === 'done' ? 'ok' : 'grey'} />
            {j.dueOn ? <T kind="caption">{`Due ${formatDay(j.dueOn)}`}</T> : null}
          </View>
          {j.progress.total ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ProgressBar value={j.progress.done / j.progress.total} tone={j.progress.overdue ? 'warn' : 'ok'} />
              <T kind="caption">{j.progress.done}/{j.progress.total}</T>
            </View>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

function Jobs() {
  const q = useInfiniteQuery({
    queryKey: JOBS_KEY,
    queryFn: ({ pageParam }) => tasksApi.jobs(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const v = loaded(q);
  if (v.kind === 'loading') return <ListSkeleton />;
  if (v.kind === 'failed') return <Failed error={v.error} retry={() => void q.refetch()} what="Jobs" />;
  const rows = v.data.pages.flatMap((p) => p.projects);
  if (!rows.length) return <Card style={{ padding: 0 }}><Illustrated icon="construct-outline" title="No jobs yet" hint="Fitting and service jobs you are on show up here." /></Card>;
  return (
    <>
      <Card style={{ paddingVertical: 4 }}>
        {rows.map((j, i) => <JobLine key={j.id} j={j} last={i === rows.length - 1} />)}
      </Card>
      {q.hasNextPage ? <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
    </>
  );
}

// ── screen ───────────────────────────────────────────────────────────────────

function TasksTabContent() {
  const [view, setView] = useState<View_>('list');
  const [quick, setQuick] = useState<Quick>('all');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const q = useDebounced(search);
  const [whose, setWhose] = useState<TaskView>('mine');
  const [assignee, setAssignee] = useState('');
  const [sort, setSort] = useState('');
  const people = useQuery({ queryKey: ['task-people'], queryFn: () => tasksApi.people(), enabled: whose === 'team', staleTime: 5 * 60_000 });
  const who: TaskFilter = { view: whose, ...(whose === 'team' && assignee ? { assignee } : {}), ...(sort ? { sort: sort as TaskFilter['sort'] } : {}) };
  const filter = { ...filterFor(view === 'board' && quick === 'done' ? 'all' : quick, q), ...who };

  return (
    <View style={{ flex: 1 }}>
      <Screen
        refreshing={refreshing}
        contentStyle={{ paddingBottom: 110 }}
        onRefresh={async () => {
          setRefreshing(true);
          try {
            await qc.invalidateQueries({ queryKey: view === 'jobs' ? JOBS_KEY : TASKS_ROOT });
          } finally {
            setRefreshing(false);
          }
        }}
      >
        <View style={{ flexDirection: 'row', backgroundColor: colors.track, borderRadius: radius.md, padding: 3 }}>
          {VIEWS.map((v) => {
            const on = v.value === view;
            return (
              <Pressable key={v.value} onPress={() => { haptic.light(); setView(v.value); }} accessibilityRole="tab" accessibilityState={{ selected: on }}
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 8, borderRadius: 10, backgroundColor: on ? colors.card : 'transparent', ...(on ? { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 } : null) }}>
                <Ionicons name={v.icon} size={15} color={on ? colors.green : colors.muted} />
                <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 13, color: on ? colors.ink : colors.muted }} maxFontSizeMultiplier={1.2}>{v.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {view !== 'jobs' ? (
          <>
            <SearchBar value={search} onChange={setSearch} placeholder="Search tasks by title or T-number" />
            <FilterRow active={whose !== 'mine' || !!sort} onClear={() => { setWhose('mine'); setAssignee(''); setSort(''); }}>
              <FilterSelect label="Whose tasks" value={whose} onChange={(v) => { setWhose(v as TaskView); setAssignee(''); }} options={WHOSE} />
              {whose === 'team' ? <FilterSelect label="Person" allLabel="Everyone" value={assignee} onChange={setAssignee} options={(people.data ?? []).map((p) => ({ value: p.id, label: p.name }))} /> : null}
              {view === 'list' ? <FilterSelect label="Sort" allLabel="By due date" value={sort} onChange={setSort} options={TASK_SORTS} /> : null}
            </FilterRow>
            {view !== 'week' ? (
              <ChipRow>
                {QUICK.filter((c) => !(view === 'board' && c.value === 'done')).map((c) => (
                  <FilterChip key={c.value} label={c.label} icon={c.icon} on={quick === c.value} onPress={() => setQuick(c.value)} />
                ))}
              </ChipRow>
            ) : null}
          </>
        ) : null}

        {view === 'list' ? <ListView filter={filter} searching={!!q.trim()} /> : null}
        {view === 'board' ? <BoardView filter={filter} /> : null}
        {view === 'week' ? <WeekView filter={{ ...who, ...(q.trim() ? { q: q.trim() } : {}) }} /> : null}
        {view === 'jobs' ? <Jobs /> : null}
      </Screen>
      {view !== 'jobs' ? <Fab onPress={() => router.push('/tasks/new')} /> : null}
    </View>
  );
}

/** Feature switch "Tasks" (Developer head, staff panel → Feature switches). */
export default function TasksTab() {
  return <FeatureScreen feature="tasks" name="Tasks"><TasksTabContent /></FeatureScreen>;
}
