/**
 * One lesson (RV web: /team/lessons/:id): read it, open its files, say you
 * have finished it. The lesson's owner / head also gets (the server's `can`):
 * Mark as checked, who has finished, and Remove (after a yes).
 *   GET /staff/lessons/:id                 notes + files
 *   GET /staff/lessons/:id/files/:name     a short-lived private link, asked for on each tap and never kept
 *   PUT /staff/lessons/:id/done { done }   POST …/checked   DELETE …/:id   GET …/progress
 * Formatted notes are shown as plain text (the phone never renders HTML).
 * Editing the lesson and adding files stay on RV web. Every write shows the
 * lesson as the server sent it back.
 */
import { Linking, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, learnApi, type Lesson, type LessonFile } from '../../src/api';
import { dayWithYear } from '../../src/lib/people';
import { LESSON_KIND_LABEL, formatSize, lessonFileVerb } from '../../src/lib/learn';
import { richTextToPlain } from '../../src/lib/richText';
import { LESSONS_KEY, TRAINING_KEY, lessonKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function FileRow({ lessonId, f }: { lessonId: string; f: LessonFile }) {
  const open = useMutation({
    mutationFn: async () => { await Linking.openURL(await learnApi.lessonFileLink(lessonId, f.fileName)); },
  });
  return (
    <View style={{ gap: spacing.xs }}>
      <T kind="bodyBold">{f.name}</T>
      <T kind="caption">{LESSON_KIND_LABEL[f.kind] ?? f.kind} · {formatSize(f.size)}</T>
      <Button label={lessonFileVerb(f.kind)} icon={f.kind === 'video' ? 'play-outline' : 'open-outline'} onPress={() => open.mutate()} loading={open.isPending} />
      {open.error ? <T style={{ color: colors.bad }}>That file could not be opened. Please try again.</T> : null}
    </View>
  );
}

function Progress({ id }: { id: string }) {
  const q = useQuery({ queryKey: [...lessonKey(id), 'progress'], queryFn: () => learnApi.lessonProgress(id) });
  const people = q.data ?? [];
  return (
    <Section title={`Who has finished${q.data ? ` (${people.filter((p) => p.doneAt).length} of ${people.length})` : ''}`}>
      {q.isPending ? <T kind="small">Loading…</T> : null}
      {q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : null}
      {people.map((p) => (
        <View key={p.id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="small" style={{ flex: 1 }}>{p.name} · {p.teamLabel}</T>
          <T kind="caption">{p.doneAt ? dayWithYear(p.doneAt) : 'Not yet'}</T>
        </View>
      ))}
    </Section>
  );
}

function Body({ l }: { l: Lesson }) {
  const qc = useQueryClient();
  const apply = (next: Lesson) => {
    qc.setQueryData(lessonKey(next.id), next);
    void qc.invalidateQueries({ queryKey: LESSONS_KEY });
    void qc.invalidateQueries({ queryKey: TRAINING_KEY }); // a finished lesson moves the training plan on
  };
  const reread = () => void qc.invalidateQueries({ queryKey: lessonKey(l.id) });
  const done = useMutation({ meta: { haptic: true }, mutationFn: (v: boolean) => learnApi.setLessonDone(l.id, v), onSuccess: apply, onError: reread });
  const checked = useMutation({ mutationFn: () => learnApi.markLessonChecked(l.id), onSuccess: apply, onError: reread });
  const remove = useMutation({
    mutationFn: () => learnApi.removeLesson(l.id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: LESSONS_KEY }); router.back(); },
    onError: reread,
  });
  const error = done.error ?? checked.error ?? remove.error;
  const notes = richTextToPlain(l.body);
  const files = l.files ?? [];
  return (
    <>
      <Card style={{ gap: spacing.xs }}>
        <T kind="h2">{l.title}</T>
        <T kind="small">{l.audienceLabel}{l.topic ? ` · ${l.topic}` : ''} · Kept up to date by {l.owner.name} · Last checked {dayWithYear(l.lastCheckedAt)}</T>
        {l.stale ? <T style={{ color: colors.warn }}>This lesson hasn’t been checked for over 90 days, so parts of it may be out of date.</T> : null}
      </Card>
      <Card><T>{notes || 'No written notes.'}</T></Card>
      {files.length ? (
        <Section title="Files">{files.map((f) => <FileRow key={f.fileName} lessonId={l.id} f={f} />)}</Section>
      ) : null}
      <Card style={{ gap: spacing.sm }}>
        {l.doneAt ? (
          <>
            <T>You finished this on {dayWithYear(l.doneAt)}.</T>
            <Button label="Mark as not finished" onPress={() => done.mutate(false)} loading={done.isPending} />
          </>
        ) : <Button label="I’ve finished this lesson" variant="primary" icon="checkmark-circle-outline" onPress={() => done.mutate(true)} loading={done.isPending} />}
        {l.can.edit ? <Button label="Mark as checked" onPress={() => checked.mutate()} loading={checked.isPending} disabled={remove.isPending} /> : null}
        {l.can.manage ? (
          <ConfirmButton label="Remove from the library" variant="outline" confirmLabel="Yes, remove" loading={remove.isPending}
            question={`Remove "${l.title}" from the library?`} onConfirm={() => remove.mutate()} />
        ) : null}
        {error ? <T style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
        {l.can.edit ? <T kind="caption">To edit the notes or add files, use RV web.</T> : null}
      </Card>
      {l.can.edit ? <Progress id={l.id} /> : null}
    </>
  );
}

export default function LessonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: lessonKey(id), queryFn: () => learnApi.lesson(id) });
  const qc = useQueryClient();
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: lessonKey(id) }));
  return (
    <Screen {...pull}>
      {q.isPending ? <DetailSkeleton /> : q.error || !q.data ? (
        <ErrorState message={q.error ? errorMessage(q.error) : 'This lesson isn’t available. It may have been removed, or be for another team.'} onRetry={() => void q.refetch()} />
      ) : <Body l={q.data} />}
    </Screen>
  );
}
