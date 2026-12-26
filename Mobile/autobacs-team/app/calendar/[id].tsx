/** One company event: read, change, cancel, history. `on` names the date tapped in a series; a notice opens it without. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, calendarApi, errorMessage } from '../../src/api';
import { conflictOf } from '../../src/api/calendar';
import { eventKey, useCalendarChanged, useEvent, useHistory } from '../../src/calendar/hooks';
import { ACTIONS, changeLine, dateOf, LAYERS, reminderLabel, repeatLabel, whenText } from '../../src/calendar/model';
import { Fact, Note, Tile } from '../../src/calendar/ui';
import { formatDay, formatTime, isRealDate, istDate } from '../../src/lib/dates';
import { spacing } from '../../src/theme';
import { Button, Card, EmptyState, ErrorState, Field, Li, Screen, SkeletonList, T } from '../../src/ui';

const dayParam = (v: unknown) => (typeof v === 'string' && isRealDate(v) ? v : '');

export default function CalendarEventScreen() {
  const p = useLocalSearchParams<{ id: string; on?: string }>();
  const id = String(p.id || '');
  const onDay = dayParam(p.on);
  const q = useEvent(id);
  const qc = useQueryClient();
  const changed = useCalendarChanged();
  const [mode, setMode] = useState<'view' | 'edit' | 'cancel'>('view');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const cancel = useMutation({
    meta: { haptic: true },
    mutationFn: (one: boolean) => calendarApi.cancel(id, { rev: q.data!.rev, note: note.trim(), ...(one ? { onDay } : {}) }),
    onSuccess: () => { changed(); router.back(); },
    onError: (err) => {
      const now = conflictOf(err);
      if (now) { qc.setQueryData(eventKey(id), now); setMode('view'); }
      setProblem(errorMessage(err));
    },
  });
  const e = q.data;
  if (!e) {
    return (
      <Screen edges={['bottom']}>
        {q.isPending ? <SkeletonList rows={4} /> : q.error instanceof ApiError && q.error.status === 404
          ? <Card><EmptyState icon="calendar-outline" title="Not on your calendar" message="It was removed, or it is no longer for you." /></Card>
          : <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
      </Screen>
    );
  }
  const look = LAYERS[e.category];
  const one = dateOf(e, onDay);
  const shown = one ?? e;
  const edit = (only: boolean) => router.push({ pathname: '/calendar/edit', params: { id, ...(only ? { on: onDay } : {}) } } as unknown as Href);
  const people = e.audience.people.length ? e.audience.people.map((v) => v.name).join(', ') : e.audience.mode === 'people' && !e.can.edit ? 'You' : e.audience.label;

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}><Tile main={look.main} icon={look.icon} size={28} /><T kind="label">{look.one}</T></View>
        <T kind="h1">{e.title}</T>
        {e.cancelled ? <Note tone="bad">{`This was cancelled${e.updatedByName ? ` by ${e.updatedByName}` : ''}.${e.cancelNote ? ` Reason: ${e.cancelNote}` : ''}`}</Note> : null}
        <Fact label="When">{whenText(shown)}{one && shown.day !== onDay ? ` (moved from ${formatDay(onDay)})` : ''}</Fact>
        {e.repeat ? <Fact label="Repeats">{repeatLabel(e.repeat)}{e.repeatUntil ? `, until ${formatDay(e.repeatUntil)}` : ''}</Fact> : null}
        <Fact label="For">{people}</Fact>
        <Fact label="Reminder">{reminderLabel(e.reminderMin)}</Fact>
        {e.description ? <Fact label="Details">{e.description}</Fact> : null}
        <Fact label="Added by">{e.createdByName || 'Someone'}</Fact>
      </Card>
      {problem ? <Note tone="bad">{problem}</Note> : null}
      {e.can.edit && !e.cancelled ? (
        mode === 'cancel' ? (
          <Card style={{ gap: spacing.md }}>
            <T>Cancel “{e.title}”? It leaves the calendar for everyone on it.</T>
            <Field label="Reason (optional, people on it can read this)" value={note} onChangeText={setNote} maxLength={300} />
            {one ? <Button label={`Cancel only ${formatDay(shown.day)}`} variant="danger" disabled={cancel.isPending} onPress={() => cancel.mutate(true)} /> : null}
            <Button label={e.repeat ? 'Cancel all coming dates' : 'Yes, cancel it'} variant="danger" disabled={cancel.isPending} loading={cancel.isPending} onPress={() => cancel.mutate(false)} />
            <Button label="No, keep it" onPress={() => setMode('view')} />
          </Card>
        ) : mode === 'edit' ? (
          <Card style={{ gap: spacing.md }}>
            <T>This repeats. What do you want to change?</T>
            <Button label={`Only ${formatDay(shown.day)}`} onPress={() => { setMode('view'); edit(true); }} />
            <Button label="All dates" onPress={() => { setMode('view'); edit(false); }} />
          </Card>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <Button label="Edit" variant="primary" onPress={() => { setProblem(''); if (one) setMode('edit'); else edit(false); }} />
            <Button label="Cancel event" variant="danger" onPress={() => { setProblem(''); setMode('cancel'); }} />
          </View>
        )
      ) : null}
      {e.can.edit ? <History id={id} /> : null}
    </Screen>
  );
}

function History({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const q = useHistory(id, open);
  if (!open) return <Button label="History of changes" variant="ghost" onPress={() => setOpen(true)} />;
  const rows = q.data ?? [];
  return (
    <Card style={{ paddingVertical: spacing.sm }}>
      <T kind="label">History of changes</T>
      {q.isPending ? <SkeletonList rows={2} /> : q.isError ? <Note tone="bad">Could not load the history.</Note> : null}
      {rows.map((c, i) => (
        <Li key={c.rev} last={i === rows.length - 1}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold">{ACTIONS[c.action]}, {c.who || 'Someone'}</T>
            <T kind="small">{formatDay(istDate(new Date(c.at)))}, {formatTime(c.at)}</T>
            {c.note ? <T kind="small">Reason: {c.note}</T> : null}
            {c.action === 'created' ? null : c.changes.map((v) => <T key={v.field} kind="small">{changeLine(v)}</T>)}
          </View>
        </Li>
      ))}
    </Card>
  );
}
