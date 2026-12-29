/**
 * Tasks tab — five ways to look at my work (ClickUp / Linear style):
 *   List   Late / Today / Upcoming / No date, swipe a card: Done · Tomorrow · Reassign
 *   Board  To do · In progress · Waiting · Done columns, side by side
 *   Week   a Monday–Sunday strip with a dot per busy day; tap a day for its tasks
 *   Month  what was due or finished in a month, and how it went
 *   Jobs   the fitting / service jobs I am on
 * Search and the filter chips are the panel's own list filters (q, due,
 * priority, state) — the server filters; the phone never filters a page it
 * was given. Every list is cursor-paged ("Show more").
 * "Whose tasks" also holds Personal, Dates to approve, Trash and the comments
 * given to me. `?view=approvals` (from Approvals and Home) opens the dates.
 */
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn } from 'react-native-reanimated';
import { tasksApi, taskToolsApi, errorMessage, type Job, type TaskFilter, type TaskView, type TaskRow } from '../../src/api';
import { addDays, formatDay, istDate } from '../../src/lib/dates';
import { boardColumns, byDay, groupTasks, groupTasksBy, jobVehicle, searchFilter, TASK_GROUPINGS, weekOf, type TaskGrouping } from '../../src/lib/tasks';
import { useSession } from '../../src/auth/session';
import { AssignedComments } from '../../src/tasks/AssignedComments';
import { BulkBar } from '../../src/tasks/BulkBar';
import { useDebounced } from '../../src/tasks/DetailsFields';
import { MonthView } from '../../src/tasks/MonthView';
import { TaskCard } from '../../src/tasks/TaskCard';
import { ASSIGNED_COMMENTS_KEY, JOBS_KEY, MY_TASKS_KEY, PEOPLE_KEY, spaceKey, TASKS_ROOT } from '../../src/tasks/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Li, Screen, T } from '../../src/ui';
import { ListSkeleton } from '../../src/ui/kit';
import { ChipRow, Fab, FilterChip, Illustrated, ProgressBar, SearchBar, SectionTitle } from '../../src/ui/premium';
import { haptic } from '../../src/ui/haptics';
import { loaded } from '../../src/lib/queryState';
import { FeatureScreen } from '../../src/featureFlags';
import { FilterRow, FilterSelect } from '../../src/ui/FilterSelect';
import { Pressable, Text } from '../../src/ui/selectable';

type View_ = 'list' | 'board' | 'week' | 'month' | 'jobs';
/** Whose tasks, plus three lists that are not "whose": they always show as a plain list. */
type Whose = TaskView | 'trash' | 'comments';
const PLAIN: Whose[] = ['approvals', 'trash', 'comments'];
type Quick = 'all' | 'overdue' | 'today' | 'week' | 'urgent' | 'high' | 'done';

const VIEWS: { value: View_; label: string }[] = [
  { value: 'list', label: 'List' },
  { value: 'board', label: 'Board' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'jobs', label: 'Jobs' },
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
const WHOSE: { value: Whose; label: string }[] = [
  { value: 'mine', label: 'My tasks' },
  { value: 'created', label: 'Tasks I gave' },
  { value: 'following', label: 'Tasks I follow' },
  { value: 'team', label: 'My team’s tasks' },
  { value: 'personal', label: 'Personal (only you)' },
  { value: 'approvals', label: 'Dates to approve' },
  { value: 'comments', label: 'Comments given to me' },
  { value: 'trash', label: 'Trash' },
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
  ...searchFilter(q),
});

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

const EMPTY: Partial<Record<Whose, [string, string]>> = {
  personal: ['Your private list is empty', 'Add reminders and to-dos only you can see. Nobody else can open them, not even the admin.'],
  approvals: ['No dates to approve', 'When someone you approve for asks for a new date, or sets one far ahead, it waits here for you.'],
  trash: ['Trash is empty', 'Deleted tasks land here. Restore one and it comes back with its comments, files and time.'],
  following: ['You aren’t following any tasks', 'Open a task and press Follow to hear about it without doing it.'],
  created: ['You haven’t given out any tasks', 'Give a job to someone in your team and follow it here.'],
};

/** What the approver is being asked, under the card. */
function Asked({ t }: { t: TaskRow }) {
  const ask = t.lateRequest?.status === 'pending' ? t.lateRequest : t.dueApproval?.status === 'pending' ? t.dueApproval : null;
  return ask ? <T kind="caption" style={{ paddingHorizontal: 4 }}>{`${ask.requestedBy.name || 'Someone'} asks for ${formatDay(ask.dueOn)}${ask.waitingOn ? `, for ${ask.waitingOn} to decide` : ''}`}</T> : null;
}

