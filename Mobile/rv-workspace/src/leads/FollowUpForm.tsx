/**
 * "How did the follow-up go?" — status, note, and for Meta leads the next
 * follow-up time (and a reason when the last one is late). Same choices and
 * rules as RV web (lib/leads.ts); the server re-checks all of it and moves a
 * time outside office hours to the next opening.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import type { FollowUpInput } from '../api';
import type { NoBuyReason } from '../lib/couponFollowUp';
import { useHoursOn } from '../hooks/useOfficeHours';
import { formatWhen, istDate } from '../lib/dates';
import { asksNextDate, asksNoBuy, mustNoBuy, FOLLOW_UP_NOTE_MAX, FOLLOW_UP_OPTIONS, followUpProblem, nextChoices, type FollowUpForm as Form } from '../lib/leads';
import { colors, font, radius, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { Pressable, Text } from '../ui/selectable';

function Pill({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={{
        borderWidth: 1, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
        borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7,
      }}
    >
      <Text style={{ fontFamily: on ? font.bold : font.regular, fontSize: 13, color: on ? colors.green : colors.ink2 }}>{label}</Text>
    </Pressable>
  );
}

export function FollowUpForm({
  hasDeadline,
  lateReasonNeeded,
  dueAt,
  noBuyReasons,
  saving,
  error,
  onSave,
  onCancel,
}: {
  hasDeadline: boolean;
  lateReasonNeeded: boolean;
  dueAt?: string | null;
  /** A coupon lead: asks why they did not buy. */
  noBuyReasons?: readonly NoBuyReason[];
  saving: boolean;
  error: string | null;
  onSave: (input: FollowUpInput) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<Form>({ status: '', note: '', nextAt: '', lateReason: '', noBuyReason: '' });
  const [tried, setTried] = useState(false);
  const closing = useHoursOn(istDate())?.end;
  const choices = useMemo(() => nextChoices(new Date(), closing), [closing]);
  const rules = { hasDeadline, lateReasonNeeded, noBuyReasons };
  const problem = followUpProblem(f, rules);
  const hint = FOLLOW_UP_OPTIONS.find((o) => o.value === f.status)?.hint;

  const save = () => {
    setTried(true);
    if (problem || !f.status) return;
    onSave({ status: f.status, note: f.note, ...(asksNextDate(f, rules) ? { nextAt: f.nextAt } : {}), ...(hasDeadline && lateReasonNeeded ? { lateReason: f.lateReason } : {}), ...(asksNoBuy(f, rules) && f.noBuyReason ? { noBuyReason: f.noBuyReason } : {}) });
  };

  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <T kind="h2">How did the follow-up go?</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }} accessibilityRole="radiogroup">
        {FOLLOW_UP_OPTIONS.map((o) => (
          <Pill key={o.value} label={o.label} on={f.status === o.value} onPress={() => setF({ ...f, status: o.value })} />
        ))}
      </View>
      {hint ? <T kind="small">{hint}</T> : null}
      {asksNoBuy(f, rules) ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Why did they not buy? {mustNoBuy(f, rules) ? '(needed)' : '(if you know)'}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }} accessibilityRole="radiogroup">
            {noBuyReasons?.map((r) => <Pill key={r.key} label={r.label} on={f.noBuyReason === r.key} onPress={() => setF({ ...f, noBuyReason: f.noBuyReason === r.key ? '' : r.key })} />)}
          </View>
        </View>
      ) : null}
      <Field
        label={f.status === 'other' ? 'What happened (needed)' : 'Note (optional)'}
        value={f.note}
        onChangeText={(note) => setF({ ...f, note })}
        multiline
        maxLength={FOLLOW_UP_NOTE_MAX}
      />
      {asksNextDate(f, rules) ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Next follow-up by</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {choices.map((c) => (
              <Pill key={c.key} label={c.label} on={f.nextAt === c.at.toISOString()} onPress={() => setF({ ...f, nextAt: c.at.toISOString() })} />
            ))}
          </View>
          {f.nextAt ? <T kind="small">{formatWhen(f.nextAt)} (moved to office hours if outside them)</T> : null}
        </View>
      ) : null}
      {hasDeadline && lateReasonNeeded ? (
        <Field
          label={`This follow-up was due ${dueAt ? formatWhen(dueAt) : 'earlier'}. Why is it late? (needed)`}
          value={f.lateReason}
          onChangeText={(lateReason) => setF({ ...f, lateReason })}
          multiline
          maxLength={600}
        />
      ) : null}
      {tried && problem ? <T style={{ color: colors.bad }}>{problem}</T> : null}
      {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" variant="ghost" onPress={onCancel} style={{ flex: 1 }} />
        <Button label="Save" variant="primary" onPress={save} loading={saving} style={{ flex: 2 }} />
      </View>
    </Card>
  );
}
