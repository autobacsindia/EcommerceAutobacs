/** Rate one supplier on one order, or correct an entry (`entry`), which also asks why (RV web FeedbackForm). */
import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '../api';
import { feedbackDraft, feedbackProblem, mustExplain, type FeedbackEntry, type FeedbackInput, type FeedbackOptions } from '../api/supplierFeedback';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { FilterChip } from '../ui/premium';
import { Pressable } from '../ui/selectable';

const WORDS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Very good'];

function Stars({ label, value, onChange }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void }) {
  return (
    <View style={{ gap: 4 }}>
      <T kind="label">{label}{value ? ` · ${WORDS[value]}` : ''}</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => onChange(n)} accessibilityRole="radio" accessibilityState={{ selected: value === n }}
            accessibilityLabel={`${label}: ${n} out of 5, ${WORDS[n]}`} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={value && n <= value ? 'star' : 'star-outline'} size={28} color={value && n <= value ? colors.warn : colors.muted} />
          </Pressable>
        ))}
        <FilterChip label="Can’t say" on={value === null} onPress={() => onChange(null)} />
      </View>
    </View>
  );
}

export function FeedbackForm({ options, entry, onSave, onCancel }: {
  options: FeedbackOptions; entry?: FeedbackEntry; onSave: (body: FeedbackInput, reason: string) => Promise<unknown>; onCancel?: () => void;
}) {
  const [v, setV] = useState<FeedbackInput>(() => feedbackDraft(entry));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  // Never optimistic: the form stays, with what was typed, until the server has saved it.
  const save = useMutation({ meta: { haptic: true }, mutationFn: () => onSave({ ...v, comment: v.comment.trim() }, reason.trim()) });
  const submit = () => {
    const p = feedbackProblem(v, options, entry ? reason : undefined);
    setProblem(p);
    if (!p && !save.isPending) save.mutate();
  };
  const tick = (key: string) => setV((x) => ({ ...x, problems: x.problems.includes(key) ? x.problems.filter((k) => k !== key) : [...x.problems, key] }));
  return (
    <View style={{ gap: spacing.md }}>
      {options.criteria.map((c) => <Stars key={c.key} label={c.label} value={v.scores[c.key]} onChange={(n) => setV((x) => ({ ...x, scores: { ...x.scores, [c.key]: n } }))} />)}
      <T kind="label">Any problem? Tap what happened</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.problems.map((p) => <FilterChip key={p.key} label={p.label} on={v.problems.includes(p.key)} onPress={() => tick(p.key)} />)}
      </View>
      <Field label={mustExplain(v) ? 'What went wrong?' : 'Comment (optional)'} value={v.comment} onChangeText={(comment) => setV((x) => ({ ...x, comment }))} multiline maxLength={1000} />
      {entry ? <Field label="Why are you correcting it?" value={reason} onChangeText={setReason} maxLength={300} /> : null}
      {entry ? <T kind="caption">The earlier version stays in the history.</T> : null}
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <Button label={entry ? 'Save correction' : 'Save feedback'} variant="primary" loading={save.isPending} onPress={submit} />
      {onCancel ? <Button label="Cancel" variant="ghost" disabled={save.isPending} onPress={onCancel} /> : null}
    </View>
  );
}
