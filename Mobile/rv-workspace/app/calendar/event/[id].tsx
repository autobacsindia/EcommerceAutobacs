/**
 * One calendar event: see it, mark it done (with how a follow-up went), change or delete it.
 * The server's `can` decides the buttons. Every write sends the version it read, so a
 * colleague's change is never overwritten: the screen shows theirs instead.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { calendarApi, errorMessage } from '../../../src/api';
import { EventForm } from '../../../src/calendar/EventForm';
import { CALENDAR_KEY, eventKey, History, Kind, Line } from '../../../src/calendar/parts';
import { useMonth } from '../../../src/calendar/useMonth';
import { FeatureScreen } from '../../../src/featureFlags';
import { FollowUpForm } from '../../../src/leads/FollowUpForm';
import { conflictOf, reminderLabel, whenOf, whoOf, type EventDetail, type EventWrite } from '../../../src/lib/calendar';
import { formatDay, formatWhen, istMonth } from '../../../src/lib/dates';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, T } from '../../../src/ui';
import { ConfirmButton } from '../../../src/ui/ConfirmButton';
import { ContactButtons } from '../../../src/ui/Contact';
import { DetailSkeleton } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';

function EventContent() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: eventKey(id), queryFn: () => calendarApi.event(id), staleTime: 0 });
  const { q: month } = useMonth(q.data?.day.slice(0, 7) ?? istMonth());
  const pull = usePullRefresh(() => q.refetch());
  const [mode, setMode] = useState<'view' | 'edit' | 'done'>('view');
  const [error, setError] = useState('');

  const show = (e: EventDetail) => qc.setQueryData(eventKey(id), e);
  const refreshMonths = () => void qc.invalidateQueries({ queryKey: [...CALENDAR_KEY, 'month'] });
  const saved = (r: EventWrite) => {
    if (r.event?.kind === 'event') show(r.event);
    setError('');
    setMode('view');
    refreshMonths();
    showToast({ text: r.outcome === 'deleted' ? 'Deleted.' : 'Saved.', icon: 'checkmark-circle' });
    if (r.outcome === 'deleted') router.back();
  };
  const act = useMutation({
    meta: { haptic: true },
    mutationFn: (run: () => Promise<EventWrite>) => run(),
    onSuccess: saved,
    onError: (e) => {
      const now = conflictOf(e);
      if (now) { show(now); setMode('view'); refreshMonths(); }
      setError(errorMessage(e));
    },
  });

  if (q.isPending) return <DetailSkeleton />;
  if (!q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const e = q.data;

  if (mode === 'edit') {
    if (!month.data) return month.isPending ? <DetailSkeleton /> : <Screen><ErrorState message={errorMessage(month.error)} onRetry={() => void month.refetch()} /></Screen>;
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ title: e.can.edit ? 'Change event' : 'Change date' }} />
        <EventForm day={e.day} you={month.data.you} people={month.data.people} existing={e} moveOnly={!e.can.edit} onSaved={saved}
          onCancel={() => { setMode('view'); void q.refetch(); }} />
      </Screen>
    );
  }

  const asksOutcome = e.category === 'follow_up' || e.category === 'lead';
  const many = e.wholeTeam || e.people.length > 1;
  return (
    <Screen edges={['bottom']} {...pull}>
      <Stack.Screen options={{ title: 'Calendar event' }} />
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">{e.title}</T>
        <Kind item={e} />
        {e.done ? <Chip label="Done" tone="ok" icon="checkmark" /> : e.late ? <Chip label="Late" tone="bad" /> : null}
        <Line label="When">{`${formatDay(e.day)}, ${whenOf(e)}`}</Line>
        <Line label="Assigned to">{whoOf(e)}</Line>
        <Line label="Reminder">{reminderLabel(e.reminderMin)}</Line>
        {e.customer ? <Line label="Customer">{[e.customer.name, e.customer.phone].filter(Boolean).join(' · ')}</Line> : null}
        {e.description ? <Line label="Details">{e.description}</Line> : null}
        {e.detailsHidden ? <Line label="Details">Only the sales team sees the customer and notes.</Line> : null}
        {e.done && e.doneAt ? <Line label="Done">{[formatWhen(e.doneAt), e.doneByName].filter(Boolean).join(', ')}</Line> : null}
        {e.outcome ? <Line label="How it went">{[e.outcome.label, e.outcome.note].filter(Boolean).join(': ')}</Line> : null}
        <Line label="Added by">{e.createdByName || 'Someone'}</Line>
        {e.customer?.phone ? <ContactButtons phone={e.customer.phone} /> : null}
      </Card>
      {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
      {mode === 'done' ? (
        <FollowUpForm hasDeadline={false} lateReasonNeeded={false} saving={act.isPending} error={null} onCancel={() => setMode('view')}
          onSave={(f) => act.mutate(() => calendarApi.setDone(id, { rev: e.rev, done: true, outcome: f.status, note: f.note.trim() }))} />
      ) : e.can.work ? (
        <View style={{ gap: spacing.sm }}>
          {e.done ? <Button label="Mark not done" loading={act.isPending} onPress={() => act.mutate(() => calendarApi.setDone(id, { rev: e.rev, done: false }))} />
            : <Button label="Mark done" icon="checkmark" variant="primary" loading={act.isPending}
                onPress={() => (asksOutcome ? setMode('done') : act.mutate(() => calendarApi.setDone(id, { rev: e.rev, done: true })))} />}
          <Button label={e.can.edit ? 'Change' : 'Change date'} icon="create-outline" disabled={act.isPending} onPress={() => { setError(''); setMode('edit'); }} />
          {e.can.edit ? (
            <ConfirmButton label="Delete" variant="danger" icon="trash-outline" loading={act.isPending} confirmLabel="Yes, delete"
              question={`Delete “${e.title}” from the calendar${many ? ' for everyone on it' : ''}?`} onConfirm={() => act.mutate(() => calendarApi.remove(id, e.rev))} />
          ) : null}
        </View>
      ) : null}
      <History lines={e.history} />
    </Screen>
  );
}

export default function CalendarEventScreen() {
  return <FeatureScreen feature="calendar" name="Sales calendar"><EventContent /></FeatureScreen>;
}
