/**
 * One problem: what happened, every fix tried (with how it went), and — once
 * solved — how. The author (or the admin) adds a try, marks it solved with the
 * lesson, or reopens it; the server decides who may (`canEdit`) and its answer
 * replaces the screen. The same people edit its title and text, and add or remove photos and files.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, PROBLEM_OUTCOMES, workApi, type Frame, type Problem, type ProblemOutcome } from '../../src/api';
import { FileList, PickedList, PickTaskFiles } from '../../src/tasks/TaskFiles';
import { PROBLEM_FILES_MAX, PROBLEM_FILES_PER_UPLOAD, PROBLEM_TEXT_MAX, PROBLEM_TITLE_MAX } from '../../src/lib/taskFiles';
import { formatWhen } from '../../src/lib/dates';
import { PROBLEMS_KEY, problemKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { PROBLEM_TONE } from '../../src/work/tones';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

type Mode = null | 'try' | 'solve' | 'edit';

export default function ProblemScreen() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const qc = useQueryClient();
  const query = useQuery({ queryKey: problemKey(id), queryFn: () => workApi.problem(id) });
  const pull = usePullRefresh(() => query.refetch());
  const [mode, setMode] = useState<Mode>(null);
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<ProblemOutcome>('partly');
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<Frame[]>([]);

  const write = useMutation({
    meta: { haptic: true },
    mutationFn: (fn: () => Promise<Problem>) => fn(),
    onSuccess: (p) => {
      qc.setQueryData(problemKey(id), p);
      void qc.invalidateQueries({ queryKey: PROBLEMS_KEY });
      setMode(null);
      setText('');
    },
    // A refusal (someone else changed it) → show the server's words and re-read.
    onError: () => void qc.invalidateQueries({ queryKey: problemKey(id) }),
  });

  // One upload at a time; the button is disabled while it runs.
  const upload = useMutation({
    meta: { haptic: true },
    mutationFn: (files: Frame[]) => workApi.addProblemFiles(id, files),
    onSuccess: (p) => {
      setPicked([]);
      qc.setQueryData(problemKey(id), p);
      void qc.invalidateQueries({ queryKey: PROBLEMS_KEY });
    },
    // The answer may have been lost after the files were saved: read it again before another try.
    onError: () => void qc.invalidateQueries({ queryKey: problemKey(id) }),
  });

  if (query.isPending) return <DetailSkeleton />;
  if (query.error && !query.data) {
    return <Screen><ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /></Screen>;
  }
  const p = query.data;
  const solved = p.status === 'resolved';
  const long = mode === 'edit' ? title.trim().length >= 3 : text.trim().length >= 3;
  const room = Math.max(0, Math.min(PROBLEM_FILES_PER_UPLOAD, PROBLEM_FILES_MAX - p.files.length));

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Problem' }} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{p.title}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={p.statusLabel} tone={PROBLEM_TONE[p.status] ?? 'grey'} />
          <Chip label={p.teamLabel} tone="grey" />
        </View>
        <T kind="caption">Reported by {p.mine ? 'you' : p.by} · {formatWhen(p.createdAt)}{p.resolvedAt ? ` · Solved ${formatWhen(p.resolvedAt)}` : ''}</T>
        {p.description ? <T>{p.description}</T> : null}
        {p.canEdit && !mode ? <Button label="Edit title and description" variant="ghost" icon="create-outline" onPress={() => { write.reset(); setTitle(p.title); setText(p.description); setMode('edit'); }} /> : null}
      </Card>

      {solved && p.resolution ? (
        <Section title="How it was solved">
          <T>{p.resolution}</T>
        </Section>
      ) : null}

      <Section title={`What was tried (${p.attempts.length})`}>
        {p.attempts.length ? p.attempts.map((a, i) => (
          <View key={a.id} style={{ gap: 4, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
              <T kind="caption">{a.by} · {formatWhen(a.at)}</T>
              <Chip label={a.outcomeLabel} tone={a.outcome === 'worked' ? 'ok' : a.outcome === 'partly' ? 'warn' : 'bad'} />
            </View>
            <T>{a.text}</T>
          </View>
        )) : <T kind="small">Nothing tried yet.</T>}
      </Section>

      {p.files.length || p.canEdit ? (
        <Section title={`Photos and files (${p.files.length})`}>
          <FileList files={p.files} busy={write.isPending || upload.isPending} onRemove={(f) => (f.canRemove ? () => write.mutate(() => workApi.removeProblemFile(id, f.url)) : undefined)} />
          {!p.files.length ? <T kind="small">No photos or files yet.</T> : null}
          {upload.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(upload.error)}</T> : null}
          {p.canEdit && room > 0 ? (
            <>
              <PickedList files={picked} onChange={setPicked} disabled={upload.isPending} />
              <PickTaskFiles files={picked} onChange={(f) => { upload.reset(); setPicked(f); }} max={room} disabled={upload.isPending} />
              {picked.length ? <Button label={`Upload ${picked.length} file${picked.length === 1 ? '' : 's'}`} variant="primary" icon="cloud-upload-outline" loading={upload.isPending} onPress={() => upload.mutate(picked)} /> : null}
            </>
          ) : null}
        </Section>
      ) : null}

      {write.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(write.error)}</T> : null}

      {p.canEdit && mode ? (
        <Card style={{ gap: spacing.sm }}>
          {mode === 'edit' ? <Field label="Title" value={title} onChangeText={setTitle} maxLength={PROBLEM_TITLE_MAX} /> : null}
          <Field
            label={mode === 'edit' ? 'What happened (optional)' : mode === 'try' ? 'What did you try?' : 'How was it solved? (the lesson for next time)'}
            value={text}
            onChangeText={setText}
            multiline
            maxLength={PROBLEM_TEXT_MAX}
            autoFocus={mode !== 'edit'}
          />
          {mode === 'try' ? <Segmented value={outcome} onChange={setOutcome} options={PROBLEM_OUTCOMES} /> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={() => { setMode(null); setText(''); }} style={{ flex: 1 }} disabled={write.isPending} />
            <Button
              label={mode === 'solve' ? 'Mark solved' : 'Save'}
              variant="primary"
              style={{ flex: 1 }}
              disabled={!long}
              loading={write.isPending}
              onPress={() => write.mutate(mode === 'edit' ? () => workApi.updateProblem(id, { title, description: text }) : mode === 'try'
                ? () => workApi.addAttempt(id, { text, outcome })
                : () => workApi.resolveProblem(id, text))}
            />
          </View>
        </Card>
      ) : null}

      {p.canEdit && !mode ? (
        solved ? (
          <Button label="Reopen — it came back" icon="refresh-outline" loading={write.isPending} onPress={() => write.mutate(() => workApi.reopenProblem(id))} />
        ) : (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Add what I tried" icon="construct-outline" onPress={() => setMode('try')} style={{ flex: 1 }} />
            <Button label="Solved" icon="checkmark-circle-outline" variant="primary" onPress={() => setMode('solve')} style={{ flex: 1 }} />
          </View>
        )
      ) : null}
    </Screen>
  );
}
