/**
 * One problem: what happened, every fix tried (with how it went), and — once
 * solved — how. The author (or the admin) adds a try, marks it solved with the
 * lesson, or reopens it; the server decides who may (`canEdit`) and its answer
 * replaces the screen. Photos can be viewed and added here; other files open on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, PROBLEM_OUTCOMES, workApi, type Frame, type Problem, type ProblemOutcome } from '../../src/api';
import { AuthImage } from '../../src/tasks/AuthImage';
import { PhotoTaker } from '../../src/tasks/PhotoTaker';
import { ChoosePhotoButton } from '../../src/ui/Attachments';
import { isImage } from '../../src/lib/tasks';
import { formatWhen } from '../../src/lib/dates';
import { PROBLEMS_KEY, problemKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { PROBLEM_TONE } from '../../src/work/tones';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

type Mode = null | 'try' | 'solve';

export default function ProblemScreen() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const qc = useQueryClient();
  const query = useQuery({ queryKey: problemKey(id), queryFn: () => workApi.problem(id) });
  const pull = usePullRefresh(() => query.refetch());
  const [mode, setMode] = useState<Mode>(null);
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<ProblemOutcome>('partly');
  const [camera, setCamera] = useState(false);
  const [pickProblem, setPickProblem] = useState('');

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
    mutationFn: (photo: Frame) => workApi.addProblemPhoto(id, photo),
    onSuccess: (p) => {
      qc.setQueryData(problemKey(id), p);
      void qc.invalidateQueries({ queryKey: PROBLEMS_KEY });
    },
  });

  if (query.isPending) return <DetailSkeleton />;
  if (query.error && !query.data) {
    return <Screen><ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /></Screen>;
  }
  const p = query.data;
  const solved = p.status === 'resolved';
  const long = text.trim().length >= 3;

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
          {p.files.some(isImage) ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {p.files.filter(isImage).map((f) => <AuthImage key={f.url} url={f.url} style={{ width: 96, height: 96, borderRadius: 8 }} />)}
            </View>
          ) : null}
          {p.files.some((f) => !isImage(f)) ? (
            <T kind="small">{p.files.filter((f) => !isImage(f)).length} other file(s) — open on RV web.</T>
          ) : null}
          {!p.files.length ? <T kind="small">No photos yet.</T> : null}
          {upload.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(upload.error)}</T> : null}
          {p.canEdit ? (
            <Button
              label={upload.isPending ? 'Uploading…' : 'Add a photo'}
              variant="outline"
              icon="camera-outline"
              onPress={() => setCamera(true)}
              loading={upload.isPending}
              disabled={upload.isPending}
            />
          ) : null}
          {p.canEdit ? <ChoosePhotoButton label="Choose a photo" onPhoto={(f) => upload.mutate(f)} onProblem={setPickProblem} disabled={upload.isPending} /> : null}
          {pickProblem ? <T kind="small" style={{ color: colors.bad }}>{pickProblem}</T> : null}
        </Section>
      ) : null}
      <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={(f) => { setCamera(false); upload.mutate(f); }} />

      {write.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(write.error)}</T> : null}

      {p.canEdit && mode ? (
        <Card style={{ gap: spacing.sm }}>
          <Field
            label={mode === 'try' ? 'What did you try?' : 'How was it solved? (the lesson for next time)'}
            value={text}
            onChangeText={setText}
            multiline
            maxLength={4000}
            autoFocus
          />
          {mode === 'try' ? <Segmented value={outcome} onChange={setOutcome} options={PROBLEM_OUTCOMES} /> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={() => { setMode(null); setText(''); }} style={{ flex: 1 }} disabled={write.isPending} />
            <Button
              label={mode === 'try' ? 'Save' : 'Mark solved'}
              variant="primary"
              style={{ flex: 1 }}
              disabled={!long}
              loading={write.isPending}
              onPress={() => write.mutate(mode === 'try'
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
