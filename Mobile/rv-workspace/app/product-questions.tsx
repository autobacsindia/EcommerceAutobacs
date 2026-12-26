/**
 * Product questions (RV web /team/questions): what customers asked on a product page.
 * GTM and the admin. A question stays hidden until an answer is published; "Reject"
 * keeps it off the website, and hides it again if it was already there.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, promoApi, type ProductQuestion, type QuestionStatus } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { QUESTIONS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Field, Screen, Segmented, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { Empty, PagedList } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function QuestionCard({ q }: { q: ProductQuestion }) {
  const qc = useQueryClient();
  const [answer, setAnswer] = useState(q.answer ?? '');
  const [editing, setEditing] = useState(q.status === 'pending');
  const done = () => qc.invalidateQueries({ queryKey: QUESTIONS_KEY });
  const publish = useMutation({ meta: { haptic: true }, mutationFn: () => promoApi.answerQuestion(q._id, answer), onSuccess: () => setEditing(false), onSettled: done });
  const reject = useMutation({ meta: { haptic: true }, mutationFn: () => promoApi.rejectQuestion(q._id), onSettled: done });
  const busy = publish.isPending || reject.isPending;
  const error = publish.error ?? reject.error;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{q.product?.name ?? 'Deleted product'}</T>
      <T kind="caption">{[q.userName, q.email, formatWhen(q.createdAt)].filter(Boolean).join(' · ')}</T>
      <T>{q.question}</T>
      {editing ? (
        <>
          <Field label="Your answer (shown on the product page)" placeholder="e.g. Yes, it fits the 2022 Hyundai Creta. Fitting takes about 30 minutes." value={answer} onChangeText={setAnswer} maxLength={2000} multiline />
          <Button label="Publish answer" variant="primary" icon="checkmark" onPress={() => publish.mutate()} loading={publish.isPending} disabled={!answer.trim() || reject.isPending} />
          {q.status !== 'pending' ? <Button label="Cancel" variant="ghost" onPress={() => { setEditing(false); setAnswer(q.answer ?? ''); }} disabled={busy} /> : null}
        </>
      ) : (
        <>
          {q.answer ? <T kind="small">Answer: {q.answer}</T> : null}
          <Button label={q.status === 'rejected' ? 'Answer and publish' : 'Edit answer'} icon="create-outline" onPress={() => setEditing(true)} disabled={busy} />
        </>
      )}
      {q.status !== 'rejected' ? (
        <ConfirmButton
          label={q.status === 'answered' ? 'Hide from the website' : 'Reject'} variant="danger" loading={reject.isPending} disabled={publish.isPending}
          question={q.status === 'answered' ? 'Take this question and answer off the product page?' : 'Reject this question? It will not show on the website.'}
          confirmLabel={q.status === 'answered' ? 'Yes, hide it' : 'Yes, reject it'} onConfirm={() => reject.mutate()}
        />
      ) : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
    </Card>
  );
}

export default function ProductQuestions() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<QuestionStatus>('pending');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: QUESTIONS_KEY }));
  const list = useInfiniteQuery({
    queryKey: [...QUESTIONS_KEY, tab],
    queryFn: ({ pageParam }) => promoApi.questions(tab, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Product questions' }} />
      <T kind="small">Questions customers asked about a product. They show on the product page only after you publish an answer.</T>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'pending', label: 'Waiting' }, { value: 'answered', label: 'Answered' }, { value: 'rejected', label: 'Rejected' }]} />
      <PagedList query={list} what="Product questions" rowsOf={(p) => p.data}
        empty={<Empty icon="help-circle-outline" title={tab === 'pending' ? 'No questions waiting' : 'Nothing here yet'} />}
        // Keyed by status too, so a card starts fresh when it moves tab.
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((q) => <QuestionCard key={`${q._id}:${q.status}`} q={q} />)}</View>} />
    </Screen>
  );
}