function ListView({ filter, searching, whose, groupBy }: { filter: TaskFilter; searching: boolean; whose: Whose; groupBy: TaskGrouping }) {
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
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
        ) : EMPTY[whose] ? (
          <Illustrated icon={whose === 'trash' ? 'trash-outline' : whose === 'personal' ? 'lock-closed-outline' : 'list-outline'} title={EMPTY[whose]![0]} hint={EMPTY[whose]![1]} />
        ) : (
          <Illustrated icon="sparkles-outline" tone="done" title="All clear" hint="No open tasks here. New work from your team shows up straight away." />
        )}
      </Card>
    );
  }
  const chosen = rows.filter((t) => picked.includes(t.id));
  const summary = v.data.pages[0]?.summary;
  const groups = filter.state === 'done' ? [{ key: 'done', title: 'Done', tasks: rows }]
    : whose === 'trash' ? [{ key: 'trash', title: 'Trash', tasks: rows }]
      : whose === 'approvals' ? [{ key: 'approvals', title: 'Dates to approve', tasks: rows }]
        : groupBy ? groupTasksBy(rows, groupBy) : filter.sort ? [{ key: 'sorted', title: 'Tasks', tasks: rows }] : groupTasks(rows, istDate());
  return (
    <>
      {whose !== 'trash' ? picking ? (
        <BulkBar picked={chosen} onDone={(failed) => { setPicked(failed); setPicking(failed.length > 0); }} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T kind="caption">{summary ? `${summary.count}${summary.capped ? ' or more' : ''} ${summary.count === 1 ? 'task' : 'tasks'}` : ''}</T>
          <Button label="Change several" variant="ghost" onPress={() => { setPicked([]); setPicking(true); }} />
        </View>
      ) : null}
      {groups.map((g) => (
        <View key={g.key} style={{ gap: spacing.sm }}>
          <SectionTitle title={g.title} count={g.tasks.length} tone={g.key === 'overdue' ? 'bad' : g.key === 'today' ? 'warn' : g.key === 'done' ? 'ok' : 'ink'} />
          {g.tasks.map((t) => (
            <View key={t.id} style={{ gap: 4 }}>
              <TaskCard t={t} {...(picking ? { picked: picked.includes(t.id), onPick: () => setPicked(picked.includes(t.id) ? picked.filter((x) => x !== t.id) : [...picked, t.id]) } : {})} />
              {whose === 'approvals' ? <Asked t={t} /> : null}
            </View>
          ))}
        </View>
      ))}
      {q.hasNextPage ? <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
      {!filter.state && !picking && whose !== 'approvals' ? <T kind="caption" style={{ textAlign: 'center' }}>Swipe right for Done · left for Tomorrow or Reassign</T> : null}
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
  const cols = boardColumns(v.data.pages.flatMap((p) => p.tasks), done.data?.pages.flatMap((p) => p.tasks) ?? []);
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
      {done.hasNextPage ? <Button label="Load more done tasks" onPress={() => void done.fetchNextPage()} loading={done.isFetchingNextPage} /> : null}
      {done.error ? <T kind="small" style={{ color: colors.bad, textAlign: 'center' }}>{errorMessage(done.error)}</T> : null}
      <T kind="caption" style={{ textAlign: 'center' }}>Open a task to change its status.</T>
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
  const q = useTaskPages({ ...filter, due: undefined, dueFrom: days[0], dueTo: days[6] });
  const grouped = byDay(q.data?.pages.flatMap((p) => p.tasks) ?? [], days);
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
          {q.hasNextPage ? (
            <>
              <T kind="caption" style={{ textAlign: 'center' }}>A busy week: some of its tasks are not loaded yet.</T>
              <Button label="Load more of this week" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} />
            </>
          ) : null}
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
  const [state, setState] = useState<'active' | 'archived'>('active');
  const q = useInfiniteQuery({
    queryKey: [...JOBS_KEY, state],
    queryFn: ({ pageParam }) => tasksApi.jobs(pageParam, state),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const v = loaded(q);
  const first = q.data?.pages[0];
  const rows = q.data?.pages.flatMap((p) => p.projects) ?? [];
  return (
    <>
      <ChipRow>
        <FilterChip label="Active" on={state === 'active'} onPress={() => setState('active')} />
        <FilterChip label="Deleted" on={state === 'archived'} onPress={() => setState('archived')} />
      </ChipRow>
      {first?.canCreate && state === 'active' ? <Button label="New project" icon="add" onPress={() => router.push({ pathname: '/jobs/new', params: { pickOwner: first.canPickOwner ? '1' : '0' } })} /> : null}
      {v.kind === 'loading' ? <ListSkeleton /> : v.kind === 'failed' ? <Failed error={v.error} retry={() => void q.refetch()} what="Jobs" /> : rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((j, i) => <JobLine key={j.id} j={j} last={i === rows.length - 1} />)}
        </Card>
      ) : (
        <Card style={{ padding: 0 }}><Illustrated icon="construct-outline" title={state === 'active' ? 'No jobs yet' : 'No deleted projects'} hint={state === 'active' ? 'Fitting and service jobs you are on show up here.' : 'A deleted project can be restored from here.'} /></Card>
      )}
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
  const { me } = useSession();
  const isAdmin = me?.role === 'admin';
  const isHead = !!me?.staff?.isHead;
  const [whose, setWhose] = useState<Whose>('mine');
  const [team, setTeam] = useState('');
  const [list, setList] = useState('');
  const [groupBy, setGroupBy] = useState<TaskGrouping>('');
  const [everyone, setEveryone] = useState(false);
  const [assignee, setAssignee] = useState('');
  const [sort, setSort] = useState('');
  const pickWhose = (v: Whose) => { setWhose(v); setAssignee(''); setTeam(''); setList(''); };
  // Opened from Approvals or Home: works when the tab is already open. The
  // param is taken off once used, so opening it again works the next time too.
  const params = useLocalSearchParams<{ view?: string }>();
  const navigation = useNavigation<{ setParams: (p: { view?: string }) => void }>();
  const [asked, setAsked] = useState<string | undefined>();
  if (params.view !== asked) {
    setAsked(params.view);
    if (params.view === 'approvals') {
      setView('list');
      setSearch('');
      pickWhose('approvals');
    }
  }
  useEffect(() => { if (params.view) navigation.setParams({ view: undefined }); }, [params.view, navigation]);
  const people = useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), enabled: whose === 'team', staleTime: 5 * 60_000 });
  const spaceTeam = isAdmin ? team : me?.staff?.team ?? '';
  const space = useQuery({ queryKey: spaceKey(spaceTeam), queryFn: () => taskToolsApi.space(spaceTeam), enabled: whose === 'team' && !!spaceTeam, staleTime: 60_000, retry: 0 });
  const teams = [...new Map((people.data ?? []).filter((p) => p.team).map((p) => [p.team, p.teamLabel])).entries()].map(([value, label]) => ({ value, label }));
  const lists = space.data ? [
    ...space.data.folders.flatMap((f) => f.lists.map((l) => ({ value: l.id, label: `${f.name}: ${l.name} (${l.open})` }))),
    ...space.data.lists.map((l) => ({ value: l.id, label: `${l.name} (${l.open})` })),
    { value: 'none', label: `Other tasks (${space.data.other})` },
  ] : [];
  const plain = PLAIN.includes(whose);
  const mode: View_ = plain && view !== 'jobs' && view !== 'month' ? 'list' : view;
  const who: TaskFilter = {
    // Trash: a head sees the team's, the admin everyone's, others what they gave out (as on RV web).
    view: whose === 'trash' ? (isAdmin || isHead ? 'team' : 'created') : whose === 'comments' ? 'mine' : whose,
    ...(whose === 'trash' ? { state: 'archived' as const } : {}),
    ...(whose === 'team' && assignee ? { assignee } : {}),
    ...(whose === 'team' && team ? { team } : {}),
    ...(whose === 'team' && list ? { list } : {}),
    ...(whose === 'approvals' && isAdmin && everyone ? { scope: 'all' as const } : {}),
    ...(sort && !plain ? { sort: sort as TaskFilter['sort'] } : {}),
  };
  const filter = { ...filterFor(plain || (mode === 'board' && quick === 'done') ? 'all' : quick, q), ...who };
  const whoseOptions = WHOSE.filter((w) => w.value !== 'approvals' || isAdmin || isHead || whose === 'approvals');

  return (
    <View style={{ flex: 1 }}>
      <Screen
        refreshing={refreshing}
        contentStyle={{ paddingBottom: 110 }}
        onRefresh={async () => {
          setRefreshing(true);
          try {
            await qc.invalidateQueries({ queryKey: view === 'jobs' ? JOBS_KEY : whose === 'comments' && view !== 'month' ? ASSIGNED_COMMENTS_KEY : TASKS_ROOT });
          } finally {
            setRefreshing(false);
          }
        }}
      >
        <View style={{ flexDirection: 'row', backgroundColor: colors.track, borderRadius: radius.md, padding: 3 }}>
          {VIEWS.map((v) => {
            const on = v.value === mode;
            return (
              <Pressable key={v.value} onPress={() => { haptic.light(); setView(v.value); if (plain && (v.value === 'board' || v.value === 'week')) pickWhose('mine'); }} accessibilityRole="tab" accessibilityState={{ selected: on }}
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 8, borderRadius: 10, backgroundColor: on ? colors.card : 'transparent', ...(on ? { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 } : null) }}>
                <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 13, color: on ? colors.ink : colors.muted }} maxFontSizeMultiplier={1.2}>{v.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {view !== 'jobs' && view !== 'month' ? (
          <>
            {whose !== 'comments' ? <SearchBar value={search} onChange={setSearch} placeholder="Search by title, T-number or #tag" /> : null}
            <FilterRow active={whose !== 'mine' || !!sort || !!groupBy} onClear={() => { pickWhose('mine'); setSort(''); setGroupBy(''); }}>
              <FilterSelect label="Whose tasks" value={whose} onChange={(v) => pickWhose(v as Whose)} options={whoseOptions} />
              {whose === 'team' && isAdmin ? <FilterSelect label="Team" allLabel="Every team" value={team} onChange={(v) => { setTeam(v); setList(''); setAssignee(''); }} options={teams} /> : null}
              {whose === 'team' ? <FilterSelect label="Person" allLabel="Everyone" value={assignee} onChange={setAssignee} options={(people.data ?? []).filter((p) => !team || p.team === team).map((p) => ({ value: p.id, label: p.name }))} /> : null}
              {whose === 'team' && lists.length > 1 ? <FilterSelect label="List" allLabel="Every list" value={list} onChange={setList} options={lists} /> : null}
              {mode === 'list' && !plain ? <FilterSelect label="Sort" allLabel="By due date" value={sort} onChange={setSort} options={TASK_SORTS} /> : null}
              {mode === 'list' && !plain ? <FilterSelect label="Group by" allLabel="Group: due date" value={groupBy} onChange={(v) => setGroupBy(v as TaskGrouping)} options={TASK_GROUPINGS} /> : null}
            </FilterRow>
            {whose === 'team' && spaceTeam ? <Button label="Folders and lists" icon="folder-open-outline" onPress={() => router.push({ pathname: '/tasks/lists', params: { team: spaceTeam } })} /> : null}
            {whose === 'approvals' && isAdmin ? (
              <ChipRow>
                <FilterChip label="For me to decide" on={!everyone} onPress={() => setEveryone(false)} />
                <FilterChip label="All waiting dates" on={everyone} onPress={() => setEveryone(true)} />
              </ChipRow>
            ) : null}
            {mode !== 'week' && !plain ? (
              <ChipRow>
                {QUICK.filter((c) => !(mode === 'board' && c.value === 'done')).map((c) => (
                  <FilterChip key={c.value} label={c.label} icon={c.icon} on={quick === c.value} onPress={() => setQuick(c.value)} />
                ))}
              </ChipRow>
            ) : null}
          </>
        ) : null}

        {mode === 'list' ? whose === 'comments' ? <AssignedComments /> : <ListView key={whose} whose={whose} groupBy={plain ? '' : groupBy} filter={filter} searching={!!q.trim()} /> : null}
        {mode === 'board' ? <BoardView filter={filter} /> : null}
        {mode === 'week' ? <WeekView filter={{ ...who, ...searchFilter(q) }} /> : null}
        {mode === 'month' ? <MonthView /> : null}
        {view === 'jobs' ? <Jobs /> : null}
      </Screen>
      {view !== 'jobs' ? <Fab onPress={() => router.push(whose === 'personal' ? { pathname: '/tasks/new', params: { personal: '1' } } : '/tasks/new')} /> : null}
    </View>
  );
}

/** Feature switch "Tasks" (Developer head, staff panel → Feature switches). */
export default function TasksTab() {
  return <FeatureScreen feature="tasks" name="Tasks"><TasksTabContent /></FeatureScreen>;
}
