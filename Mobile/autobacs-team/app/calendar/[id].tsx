/** One company event: read, change, cancel, history. `on` names the date tapped in a series; a notice opens it without. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, calendarApi, errorMessage } from '../../src/api';
import { conflictOf } from '../../src/api/calendar';
import { eventKey, useCalendarChanged, useEvent, useFeed, useHistory } from '../../src/calendar/hooks';
import { ACTIONS, changeLine, dateOf, lookOfEvent, remindersText, whenText } from '../../src/calendar/model';
import { Replies } from '../../src/calendar/Replies';
import { repeatText } from '../../src/calendar/repeat';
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
  const today = istDate();
  // Who I am, and the names of the shared calendars.
  const me = useFeed(today, today).data;
  const [mode, setMode] = useState<'view' | 'edit' | 'cancel'>('view');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const cancel = useMutation({
    meta: { haptic: true },
    mutationFn: (what: 'one' | 'following' | 'all') => calendarApi.cancel(id, { rev: q.data!.rev, note: note.trim(), ...(what === 'all' ? {} : { onDay }), ...(what === 'following' ? { following: true } : {}) }),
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
  const look = lookOfEvent(e, me?.calendars);
  const calendar = me?.calendars?.find((c) => c.id === e.calendar);
  const personal = e.category === 'personal';
  const one = dateOf(e, onDay);
  const shown = one ?? e;
  const own = e.exceptions?.find((x) => x.day === onDay);
  const location = own?.location ?? e.location;
  const description = own?.description ?? e.description;
  const edit = (what: 'one' | 'following' | 'all') => router.push({ pathname: '/calendar/edit', params: { id, ...(what === 'all' ? {} : { on: onDay }), ...(what === 'following' ? { following: '1' } : {}) } } as unknown as Href);
  const people = personal ? 'Only you' : e.audience.people.length ? e.audience.people.map((v) => v.name).join(', ') : e.audience.mode === 'people' && !e.can.edit ? 'You' : e.audience.label;

  const verb = personal ? 'Delete' : 'Cancel';

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}><Tile main={look.main} icon={look.icon} size={28} /><T kind="label">{look.one}</T></View>
        <T kind="h1">{own?.title ?? e.title}</T>
        {e.cancelled ? <Note tone="bad">{`This was cancelled${e.updatedByName ? ` by ${e.updatedByName}` : ''}.${e.cancelNote ? ` Reason: ${e.cancelNote}` : ''}`}</Note> : null}
        <Fact label="When">{whenText(shown)}{one && shown.day !== onDay ? ` (moved from ${formatDay(onDay)})` : ''}</Fact>
        {e.repeat ? <Fact label="Repeats">{repeatText(e)}</Fact> : null}
        {calendar ? <Fact label="Calendar">{calendar.name}</Fact> : null}
        {location ? <Fact label="Where">{location}</Fact> : null}
        <Fact label="For">{people}</Fact>
        <Fact label="Reminder">{remindersText(e)}</Fact>
        {description ? <Fact label="Details">{description}</Fact> : null}
        {personal ? null : <Fact label="Added by">{e.createdByName || 'Someone'}</Fact>}
      </Card>
      {personal || e.cancelled ? null : <Replies e={e} onDay={one ? onDay : ''} me={me?.you.id ?? ''} ask={!!e.asked && shown.endDay >= today} />}
      {problem ? <Note tone="bad">{problem}</Note> : null}
      {e.can.edit && !e.cancelled ? (
        mode === 'cancel' ? (
          <Card style={{ gap: spacing.md }}>
            <T>{personal ? `Delete “${e.title}”?` : `Cancel “${e.title}”? It leaves the calendar for everyone on it.`}</T>
            {personal ? null : <Field label="Reason (optional, people on it can read this)" value={note} onChangeText={setNote} maxLength={300} />}
            {one ? <Button label={`${verb} only ${formatDay(shown.day)}`} variant="danger" disabled={cancel.isPending} onPress={() => cancel.mutate('one')} /> : null}
            {one ? <Button label={`${verb} this and later dates`} variant="danger" disabled={cancel.isPending} onPress={() => cancel.mutate('following')} /> : null}
            <Button label={e.repeat ? `${verb} all coming dates` : `Yes, ${verb.toLowerCase()} it`} variant="danger" disabled={cancel.isPending} loading={cancel.isPending} onPress={() => cancel.mutate('all')} />
            <Button label="No, keep it" onPress={() => setMode('view')} />
          </Card>
        ) : mode === 'edit' ? (
          <Card style={{ gap: spacing.md }}>
            <T>This repeats. What do you want to change?</T>
            <Button label={`Only ${formatDay(shown.day)}`} onPress={() => { setMode('view'); edit('one'); }} />
            <Button label="This and later dates" onPress={() => { setMode('view'); edit('following'); }} />
            <Button label="All dates" onPress={() => { setMode('view'); edit('all'); }} />
          </Card>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <Button label="Edit" variant="primary" onPress={() => { setProblem(''); if (one) setMode('edit'); else edit('all'); }} />
            <Button label={personal ? 'Delete' : 'Cancel event'} variant="danger" onPress={() => { setProblem(''); setMode('cancel'); }} />
          </View>
        )
      ) : null}
      {e.can.edit && !personal ? <History id={id} /> : null}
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
