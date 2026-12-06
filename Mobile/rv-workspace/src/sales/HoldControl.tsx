/**
 * "On hold — customer thinking" for a quotation or an unpaid order (RV web
 * HoldControl): POST …/hold { until, note } and POST …/resume {}. Parking it
 * changes nothing about price or payment. The screen changes only after the
 * server answers and the record is read again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '../api';
import { formatDay } from '../lib/dates';
import { holdDays, holdProblem } from '../lib/deal';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { DateField } from '../ui/DateField';

export function HoldControl({ hold, what, onHold, onResume, onDone }: {
  hold: { until: string | null; note?: string; by?: string; due?: boolean } | null | undefined;
  what: 'quotation' | 'order';
  onHold: (body: { until: string; note: string }) => Promise<void>;
  onResume: () => Promise<void>;
  /** Read the record again from the server. */
  onDone: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [days] = useState(holdDays);
  const [until, setUntil] = useState(days.initial);
  const [note, setNote] = useState('');
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => onHold({ until, note }),
    onSuccess: () => { setEditing(false); onDone(); },
    onError: onDone,
  });
  const resume = useMutation({ meta: { haptic: true }, mutationFn: onResume, onSuccess: onDone, onError: onDone });
  const busy = save.isPending || resume.isPending;
  const problem = holdProblem(until);

  if (editing) {
    return (
      <Card style={{ gap: spacing.sm }}>
        <T kind="bodyBold">On hold — customer thinking</T>
        <T kind="small">
          The {what} moves to your On hold list until the follow-up date, then comes back to remind you. Prices{what === 'order' ? ' and payment links' : ''} stay as they are.
        </T>
        <DateField label="Follow up on" value={until} onChange={setUntil} min={days.min} max={days.max} error={problem || undefined} />
        <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={300} placeholder="For example: checking with his family" />
        {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Back" onPress={() => setEditing(false)} disabled={busy} style={{ flex: 1 }} />
          <Button label="Put on hold" variant="primary" loading={save.isPending} disabled={!!problem} onPress={() => save.mutate()} style={{ flex: 1 }} />
        </View>
      </Card>
    );
  }
  if (hold) {
    return (
      <Card style={{ gap: spacing.sm }}>
        <T kind="bodyBold" style={{ color: hold.due ? colors.bad : colors.warn }}>
          {hold.due ? 'Follow up now — the customer was thinking' : 'On hold — customer thinking'}{hold.until ? ` until ${formatDay(hold.until.slice(0, 10))}` : ''}
        </T>
        {hold.note || hold.by ? <T kind="small">{[hold.note, hold.by ? `by ${hold.by}` : ''].filter(Boolean).join(' · ')}</T> : null}
        {resume.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(resume.error)}</T> : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Change date" onPress={() => setEditing(true)} disabled={busy} style={{ flex: 1 }} />
          <Button label="Resume" variant="primary" loading={resume.isPending} onPress={() => resume.mutate()} style={{ flex: 1 }} />
        </View>
      </Card>
    );
  }
  return <Button label="On hold – customer thinking" icon="hourglass-outline" onPress={() => setEditing(true)} />;
}
