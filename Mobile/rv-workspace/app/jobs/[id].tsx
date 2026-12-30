/**
 * One job (a panel project): its facts and people, job details and slips, its
 * tasks, and its updates (words, photos and files). Editing, archiving and the
 * details form show by the server's `can`; amounts are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, tasksApi, taskToolsApi, type Job } from '../../src/api';
import { useMe } from '../../src/auth/session';
import { formatDay } from '../../src/lib/dates';
import { dueLabel } from '../../src/lib/tasks';
import { stageOf } from '../../src/lib/taskDetails';
import { loaded } from '../../src/lib/queryState';
import { colourOf } from '../../src/tasks/ColourPicker';
import { JobDetailsCard } from '../../src/tasks/JobDetailsCard';
import { JobUpdates } from '../../src/tasks/JobUpdates';
import { LinkedMoney } from '../../src/tasks/LinkedMoney';
import { ProjectForm } from '../../src/tasks/ProjectForm';
import { jobKey, JOBS_KEY, jobTasksKey, PROJECT_PICK_KEY } from '../../src/tasks/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Li, Loading, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { FilterSelect } from '../../src/ui/FilterSelect';
import { ProgressBar } from '../../src/ui/premium';
import { Pressable } from '../../src/ui/selectable';
import { showToast } from '../../src/ui/toast';

function Work({ j }: { j: Job }) {
  const [state, setState] = useState<'open' | 'done'>('open');
  const [list, setList] = useState('');
  const work = useInfiniteQuery({
    queryKey: [...jobTasksKey(j.id), state, list],
    queryFn: ({ pageParam }) => tasksApi.jobTasks(j.id, pageParam, { state, ...(list ? { projectList: list } : {}) }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const v = loaded(work);
  const tasks = v.kind === 'ready' ? v.data.pages.flatMap((p) => p.tasks) : [];
  const nameOf = (id?: string | null) => j.lists?.find((l) => l.id === id)?.name;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="h2">{`Work to do${j.progress.total ? ` (${j.progress.done}/${j.progress.total} done)` : ''}`}</T>
      {j.progress.total ? <ProgressBar value={j.progress.done / j.progress.total} tone={j.progress.overdue ? 'warn' : 'ok'} /> : null}
      {j.progress.overdue ? <T kind="small" style={{ color: colors.bad }}>{`${j.progress.overdue} late`}</T> : null}
      <Segmented value={state} onChange={setState} options={[{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }]} />
      {j.lists?.length ? <View style={{ flexDirection: 'row' }}><FilterSelect label="List" allLabel="Every list" value={list} onChange={setList} options={j.lists.map((l) => ({ value: l.id, label: l.name }))} /></View> : null}
      {v.kind === 'loading' ? <Loading /> : v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void work.refetch()} /> : tasks.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {tasks.map((t, i) => (
            <Pressable key={t.id} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: t.id } })} accessibilityRole="button">
              <Li last={i === tasks.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">{t.title}</T>
                  <T kind="caption">{[j.statuses?.length ? stageOf(j.statuses, t)?.name ?? t.statusLabel : t.statusLabel, nameOf(t.projectList), t.assignees.map((a) => a.name).join(', '), dueLabel(t)].filter(Boolean).join(' · ')}</T>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Li>
            </Pressable>
          ))}
          {work.hasNextPage ? <Button label="Show more" variant="ghost" onPress={() => void work.fetchNextPage()} loading={work.isFetchingNextPage} /> : null}
        </Card>
      ) : (
        <T kind="small">{state === 'open' ? 'No open tasks on this job.' : 'Nothing done yet.'}</T>
      )}
      {!j.archivedAt ? <Button label="Add a task to this job" icon="add" onPress={() => router.push({ pathname: '/tasks/new', params: { project: j.id } })} /> : null}
    </View>
  );
}

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useMe();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: jobKey(id), queryFn: () => tasksApi.job(id), enabled: !!id });
  const [editing, setEditing] = useState(false);
  const reload = async () => (await q.refetch()).data;
  const archive = useMutation({
    mutationFn: ({ p, archived }: { p: Job; archived: boolean }) => taskToolsApi.updateProject(p, { archived }),
    meta: { haptic: true },
    onSuccess: async (next, { archived }) => {
      showToast({ text: archived ? 'Project deleted. Its tasks are untouched.' : 'Project restored' });
      qc.setQueryData(jobKey(next.id), next);
      setEditing(false);
      await Promise.all([qc.invalidateQueries({ queryKey: JOBS_KEY }), qc.invalidateQueries({ queryKey: PROJECT_PICK_KEY })]);
    },
    onError: (e) => { showToast({ text: errorMessage(e), tone: 'bad' }); void q.refetch(); },
  });

  // Loaded data stays on screen when a later refresh fails, with whatever is being typed.
  const shown = loaded(q);
  if (shown.kind === 'loading') return <Screen><Loading /></Screen>;
  if (shown.kind === 'failed') return <Screen><ErrorState message={errorMessage(shown.error)} onRetry={() => void q.refetch()} /></Screen>;
  const j = shown.data;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void qc.invalidateQueries({ queryKey: jobKey(id) })}>
      <Stack.Screen options={{
        title: j.code,
        headerRight: j.can?.edit ? () => (
          <Pressable onPress={() => setEditing(!editing)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Edit this project" style={{ paddingHorizontal: 12 }}><Ionicons name={editing ? 'close' : 'create-outline'} size={22} color={colors.ink} /></Pressable>
        ) : undefined,
      }} />
      {j.archivedAt ? (
        <Card style={{ gap: spacing.sm }}>
          <T>This project is deleted. Its tasks are untouched.</T>
          {j.can?.restore ? <Button label="Restore it" variant="primary" loading={archive.isPending} onPress={() => archive.mutate({ p: j, archived: false })} /> : null}
        </Card>
      ) : null}
      {editing ? (
        <>
          <ProjectForm project={j} canPickOwner={me.role === 'admin'} reload={reload} onCancel={() => setEditing(false)} onDone={() => setEditing(false)} />
          {j.can?.archive ? (
            <ConfirmButton label="Delete this project" variant="danger" loading={archive.isPending} confirmLabel="Yes, delete it" question={`Delete "${j.name}"? Its tasks are untouched, and it can be restored.`} onConfirm={() => archive.mutate({ p: j, archived: true })} />
          ) : null}
        </>
      ) : null}
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: colourOf(j.colour) }} />
          <T kind="h1" style={{ flex: 1 }}>{j.name}</T>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={j.statusLabel} tone={j.status === 'late' ? 'bad' : j.status === 'at_risk' ? 'warn' : j.status === 'done' ? 'ok' : 'grey'} />
          {j.startOn ? <Chip label={`Start ${formatDay(j.startOn)}`} icon="play-outline" /> : null}
          {j.dueOn ? <Chip label={`Finish by ${formatDay(j.dueOn)}`} icon="flag-outline" /> : null}
          {j.teams?.map((t) => <Chip key={t.value} label={t.label} />)}
        </View>
        {j.description ? <T>{j.description}</T> : null}
        <T kind="small">{`Owner: ${j.owner.name || 'not set'}`}</T>
        {j.people.length > 1 ? <T kind="small">{`People: ${j.people.map((p) => p.name).join(', ')}`}</T> : null}
      </View>

      <JobDetailsCard p={j} reload={reload} />
      <Work j={j} />
      <LinkedMoney kind="project" id={j.id} code={j.code} people={[j.owner.id]} />
      <JobUpdates jobId={j.id} live={!j.archivedAt} />
    </Screen>
  );
}
