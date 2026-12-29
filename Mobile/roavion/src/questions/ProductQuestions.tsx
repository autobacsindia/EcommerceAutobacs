/**
 * "Questions and answers" on the product page: the answered questions, and a
 * box to ask one. If the list cannot be loaded the rest of the page is unaffected.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { askQuestion, fetchQuestions } from '../api/questions';
import { joinPages } from '../net/pages';
import { reviewDate } from '../reviews/rules';
import { useApp } from '../store';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { PremiumButton, SectionHeader, Sheet, haptic, useToast } from '../ui';
import { QUESTION_MAX, questionProblem } from './rules';
import { Text } from '../ui/selectable';

export function ProductQuestions({ productId, productName, slug }: { productId: string; productName: string; slug: string }) {
  const router = useRouter();
  const { customer } = useApp();
  const [asking, setAsking] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['questions', productId],
    queryFn: ({ pageParam, signal }) => fetchQuestions(productId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 5 * 60_000,
  });
  const questions = joinPages((list.data?.pages ?? []).map((p) => p.questions), (q) => q.id);

  const ask = () => {
    if (!customer) {
      router.push(`/login?next=${encodeURIComponent(`/product/${slug}`)}` as Href);
      return;
    }
    setAsking(true);
  };

  return (
    <View style={s.section}>
      <SectionHeader overline="Ask us" title="Questions and answers" stripes />
      <View style={s.body}>
        {questions.map((q) => (
          <View key={q.id} style={s.card}>
            <Text style={s.question}>{q.question}</Text>
            <Text style={s.answer}>{q.answer}</Text>
            <Text style={s.by}>{['Asked by ' + q.askedBy, reviewDate(q.createdAt)].filter(Boolean).join(' · ')}</Text>
          </View>
        ))}
        {!questions.length ? (
          <Text style={s.empty}>
            {list.isLoading ? 'Loading questions…'
              : list.isError ? 'Could not load the questions.'
                : 'No questions yet. Ask us about fit, finish or fitting.'}
          </Text>
        ) : null}
        {list.isError ? (
          <PremiumButton label="Try again" icon="refresh" variant="ghost" loading={list.isFetching} disabled={list.isFetching}
            onPress={() => { if (questions.length) void list.fetchNextPage(); else void list.refetch(); }} full />
        ) : null}
        {list.hasNextPage && !list.isError ? (
          <PremiumButton label="Show more questions" variant="ghost" loading={list.isFetchingNextPage} disabled={list.isFetchingNextPage} onPress={() => list.fetchNextPage()} full />
        ) : null}
        <PremiumButton label={customer ? 'Ask a question' : 'Sign in to ask a question'} icon="help-circle-outline" variant="outline" onPress={ask} full />
      </View>
      <AskSheet productId={productId} productName={productName} visible={asking} onClose={() => setAsking(false)} />
    </View>
  );
}

function AskSheet({ productId, productName, visible, onClose }: { productId: string; productName: string; visible: boolean; onClose: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async () => {
    if (busy) return; // a double tap must not ask twice
    const problem = questionProblem(text);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await askQuestion(productId, text);
      haptic.success();
      setText('');
      onClose();
      toast.show({ message: 'Question sent. It will show here once our team has answered.', tone: 'success' });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Could not send your question. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      onClose={() => { if (!busy) onClose(); }}
      title="Ask a question"
      footer={<PremiumButton label="Send question" onPress={send} loading={busy} disabled={busy} full />}
    >
      <Text style={s.lead} numberOfLines={2}>{productName}</Text>
      <TextInput
        value={text}
        onChangeText={(v) => { setText(v); setError(''); }}
        style={s.input}
        placeholder="e.g. Does this fit a 2022 Hyundai Creta?"
        placeholderTextColor={colors.muted}
        selectionColor={colors.green}
        multiline
        maxLength={QUESTION_MAX}
        accessibilityLabel="Your question"
      />
      {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  section: { marginTop: spacing.xl },
  body: { paddingHorizontal: spacing.lg, gap: spacing.md },
  empty: { ...type.small, color: colors.muted },
  card: {
    gap: spacing.sm, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  question: { fontFamily: font.semibold, fontSize: fs(14.5), color: colors.ink },
  answer: { fontFamily: font.regular, fontSize: fs(14), lineHeight: fs(21), color: colors.ink2 },
  by: { ...type.caption, color: colors.muted },
  lead: { ...type.small, color: colors.ink2, marginBottom: spacing.md },
  input: {
    minHeight: 120, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page, textAlignVertical: 'top',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontFamily: font.regular, fontSize: fs(15), color: colors.ink,
  },
  error: { fontFamily: font.medium, fontSize: fs(13), lineHeight: fs(18), color: colors.red, marginTop: spacing.sm },
});
