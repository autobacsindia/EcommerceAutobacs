/**
 * One lesson (RV web: /team/lessons/:id): read it, open its files, say you
 * have finished it. The lesson's owner / head also gets (the server's `can`):
 * Mark as checked, who has finished, and Remove (after a yes).
 *   GET /staff/lessons/:id                 notes + files
 *   GET /staff/lessons/:id/files/:name     a short-lived private link, asked for on each tap and never kept
 *   PUT /staff/lessons/:id/done { done }   POST …/checked   DELETE …/:id   GET …/progress
 *   PATCH /staff/lessons/:id { rev, title, topic, body?, audience?, ownerId? }   Edit (the server's `can.edit`)
 *   POST …/upload-target → PUT to storage → POST …/files { key, name }           Add a photo, PDF or video
 *   DELETE …/files/:name                                                         Remove a file (after a yes)
 * Formatted notes are shown as plain text (the phone never renders HTML), and
 * are edited here only when the phone can save them back exactly as they were
 * (src/learn/LessonForm); otherwise the notes are left alone and edited on RV
 * web. An edit carries the lesson's `rev`: if someone else changed it, the
 * server's 409 is shown and the lesson is read again. Every write shows the
 * lesson as the server sent it back.
 */
import { useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, learnApi, type Frame, type Lesson, type LessonFile } from '../../src/api';
import { addLessonFile } from '../../src/files/lessonUpload';
import { chooseFiles, choosePhotos, chooseVideo, PICK_FAILED } from '../../src/files/pick';
import { LessonForm } from '../../src/learn/LessonForm';
import { dayWithYear } from '../../src/lib/people';
import { LESSON_KIND_LABEL, formatSize, lessonChanges, lessonDraftOf, lessonFileVerb, type LessonDraft } from '../../src/lib/learn';
import { richTextToPlain } from '../../src/lib/richText';
import { LESSONS_KEY, TRAINING_KEY, lessonKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { FeatureScreen } from '../../src/featureFlags';

function FileRow({ lessonId, f, onRemove, removing }: { lessonId: string; f: LessonFile; onRemove?: () => void; removing?: boolean }) {
  const open = useMutation({
    mutationFn: async () => { await Linking.openURL(await learnApi.lessonFileLink(lessonId, f.fileName)); },
  });
  return (
    <View style={{ gap: spacing.xs }}>
      <T kind="bodyBold">{f.name}</T>
      <T kind="caption">{LESSON_KIND_LABEL[f.kind] ?? f.kind} · {formatSize(f.size)}</T>
      <Button label={lessonFileVerb(f.kind)} icon={f.kind === 'video' ? 'play-outline' : 'open-outline'} onPress={() => open.mutate()} loading={open.isPending} />
      {open.error ? <T style={{ color: colors.bad }}>That file could not be opened. Please try again.</T> : null}
      {onRemove ? (
        <ConfirmButton label="Remove file" variant="danger" confirmLabel="Yes, remove" loading={removing}
          question={`Remove "${f.name}"? This can't be undone.`} onConfirm={onRemove} />
      ) : null}
    </View>
  );
}

/** Files: open them; the owner / head also adds a photo, a PDF or a video, and removes one. */
function Files({ l, apply }: { l: Lesson; apply: (next: Lesson) => void }) {
  const files = l.files ?? [];
  const [uploading, setUploading] = useState<{ name: string; pct: number } | null>(null);
  const [problem, setProblem] = useState('');
  const abort = useRef<AbortController | null>(null);
  const remove = useMutation({ mutationFn: (fileName: string) => learnApi.removeLessonFile(l.id, fileName), onSuccess: apply });

  const add = async (pick: () => Promise<Frame[]>) => {
    if (uploading) return;
    setProblem('');
    let chosen: Frame[] = [];
    try { chosen = await pick(); } catch { setProblem(PICK_FAILED); return; }
    const problems: string[] = [];
    for (const file of chosen) {
      const name = file.name || 'File';
      setUploading({ name, pct: 0 });
      abort.current = new AbortController();
      try {
        // One at a time; each answer is the lesson as the server now has it.
        apply(await addLessonFile(learnApi, l.id, file, (pct) => setUploading({ name, pct }), abort.current.signal));
      } catch (e) {
        problems.push(errorMessage(e));
      }
    }
    setUploading(null);
    setProblem(problems.join(' '));
  };

  if (!files.length && !l.can.edit) return null;
  return (
    <Section title="Files">
      {files.map((f) => (
        <FileRow key={f.fileName} lessonId={l.id} f={f} removing={remove.isPending && remove.variables === f.fileName}
          onRemove={l.can.edit && !uploading ? () => remove.mutate(f.fileName) : undefined} />
      ))}
      {!files.length && !uploading ? <T kind="small">No files yet. Add a video, PDF or photo.</T> : null}
      {uploading ? (
        <>
          <T kind="small">Uploading {uploading.name}: {uploading.pct}%. Keep this screen open.</T>
          <Button label="Stop the upload" variant="ghost" onPress={() => abort.current?.abort()} />
        </>
      ) : l.can.edit ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button label="Add photo" icon="images-outline" onPress={() => void add(() => choosePhotos(5))} />
          <Button label="Add PDF" icon="document-attach-outline" onPress={() => void add(() => chooseFiles(5, { pdf: true }))} />
          <Button label="Add video" icon="videocam-outline" onPress={() => void add(async () => { const v = await chooseVideo(); return v ? [v] : []; })} />
        </View>
      ) : null}
      {l.can.edit ? <T kind="caption">PowerPoint, Word and Excel files are added on RV web.</T> : null}
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {remove.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(remove.error)}</T> : null}
    </Section>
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
  const [editing, setEditing] = useState(false);
  const update = useMutation({
    meta: { haptic: true },
    mutationFn: (d: LessonDraft) => learnApi.updateLesson(l.id, lessonChanges(l, d)),
    onSuccess: (next) => { apply(next); setEditing(false); },
    // Someone else changed it (409), or it was refused: show the server's words and read the lesson again.
    onError: reread,
  });
  const error = done.error ?? checked.error ?? remove.error;
  const notes = richTextToPlain(l.body);
  if (editing) {
    const { notesEditable, ...initial } = lessonDraftOf(l);
    return (
      <>
        <T kind="h2">Edit lesson</T>
        <LessonForm initial={initial} notesEditable={notesEditable} lockedNotes={notes} canManage={l.can.manage} editing submitLabel="Save"
          busy={update.isPending} error={update.error} onSubmit={(d) => update.mutate(d)} onCancel={() => { update.reset(); setEditing(false); }} />
        {update.error ? <T kind="caption">If someone else changed this lesson, press Cancel and open Edit again to start from the latest.</T> : null}
      </>
    );
  }
  return (
    <>
      <Card style={{ gap: spacing.xs }}>
        <T kind="h2">{l.title}</T>
        <T kind="small">{l.audienceLabel}{l.topic ? ` · ${l.topic}` : ''} · Kept up to date by {l.owner.name} · Last checked {dayWithYear(l.lastCheckedAt)}</T>
        {l.stale ? <T style={{ color: colors.warn }}>This lesson hasn’t been checked for over 90 days, so parts of it may be out of date.</T> : null}
      </Card>
      <Card><T>{notes || 'No written notes.'}</T></Card>
      <Files l={l} apply={apply} />
      <Card style={{ gap: spacing.sm }}>
        {l.doneAt ? (
          <>
            <T>You finished this on {dayWithYear(l.doneAt)}.</T>
            <Button label="Mark as not finished" onPress={() => done.mutate(false)} loading={done.isPending} />
          </>
        ) : <Button label="I’ve finished this lesson" variant="primary" icon="checkmark-circle-outline" onPress={() => done.mutate(true)} loading={done.isPending} />}
        {l.can.edit ? <Button label="Edit" icon="create-outline" onPress={() => setEditing(true)} disabled={remove.isPending} /> : null}
        {l.can.edit ? <Button label="Mark as checked" onPress={() => checked.mutate()} loading={checked.isPending} disabled={remove.isPending} /> : null}
        {l.can.manage ? (
          <ConfirmButton label="Remove from the library" variant="outline" confirmLabel="Yes, remove" loading={remove.isPending}
            question={`Remove "${l.title}" from the library?`} onConfirm={() => remove.mutate()} />
        ) : null}
        {error ? <T style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
      </Card>
      {l.can.edit ? <Progress id={l.id} /> : null}
    </>
  );
}

function LessonScreenContent() {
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

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function LessonScreen() {
  return <FeatureScreen feature="training" name="Training"><LessonScreenContent /></FeatureScreen>;
}
