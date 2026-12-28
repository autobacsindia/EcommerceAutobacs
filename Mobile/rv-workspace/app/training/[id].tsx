/**
 * One training (RV web: /team/training/:id): the lessons by stage, the test,
 * its results, and — only where the server's `can` says so — marking written
 * answers, Sign off, Allow another attempt, Cancel training.
 *   GET  /staff/training/assignments/:id
 *   POST …/test                               start an attempt (the server counts it)
 *   POST …/test/submit { attemptId, answers } hand in — asked first; blanks count as wrong
 *   POST …/test/mark { attemptId, marks }     a head marks the written answers
 *   POST …/allow-retry | sign-off | cancel    sign-off and cancel are asked first
 * The score and pass / fail are the server's. Every write shows the training
 * as the server sent it back; a refusal shows its words and reads it again.
 * Answers stay on this screen until handed in: if handing in fails they are
 * still here to try again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, learnApi, type Assignment, type AssignmentAction, type Attempt, type OpenAttempt, type TestAnswers } from '../../src/api';
import { TRAINING_STAGES, attemptLine, attemptsLeft, handInQuestion, marksComplete, toMarkQuestions, trainingStatus } from '../../src/lib/learn';
import { dayWithYear } from '../../src/lib/people';
import { Choice } from '../../src/returns/ReturnForms';
import { TRAINING_KEY, trainingKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable } from '../../src/ui/selectable';

function useApply(id: string) {
  const qc = useQueryClient();
  return {
    apply: (a: Assignment) => {
      qc.setQueryData(trainingKey(id), a);
      void qc.invalidateQueries({ queryKey: [...TRAINING_KEY, 'list'] });
    },
    reread: () => void qc.invalidateQueries({ queryKey: trainingKey(id) }),
  };
}

function Paper({ id, attempt }: { id: string; attempt: OpenAttempt }) {
  const { apply, reread } = useApply(id);
  const [answers, setAnswers] = useState<TestAnswers>({});
  const submit = useMutation({
    meta: { haptic: true },
    mutationFn: () => learnApi.submitTest(id, attempt.id, answers),
    onSuccess: apply,
    onError: reread,
  });
  return (
    <Section title={`Test: attempt ${attempt.number}`}>
      <T kind="small">Keep this screen open until you hand in.</T>
      {attempt.questions.map((q, n) => (
        <View key={q.id} style={{ gap: spacing.xs }}>
          <T kind="bodyBold">{n + 1}. {q.text}</T>
          {q.type === 'written' ? (
            <Field label={`Answer to question ${n + 1}`} value={String(answers[q.id] ?? '')} multiline maxLength={2000}
              onChangeText={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
          ) : q.options.map((o, i) => {
            const on = answers[q.id] === i;
            return (
              <Pressable key={`${i}-${o}`} onPress={() => setAnswers((a) => ({ ...a, [q.id]: i }))} accessibilityRole="radio" accessibilityState={{ selected: on }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6 }}>
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.green : colors.muted} />
                <T style={{ flex: 1 }}>{o}</T>
              </Pressable>
            );
          })}
        </View>
      ))}
      {submit.error ? <T style={{ color: colors.bad }}>{errorMessage(submit.error)} Your answers are still here.</T> : null}
      <ConfirmButton label="Hand in" confirmLabel="Yes, hand in" loading={submit.isPending}
        question={handInQuestion(attempt.questions, answers, attempt.number)} onConfirm={() => submit.mutate()} />
    </Section>
  );
}

const MARKS = [{ value: 'right', label: 'Right' }, { value: 'wrong', label: 'Wrong' }] as const;

function Marking({ id, attempt }: { id: string; attempt: Attempt }) {
  const { apply, reread } = useApply(id);
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const mark = useMutation({ meta: { haptic: true }, mutationFn: () => learnApi.markTest(id, attempt.id, marks), onSuccess: apply, onError: reread });
  return (
    <Section title="Mark the written answers">
      {toMarkQuestions(attempt).map((q) => (
        <View key={q.id} style={{ gap: spacing.xs }}>
          <T kind="bodyBold">{q.text}</T>
          <T>{String(q.answer ?? '') || '(left blank)'}</T>
          <Choice value={marks[q.id] === undefined ? '' : marks[q.id] ? 'right' : 'wrong'} options={MARKS}
            onChange={(v) => setMarks((m) => ({ ...m, [q.id]: v === 'right' }))} />
        </View>
      ))}
      {mark.error ? <T style={{ color: colors.bad }}>{errorMessage(mark.error)}</T> : null}
      <Button label="Save marks" variant="primary" disabled={!marksComplete(attempt, marks)} loading={mark.isPending} onPress={() => mark.mutate()} />
    </Section>
  );
}

function Manager({ a }: { a: Assignment }) {
  const { apply, reread } = useApply(a.id);
  const act = useMutation({ meta: { haptic: true }, mutationFn: (action: AssignmentAction) => learnApi.assignmentAction(a.id, action), onSuccess: apply, onError: reread });
  if (!a.can.signOff && !a.can.allowRetry && !a.can.cancel) return null;
  const busy = (x: AssignmentAction) => act.isPending && act.variables === x;
  return (
    <Card style={{ gap: spacing.sm }}>
      {a.can.signOff ? (
        <ConfirmButton label="Sign off" confirmLabel="Yes, sign off" question={`Sign off ${a.user.name} as trained?`}
          loading={busy('sign-off')} disabled={act.isPending} onConfirm={() => act.mutate('sign-off')} />
      ) : null}
      {a.can.allowRetry ? <Button label="Allow another attempt" variant="primary" loading={busy('allow-retry')} disabled={act.isPending} onPress={() => act.mutate('allow-retry')} /> : null}
      {a.can.cancel ? (
        <ConfirmButton label="Cancel training" variant="outline" confirmLabel="Yes, cancel it" question="Cancel this training?"
          loading={busy('cancel')} disabled={act.isPending} onConfirm={() => act.mutate('cancel')} />
      ) : null}
      {act.error ? <T style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
    </Card>
  );
}

function Body({ a }: { a: Assignment }) {
  const qc = useQueryClient();
  const start = useMutation({
    meta: { haptic: true },
    mutationFn: () => learnApi.startTest(a.id),
    // The paper comes with the training itself: read it again either way.
    onSettled: () => qc.invalidateQueries({ queryKey: trainingKey(a.id) }),
  });
  const st = trainingStatus(a.status);
  const toMark = a.can.mark ? a.attempts.find((t) => t.status === 'marking') : undefined;
  const left = attemptsLeft(a);
  return (
    <>
      <Card style={{ gap: spacing.xs }}>
        <T kind="h2">{a.pathTitle}</T>
        <View style={{ flexDirection: 'row' }}><Chip label={st.label} tone={st.tone} /></View>
        <T kind="small">{a.user.name} · Buddy: {a.buddy.name} · {a.lessonsDone} of {a.lessonsTotal} lessons</T>
        {a.status === 'signed_off' && a.signedOffAt ? <T style={{ color: colors.green }}>Signed off by {a.signedOffByName} on {dayWithYear(a.signedOffAt)}.</T> : null}
      </Card>
      {TRAINING_STAGES.map((s) => {
        const here = a.items.filter((i) => i.stage === s.key);
        if (!here.length) return null;
        return (
          <Section key={s.key} title={s.label}>
            {here.map((i) => (
              <Pressable key={i.lessonId} disabled={!i.available} onPress={() => router.push(`/lessons/${i.lessonId}`)}
                accessibilityRole="button" accessibilityLabel={`${i.title}, ${i.done ? 'finished' : 'not finished'}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 }}>
                <Ionicons name={i.done ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={i.done ? colors.green : colors.muted} />
                <T style={{ flex: 1, color: i.available ? colors.ink : colors.muted }}>{i.title}{i.available ? '' : ' (no longer in the library)'}</T>
                {i.available ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
              </Pressable>
            ))}
          </Section>
        );
      })}
      {a.openAttempt ? <Paper key={a.openAttempt.id} id={a.id} attempt={a.openAttempt} /> : a.can.startTest ? (
        <Card style={{ gap: spacing.sm }}>
          <T>You’ve finished every lesson. Pass mark {a.passMark}%.{left !== null ? ` Attempts left: ${left}.` : ''}</T>
          {start.error ? <T style={{ color: colors.bad }}>{errorMessage(start.error)}</T> : null}
          <Button label="Start the test" variant="primary" onPress={() => start.mutate()} loading={start.isPending} />
        </Card>
      ) : null}
      {toMark ? <Marking key={toMark.id} id={a.id} attempt={toMark} /> : null}
      {a.attempts.length ? (
        <Section title="Test results">
          {a.attempts.map((t) => (
            <View key={t.id} style={{ gap: 2 }}>
              <T kind="bodyBold">{attemptLine(t, a.passMark)}</T>
              {t.toReview.length ? <T kind="small">Re-read: {t.toReview.join(', ')}</T> : null}
              {t.status === 'graded' ? (t.questions ?? []).map((q) => (
                <T key={q.id} kind="small">
                  {q.right ? '✓' : '✗'} {q.text}{q.type === 'choice' && !q.right && q.correct !== null ? ` (answer: ${q.options[q.correct]})` : ''}
                </T>
              )) : null}
            </View>
          ))}
        </Section>
      ) : null}
      <Manager a={a} />
    </>
  );
}

function TrainingScreenContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: trainingKey(id), queryFn: () => learnApi.assignment(id) });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: trainingKey(id) }));
  return (
    <Screen {...pull}>
      {q.isPending ? <DetailSkeleton /> : q.error || !q.data ? (
        <ErrorState message={q.error ? errorMessage(q.error) : 'This training isn’t available.'} onRetry={() => void q.refetch()} />
      ) : <Body a={q.data} />}
    </Screen>
  );
}

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function TrainingScreen() {
  return <FeatureScreen feature="training" name="Training"><TrainingScreenContent /></FeatureScreen>;
}
