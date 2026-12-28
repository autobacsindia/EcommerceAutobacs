/**
 * One job (a panel project): the job card facts (customer, vehicle, work to do,
 * condition, delivery), its open tasks as the work list, before/after photos
 * (posted as the project's updates), and the printable Job card PDF. Money is
 * not shown here — it stays on the panel.
 */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, tasksApi, type Frame } from '../../src/api';
import { newClientId } from '../../src/lib/device';
import { formatDay, formatTime } from '../../src/lib/dates';
import { openPdf } from '../../src/lib/openPdf';
import { dueLabel, isImage, jobFacts, photoNote } from '../../src/lib/tasks';
import { AuthImage } from '../../src/tasks/AuthImage';
import { PhotoTaker } from '../../src/tasks/PhotoTaker';
import { ChoosePhotoButton } from '../../src/ui/Attachments';
import { jobKey, jobTasksKey, jobUpdatesKey } from '../../src/tasks/keys';
import { colors, font, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Li, Loading, Screen, Segmented, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

type Stage = 'before' | 'after' | 'progress';

function when(iso: string | null): string {
  if (!iso) return '';
  const day = new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return `${formatDay(day)}, ${formatTime(iso)}`;
}

function Photos({ jobId, live }: { jobId: string; live: boolean }) {
  const qc = useQueryClient();
  const [stage, setStage] = useState<Stage>('before');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<Frame | null>(null);
  const [camera, setCamera] = useState(false);
  const [pickProblem, setPickProblem] = useState('');
  const [error, setError] = useState<string | null>(null);
  const clientId = useRef(newClientId());

  const q = useInfiniteQuery({
    queryKey: jobUpdatesKey(jobId),
    queryFn: ({ pageParam }) => tasksApi.jobUpdates(jobId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const send = useMutation({
    mutationFn: () => tasksApi.addJobUpdate(jobId, { text: photoNote(stage, note), clientId: clientId.current, photo }),
    meta: { haptic: true },
    onSuccess: async () => {
      setPhoto(null);
      setNote('');
      setError(null);
      clientId.current = newClientId();
      await qc.invalidateQueries({ queryKey: jobUpdatesKey(jobId) });
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const rows = (q.data?.pages.flatMap((p) => p.updates) ?? []).filter((u) => !u.deleted);

  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="h2">Photos and updates</T>
      {live ? (
        <Card style={{ gap: spacing.sm }}>
          <Segmented
            value={stage}
            onChange={setStage}
            options={[
              { value: 'before', label: 'Before' },
              { value: 'progress', label: 'During' },
              { value: 'after', label: 'After' },
            ]}
          />
          {photo ? <AuthImage url={photo.uri} style={{ width: 120, height: 120 }} /> : null}
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Note (optional)"
            placeholderTextColor={colors.muted}
            maxLength={500}
            style={{ fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 6 }}
            accessibilityLabel="Photo note"
          />
          {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
          {pickProblem ? <T kind="small" style={{ color: colors.bad }}>{pickProblem}</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Button label={photo ? 'Retake' : 'Take photo'} onPress={() => setCamera(true)} />
            </View>
            <View style={{ flex: 1 }}>
              <ChoosePhotoButton label="Gallery" onPhoto={setPhoto} onProblem={setPickProblem} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Save" variant="primary" disabled={!photo} loading={send.isPending} onPress={() => send.mutate()} />
            </View>
          </View>
          <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={setPhoto} />
        </Card>
      ) : null}
      {q.isPending ? <Loading /> : q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((u, i) => (
            <Li key={u.id} last={i === rows.length - 1 && !q.hasNextPage}>
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <T kind="label">{u.by || 'Someone'}</T>
                  <T kind="caption">{when(u.at)}</T>
                </View>
                {u.text ? <T>{u.text}</T> : null}
                {u.files.filter(isImage).length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                    {u.files.filter(isImage).map((f) => <AuthImage key={f.url} url={f.url} />)}
                  </View>
                ) : null}
              </View>
            </Li>
          ))}
          {q.hasNextPage ? <Button label="Older updates" variant="ghost" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
        </Card>
      ) : (
        <T kind="small">No photos yet.</T>
      )}
    </View>
  );
}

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

  if (q.isPending) return <Screen><Loading /></Screen>;
  if (q.error) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const j = q.data;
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
        {work.isPending ? <Loading /> : work.error ? <ErrorState message={errorMessage(work.error)} onRetry={() => void work.refetch()} /> : tasks.length ? (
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

      <Photos jobId={j.id} live={!j.archivedAt} />
    </Screen>
  );
}
