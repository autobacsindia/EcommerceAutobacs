/**
 * New or edit a training — RV web /team/training/paths/[id] (components/training/PathEditor.tsx):
 *   GET    /staff/training/meta                   the teams this head may set up, the pass mark
 *   GET    /staff/training/paths/:id              the training (lessons in order + test questions)
 *   GET    /staff/training/lesson-options?team    the lessons that team can open
 *   POST   /staff/training/paths { title, team, items, questions }
 *   PATCH  /staff/training/paths/:id { rev, title, items, questions }   409 if someone else saved first
 *   DELETE /staff/training/paths/:id              removed from the list; people on it keep their training
 * The same rules as the web form (lib/trainingPaths.ts); the server checks them again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, learnApi, type Path, type PathItem, type PathQuestion, type TrainingStage } from '../../../src/api';
import { TRAINING_STAGES } from '../../../src/lib/learn';
import {
  addLesson, addOption, blankChoice, blankWritten, OPTION_MAX, OPTIONS_MAX, OPTIONS_MIN, pathProblem, QUESTION_MAX, removeLesson,
  removeOption, setOption, TITLE_MAX,
} from '../../../src/lib/trainingPaths';
import { Choice } from '../../../src/returns/ReturnForms';
import { TRAINING_KEY } from '../../../src/work/keys';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../../src/ui';
import { ConfirmButton } from '../../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { FeatureScreen } from '../../../src/featureFlags';
import { Pressable } from '../../../src/ui/selectable';

function Trash({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name="trash-outline" size={18} color={colors.bad} />
    </Pressable>
  );
}

function QuestionCard({ q, n, lessons, onChange, onRemove }: {
  q: PathQuestion; n: number; lessons: { id: string; title: string }[]; onChange: (q: PathQuestion) => void; onRemove: () => void;
}) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="label">Question {n} · {q.type === 'choice' ? 'Multiple choice' : 'Written answer'}</T>
        <Trash label={`Remove question ${n}`} onPress={onRemove} />
      </View>
      <Field label="The question" value={q.text} onChangeText={(text) => onChange({ ...q, text })} maxLength={QUESTION_MAX} multiline />
      {q.type === 'choice' ? (
        <>
          {q.options.map((o, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Field label={`Option ${i + 1}${q.correct === i ? ' ✓ right answer' : ''}`} value={o} maxLength={OPTION_MAX} onChangeText={(v) => onChange(setOption(q, i, v))} />
              </View>
              {q.options.length > OPTIONS_MIN ? <Trash label={`Remove option ${i + 1}`} onPress={() => onChange(removeOption(q, i))} /> : null}
            </View>
          ))}
          {q.options.length < OPTIONS_MAX ? <Button label="Add option" variant="ghost" icon="add-outline" onPress={() => onChange(addOption(q))} /> : null}
          <T kind="label">Tick the right answer</T>
          <Choice
            value={q.correct === null ? '' : String(q.correct)}
            options={q.options.map((o, i) => ({ value: String(i), label: o.trim() || `Option ${i + 1}` }))}
            onChange={(v) => onChange({ ...q, correct: Number(v) })}
          />
        </>
      ) : <T kind="caption">Written answers are marked by the head.</T>}
      <T kind="label">If they get this wrong, tell them to re-read (optional)</T>
      <Choice
        value={q.lessonId || 'none'}
        options={[{ value: 'none', label: 'No lesson' }, ...lessons.map((l) => ({ value: l.id, label: l.title }))]}
        onChange={(v) => onChange({ ...q, lessonId: v === 'none' ? '' : v })}
      />
    </Card>
  );
}

function Editor({ path }: { path?: Path }) {
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: [...TRAINING_KEY, 'meta'], queryFn: () => learnApi.trainingMeta(), staleTime: 60_000 });
  const [title, setTitle] = useState(path?.title ?? '');
  const [picked, setTeam] = useState(path?.team ?? '');
  const [items, setItems] = useState<PathItem[]>(path?.items ?? []);
  const [questions, setQuestions] = useState<PathQuestion[]>(path?.questions ?? []);
  const [rev, setRev] = useState(path?.rev ?? 0);
  const [stage, setStage] = useState<TrainingStage>('day1');
  const [problem, setProblem] = useState('');
  const teams = meta.data?.teams ?? [];
  // With one team to choose, it is chosen.
  const team = picked || (!path && teams.length === 1 ? teams[0].key : '');
  const options = useQuery({ queryKey: [...TRAINING_KEY, 'lesson-options', team], queryFn: () => learnApi.lessonOptions(team), enabled: !!team });
  const available = (options.data ?? []).filter((l) => !items.some((i) => i.lessonId === l.id));

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => learnApi.savePath({ title, items, questions, ...(path ? { rev } : { team }) }, path?.id),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: [...TRAINING_KEY, 'paths'] });
      qc.setQueryData([...TRAINING_KEY, 'path', saved.id], saved);
      showToast({ text: 'Saved', icon: 'checkmark-circle-outline', tone: 'ok' });
      if (!path) router.replace({ pathname: '/training/paths/[id]', params: { id: saved.id } });
      else { setRev(saved.rev); setItems(saved.items); setQuestions(saved.questions); }
    },
  });
  const archive = useMutation({
    meta: { haptic: true },
    mutationFn: () => learnApi.archivePath(path?.id as string),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [...TRAINING_KEY, 'paths'] }); router.back(); },
  });
  const submit = () => {
    const p = pathProblem({ title, team, questions }, !path);
    setProblem(p);
    if (!p) save.mutate();
  };
  const linkable = items.map((x) => ({ id: x.lessonId, title: x.title }));

  return (
    <>
      <Field label="Job" value={title} onChangeText={setTitle} maxLength={TITLE_MAX} placeholder="For example: Procurement executive" />
      {!path ? (
        <>
          <T kind="label">Team</T>
          {meta.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(meta.error)}</T> : null}
          <Choice value={team} options={teams.map((t) => ({ value: t.key, label: t.label }))}
            onChange={(v) => { setTeam(v); setItems([]); setQuestions((all) => all.map((q) => ({ ...q, lessonId: '' }))); }} />
        </>
      ) : <T kind="small">{path.teamLabel}</T>}

      <Section title="Lessons, in order">
        {TRAINING_STAGES.map((s) => {
          const here = items.filter((i) => i.stage === s.key);
          if (!here.length) return null;
          return (
            <View key={s.key} style={{ gap: 4 }}>
              <T kind="label">{s.label}</T>
              {here.map((i) => (
                <View key={i.lessonId} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                  <T style={{ flex: 1 }}>{i.title}</T>
                  <Trash label={`Remove ${i.title}`} onPress={() => { const r = removeLesson(items, questions, i.lessonId); setItems(r.items); setQuestions(r.questions); }} />
                </View>
              ))}
            </View>
          );
        })}
        {!team ? <T kind="caption">Choose a team first.</T> : (
          <>
            <T kind="label">Add a lesson to</T>
            <Choice value={stage} options={TRAINING_STAGES.map((s) => ({ value: s.key, label: s.label }))} onChange={setStage} />
            {options.isPending ? <T kind="small">Loading lessons…</T> : null}
            {options.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(options.error)}</T> : null}
            {available.length ? (
              <Choice value="" options={available.map((l) => ({ value: l.id, label: `+ ${l.title}` }))}
                onChange={(lid) => setItems((all) => addLesson(all, available.find((l) => l.id === lid), stage))} />
            ) : options.data ? <T kind="caption">Every lesson this team can open is already in.</T> : null}
          </>
        )}
      </Section>

      <Section title="Test questions">
        <T kind="small">Pass mark {meta.data?.passMark ?? 80}%. Written answers are marked by the head. 10 to 15 questions works well.</T>
        {questions.map((q, i) => (
          <QuestionCard
            key={q.id ?? `new-${i}`}
            q={q}
            n={i + 1}
            lessons={linkable}
            onChange={(next) => setQuestions((all) => all.map((x, n) => (n === i ? next : x)))}
            onRemove={() => setQuestions((all) => all.filter((_, n) => n !== i))}
          />
        ))}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Multiple choice" icon="add-outline" style={{ flex: 1 }} onPress={() => setQuestions((all) => [...all, blankChoice()])} />
          <Button label="Written" icon="add-outline" style={{ flex: 1 }} onPress={() => setQuestions((all) => [...all, blankWritten()])} />
        </View>
      </Section>

      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <Button label="Save" variant="primary" loading={save.isPending} disabled={archive.isPending} onPress={submit} />
      {path ? (
        <>
          <Button label="Assign to someone" icon="person-add-outline" disabled={save.isPending} onPress={() => router.push('/training/assign')} />
          {archive.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(archive.error)}</T> : null}
          <ConfirmButton label="Remove this training" variant="danger" confirmLabel="Yes, remove" loading={archive.isPending} disabled={save.isPending}
            question={`Remove "${path.title}"? People already on it keep their training.`} onConfirm={() => archive.mutate()} />
        </>
      ) : null}
    </>
  );
}

function TrainingPathScreenContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const q = useQuery({ queryKey: [...TRAINING_KEY, 'path', id], queryFn: () => learnApi.path(id), enabled: !isNew, refetchOnWindowFocus: false });
  const title = isNew ? 'New training' : 'Edit training';
  if (isNew) return <Screen><Stack.Screen options={{ title }} /><Editor /></Screen>;
  if (q.isPending) return <Screen><Stack.Screen options={{ title }} /><DetailSkeleton /></Screen>;
  if (!q.data) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  return <Screen><Stack.Screen options={{ title }} /><Editor key={q.data.id} path={q.data} /></Screen>;
}

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function TrainingPathScreen() {
  return <FeatureScreen feature="training" name="Training"><TrainingPathScreenContent /></FeatureScreen>;
}
