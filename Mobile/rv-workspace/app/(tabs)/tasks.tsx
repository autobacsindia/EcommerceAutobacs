/**
 * Tasks tab: my open tasks (Overdue / Today / Upcoming / No date) and the jobs
 * I am on. Same data and rules as the staff panel's Tasks module — the app
 * calls /staff/tasks with its own login. Lists are cursor pages ("Show more").
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { tasksApi, errorMessage, type Job, type TaskRow } from '../../src/api';
import { istDate } from '../../src/lib/dates';
import { dueLabel, groupTasks, jobVehicle } from '../../src/lib/tasks';
import { JOBS_KEY, MY_TASKS_KEY } from '../../src/tasks/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Li, Screen, Segmented, T, type Tone } from '../../src/ui';
import { ListSkeleton } from '../../src/ui/kit';


type Tab = 'tasks' | 'jobs';

const STATUS_TONE: Record<string, Tone> = { todo: 'grey', in_progress: 'info', waiting: 'warn', done: 'ok' };

function TaskLine({ t, last }: { t: TaskRow; last: boolean }) {
  const due = dueLabel(t);
  return (
    <Pressable onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: t.id } })} accessibilityRole="button" accessibilityLabel={`${t.code} ${t.title}`}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold" numberOfLines={2}>{t.title}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <T kind="caption">{t.code}</T>
            {due ? <T kind="caption" style={t.overdue ? { color: colors.bad } : undefined}>{due}</T> : null}
            <Chip label={t.statusLabel} tone={STATUS_TONE[t.status] ?? 'grey'} />
            {t.needsAccept ? <Chip label="New — accept" tone="warn" /> : null}
            {t.priority === 'urgent' || t.priority === 'high' ? <Chip label={t.priorityLabel} tone="bad" /> : null}
            {t.checklist.total ? <T kind="caption">{t.checklist.done}/{t.checklist.total} steps</T> : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

function MyTasks() {
  const q = useInfiniteQuery({
    queryKey: MY_TASKS_KEY,
    queryFn: ({ pageParam }) => tasksApi.myTasks(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (q.isPending) return <ListSkeleton />;
  if (q.error) {
    return (q.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Tasks" /> : (
      <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
    );
  }
  const rows = q.data.pages.flatMap((p) => p.tasks);
  if (!rows.length) {
    return <Card><T kind="small">No open tasks. New tasks from your team show up here.</T></Card>;
  }
  return (
    <>
      {groupTasks(rows, istDate()).map((g) => (
        <View key={g.key} style={{ gap: spacing.sm }}>
          <T kind="label" style={g.key === 'overdue' ? { color: colors.bad } : undefined}>{`${g.title} (${g.tasks.length})`}</T>
          <Card style={{ paddingVertical: 4 }}>
            {g.tasks.map((t, i) => <TaskLine key={t.id} t={t} last={i === g.tasks.length - 1} />)}
          </Card>
        </View>
      ))}
      {q.hasNextPage ? <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
    </>
  );
}

function JobLine({ j, last }: { j: Job; last: boolean }) {
  const vehicle = jobVehicle(j.details);
  return (
    <Pressable onPress={() => router.push({ pathname: '/jobs/[id]', params: { id: j.id } })} accessibilityRole="button" accessibilityLabel={j.name}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold" numberOfLines={2}>{j.name}</T>
          {vehicle ? <T kind="small">{vehicle}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <T kind="caption">{j.code}</T>
            <Chip label={j.statusLabel} tone={j.status === 'late' ? 'bad' : j.status === 'at_risk' ? 'warn' : j.status === 'done' ? 'ok' : 'grey'} />
            {j.progress.total ? <T kind="caption">{j.progress.done}/{j.progress.total} tasks done</T> : null}
          </View>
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
  if (q.isPending) return <ListSkeleton />;
  if (q.error) {
    return (q.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Jobs" /> : (
      <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
    );
  }
  const rows = q.data.pages.flatMap((p) => p.projects);
  if (!rows.length) return <Card><T kind="small">No jobs yet. Fitting and service jobs you are on show up here.</T></Card>;
  return (
    <>
      <Card style={{ paddingVertical: 4 }}>
        {rows.map((j, i) => <JobLine key={j.id} j={j} last={i === rows.length - 1} />)}
      </Card>
      {q.hasNextPage ? <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
    </>
  );
}

export default function TasksTab() {
  const [view, setView] = useState<Tab>('tasks');
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try {
          await qc.invalidateQueries({ queryKey: view === 'tasks' ? MY_TASKS_KEY : JOBS_KEY });
        } finally {
          setRefreshing(false);
        }
      }}
    >
      <T kind="h1">Tasks</T>
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: 'tasks', label: 'My tasks' },
          { value: 'jobs', label: 'Jobs' },
        ]}
      />
      {view === 'tasks' ? <MyTasks /> : <Jobs />}
    </Screen>
  );
}
