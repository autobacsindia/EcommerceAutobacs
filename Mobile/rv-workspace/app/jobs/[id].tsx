/**
 * One job (a panel project): the job card facts (customer, vehicle, work to do,
 * condition, delivery), its open tasks as the work list, before/after photos
 * (posted as the project's updates), and the printable Job card PDF. Money is
 * not shown here — it stays on the panel.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, tasksApi } from '../../src/api';
import { formatDay } from '../../src/lib/dates';
import { openPdf } from '../../src/lib/openPdf';
import { dueLabel, jobFacts } from '../../src/lib/tasks';
import { loaded } from '../../src/lib/queryState';
import { JobUpdates } from '../../src/tasks/JobUpdates';
import { jobKey, jobTasksKey } from '../../src/tasks/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Li, Loading, Screen, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: jobKey(id), queryFn: () => tasksApi.job(id), enabled: !!id });
  const work = useInfiniteQuery({
    queryKey: jobTasksKey(id),
    queryFn: ({ pageParam }) => tasksApi.jobTasks(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!id,
  });
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const shown = loaded(q);
  if (shown.kind === 'loading') return <Screen><Loading /></Screen>;
  if (shown.kind === 'failed') return <Screen><ErrorState message={errorMessage(shown.error)} onRetry={() => void q.refetch()} /></Screen>;
  const j = shown.data;
  const facts = jobFacts(j.details);
  const card = (j.slips || []).find((s) => s.key === 'job_card');
  const tasks = work.data?.pages.flatMap((p) => p.tasks) ?? [];

  async function openCard() {
    if (!card) return;
    setPdfBusy(true);
    setPdfError(null);
    try {
      await openPdf(await tasksApi.jobCardPdf(j.id, card.key), `Job card ${j.code}`);
    } catch (e) {
      setPdfError(errorMessage(e));
    } finally {
      setPdfBusy(false);
    }
  }

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); void work.refetch(); }}>
      <Stack.Screen options={{ title: j.code }} />
      <View style={{ gap: 6 }}>
        <T kind="h1">{j.name}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={j.statusLabel} tone={j.status === 'late' ? 'bad' : j.status === 'at_risk' ? 'warn' : j.status === 'done' ? 'ok' : 'grey'} />
          {j.startOn ? <Chip label={`Start ${formatDay(j.startOn)}`} icon="play-outline" /> : null}
          {j.dueOn ? <Chip label={`Finish by ${formatDay(j.dueOn)}`} icon="flag-outline" /> : null}
        </View>
        <T kind="small">Owner: {j.owner.name || '—'}</T>
      </View>

      <View style={{ gap: spacing.sm }}>
        <T kind="h2">Job card</T>
        {facts.length ? (
          <Card style={{ paddingVertical: 4 }}>
            {facts.map((f, i) => (
              <Li key={f.label} last={i === facts.length - 1}>
                <T kind="small">{f.label}</T>
                <T kind="bodyBold" style={{ flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }}>{f.value}</T>
              </Li>
            ))}
          </Card>
        ) : (
          <Card><T kind="small">No customer or vehicle details yet. They are filled in on the staff panel.</T></Card>
        )}
        {card ? (
          <>
            <Button label="Open job card (PDF)" onPress={() => void openCard()} loading={pdfBusy} />
            {pdfError ? <T kind="small" style={{ color: colors.bad }}>{pdfError}</T> : null}
          </>
        ) : null}
      </View>

      <View style={{ gap: spacing.sm }}>
        <T kind="h2">{`Work to do${j.progress.total ? ` (${j.progress.done}/${j.progress.total} done)` : ''}`}</T>
        {!work.data && !work.error ? <Loading /> : work.error && !work.data ? <ErrorState message={errorMessage(work.error)} onRetry={() => void work.refetch()} /> : tasks.length ? (
          <Card style={{ paddingVertical: 4 }}>
            {tasks.map((t, i) => (
              <Pressable key={t.id} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: t.id } })} accessibilityRole="button">
                <Li last={i === tasks.length - 1}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T kind="bodyBold">{t.title}</T>
                    <T kind="caption">{[t.statusLabel, t.assignees.map((a) => a.name).join(', '), dueLabel(t)].filter(Boolean).join(' · ')}</T>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Li>
              </Pressable>
            ))}
            {work.hasNextPage ? <Button label="Show more" variant="ghost" onPress={() => void work.fetchNextPage()} loading={work.isFetchingNextPage} /> : null}
          </Card>
        ) : (
          <T kind="small">No open tasks on this job.</T>
        )}
      </View>

      <JobUpdates jobId={j.id} live={!j.archivedAt} />
    </Screen>
  );
}
