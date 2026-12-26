/**
 * Add a company event, or change one (`id`), or only one date of a series (`id` + `on`).
 * Nothing is shown as saved until the server says so.
 */
import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { calendarApi, errorMessage } from '../../src/api';
import { conflictOf } from '../../src/api/calendar';
import { eventKey, useCalendarChanged, useClashes, useEvent, useFeed, usePickList } from '../../src/calendar/hooks';
import {
  clashAsk, dateOf, firstTime, formBody, formOf, formProblem, LAYERS, newForm, reachesAll, REMINDERS, REPEATS, withKind,
  type AudienceMode, type CompanyEvent, type EventForm, type You,
} from '../../src/calendar/model';
import { OptionField } from '../../src/calendar/OptionField';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import { DateField } from '../../src/ui/DateField';
import { newClientId } from '../../src/lib/device';
import { formatDay, isRealDate, istDate } from '../../src/lib/dates';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, SkeletonList, T } from '../../src/ui';

export default function CalendarEditScreen() {
  const p = useLocalSearchParams<{ id?: string; on?: string; day?: string }>();
  const today = istDate();
  const day = p.day && isRealDate(p.day) ? p.day : today;
  const me = useFeed(day, day);
  const event = useEvent(p.id ?? '');
  const waiting = me.isPending || (!!p.id && event.isPending);
  const error = me.data ? (p.id && !event.data ? event.error : null) : me.error;
  if (waiting || error || !me.data) {
    return <Screen edges={['bottom']}>{waiting ? <SkeletonList rows={5} /> : <ErrorState message={errorMessage(error)} onRetry={() => { void me.refetch(); if (p.id) void event.refetch(); }} />}</Screen>;
  }
  const one = event.data && p.on ? dateOf(event.data, p.on) : null;
  if (p.on && !one) return <Screen edges={['bottom']}><Note>That date is no longer on the calendar.</Note></Screen>;
  const only = one && p.on ? { ...one, onDay: p.on } : undefined;
  return <Form key={p.id ?? 'new'} you={me.data.you} day={day} today={today} existing={p.id ? event.data : undefined} only={only} />;
}

type Only = { onDay: string; day: string; endDay: string; time: string | null; endTime: string | null };
function Form({ you, day, today, existing, only }: { you: You; day: string; today: string; existing?: CompanyEvent; only?: Only }) {
  // One id per form: a double tap, or a retry after a lost answer, makes one event.
  const [clientId] = useState(newClientId);
  const [rev, setRev] = useState(existing?.rev ?? 0);
  const [theirs, setTheirs] = useState<CompanyEvent | null>(null);
  const [f, setF] = useState<EventForm>(() => (existing ? formOf(existing, only) : newForm(you, day, firstTime(day, today, new Date(Date.now() + 330 * 60_000).getUTCHours()))));
  const [tried, setTried] = useState(false);
  const [find, setFind] = useState('');
  const set = (change: Partial<EventForm>) => setF((was) => ({ ...was, ...change }));
  const qc = useQueryClient();
  const changed = useCalendarChanged();
  const picks = usePickList();
  const wide = reachesAll(you, f.kind);
  const people = useMemo(() => {
    const list = (picks.data?.people ?? []).filter((x) => wide || x.team === you.team);
    const known = new Set(list.map((x) => x.id));
    return [...list, ...(existing?.audience.people ?? []).filter((x) => !known.has(x.id))];
  }, [picks.data, wide, you.team, existing]);
  const shown = people.filter((x) => f.people.includes(x.id) || x.name.toLowerCase().includes(find.trim().toLowerCase()));
  const clash = useClashes(clashAsk(f, !!only)).data;

  const sending = useRef(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (useRev: number) => (existing ? calendarApi.update(existing.id, { rev: useRev, ...formBody(f, only?.onDay) }) : calendarApi.create({ clientId, ...formBody(f) })),
    onSettled: () => { sending.current = false; },
    onSuccess: (res) => { qc.setQueryData(eventKey(res.event.id), res.event); changed(); router.back(); },
    onError: (err) => { const now = conflictOf(err); if (now) { setTheirs(now); setRev(now.rev); } },
  });
  const problem = formProblem(f, !!only);
  const send = (useRev: number) => {
    setTried(true);
    if (problem || sending.current) return;
    sending.current = true;
    save.mutate(useRev);
  };
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const several = f.several && !f.repeat && !only;
  const modes = ([['all', 'Everyone'], ['teams', wide ? 'Teams' : 'My team'], ['people', 'Chosen people']] as [AudienceMode, string][]).filter(([m]) => wide || m !== 'all');
  const hr = (what: string) => router.replace(`/calendar/hr?add=${what}&day=${f.day || day}` as Href);

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: only ? 'Change one date' : existing ? 'Change event' : 'Add to the calendar' }} />
      {theirs ? (
        <Card style={{ gap: spacing.md }}>
          <Note>{theirs.cancelled ? 'Someone cancelled this event while you had it open.' : `Someone else changed this while you had it open. It is now “${theirs.title}”. Your changes are not saved yet.`}</Note>
          {theirs.cancelled ? null : <Button label="Save mine" onPress={() => { setTheirs(null); send(rev); }} />}
          <Button label={theirs.cancelled ? 'Close' : 'Keep theirs'} onPress={() => { qc.setQueryData(eventKey(theirs.id), theirs); changed(); router.back(); }} />
        </Card>
      ) : null}
      {only ? <Note tone="info">{`You are changing ${formatDay(only.day)} only. The other dates stay as they are.`}</Note> : (
        <Card style={{ gap: spacing.md }}>
          {!existing && you.hr ? <Picks><Pick label="Meeting or event" on onPress={() => {}} /><Pick label="Holiday" on={false} onPress={() => hr('holiday')} /><Pick label="Work from home" on={false} onPress={() => hr('home')} /></Picks> : null}
          <Field label="Title" value={f.title} onChangeText={(title) => set({ title })} maxLength={120} placeholder="e.g. Monthly review" />
          {you.canAdd.length > 1 ? (
            <View style={{ gap: 4 }}>
              <T kind="small">Type</T>
              <Picks>{you.canAdd.map((k) => <Pick key={k} label={LAYERS[k].one} icon={LAYERS[k].icon} tint={LAYERS[k].main} on={f.kind === k} onPress={() => setF((was) => withKind(was, k, you))} />)}</Picks>
            </View>
          ) : null}
          {f.kind === 'hr_event' ? <T kind="small">People on it do not see who else was invited.</T> : f.kind === 'deadline' ? <T kind="small">Shows on the day. It is not a task, so nobody is marked late.</T> : null}
        </Card>
      )}

      <Card style={{ gap: spacing.md }}>
        <DateField label={several ? 'First day' : 'Date'} value={f.day} onChange={(v) => set({ day: v, ...(f.endDay < v ? { endDay: v } : {}) })} />
        {several ? <DateField label="Last day" value={f.endDay} min={f.day} onChange={(endDay) => set({ endDay })} /> : null}
        {f.allDay ? null : (
          <>
            <DateField label="Start time" mode="time" value={f.startTime} onChange={(startTime) => set({ startTime })} />
            <DateField label={several ? 'End time' : 'End time (optional)'} mode="time" value={f.endTime} onChange={(endTime) => set({ endTime })} />
          </>
        )}
        <Picks>
          <Pick box label="All day" on={f.allDay} onPress={() => set({ allDay: !f.allDay })} />
          {!only && !f.repeat ? <Pick box label="Several days" on={f.several} onPress={() => set({ several: !f.several })} /> : null}
          {!f.allDay && !several && f.endTime ? <Pick label="No end time" on={false} onPress={() => set({ endTime: '' })} /> : null}
        </Picks>
        {!only && !f.several ? <OptionField label="Repeat" value={f.repeat} options={REPEATS} onChange={(repeat) => set({ repeat })} /> : null}
        {!only && f.repeat ? (
          <>
            <DateField label="Until (optional)" value={f.repeatUntil} min={f.day} onChange={(repeatUntil) => set({ repeatUntil })} />
            {f.repeatUntil ? <Picks><Pick label="No end date" on={false} onPress={() => set({ repeatUntil: '' })} /></Picks> : null}
          </>
        ) : null}
      </Card>

      {only ? null : (
        <Card style={{ gap: spacing.md }}>
          <T kind="small">Who is it for?</T>
          <Picks>{modes.map(([m, label]) => <Pick key={m} label={label} on={f.mode === m} onPress={() => set({ mode: m, ...(m === 'teams' && !wide ? { teams: [you.team] } : {}) })} />)}</Picks>
          {f.mode !== 'all' && picks.isError ? <View style={{ gap: spacing.sm }}><Note tone="bad">Could not load the staff list.</Note><Button label="Try again" onPress={() => void picks.refetch()} /></View> : null}
          {f.mode === 'teams' && wide ? <Picks>{(picks.data?.teams ?? []).map((t) => <Pick key={t.key} box label={t.label} on={f.teams.includes(t.key)} onPress={() => set({ teams: flip(f.teams, t.key) })} />)}</Picks> : null}
          {f.mode === 'people' ? (
            <>
              {people.length > 8 ? <Field label="Find a name" value={find} onChangeText={setFind} autoCorrect={false} /> : null}
              {picks.isPending ? <T kind="small">Loading names…</T> : null}
              <Picks>{shown.map((x) => <Pick key={x.id} box label={x.id === you.id ? `${x.name} (me)` : x.name} on={f.people.includes(x.id)} onPress={() => set({ people: flip(f.people, x.id) })} />)}</Picks>
              {!picks.isPending && !shown.length ? <T kind="small">No one by that name.</T> : null}
            </>
          ) : null}
          <OptionField label="Reminder" value={f.reminderMin} options={REMINDERS} onChange={(reminderMin) => set({ reminderMin })} />
          {f.allDay && f.reminderMin !== null ? <T kind="small">An all-day event counts from 10 am.</T> : null}
          <Field label="Details (optional)" value={f.description} onChangeText={(description) => set({ description })} multiline maxLength={2000} />
        </Card>
      )}
      {clash && (clash.holidays.length || clash.away.length) ? (
        <Note>{[...clash.holidays.map((h) => `${formatDay(h.day)} is a holiday: ${h.name}.`), clash.away.length ? `Away then: ${clash.away.slice(0, 6).join(', ')}${clash.away.length > 6 ? ` and ${clash.away.length - 6} more` : ''}.` : '', 'You can still save.'].filter(Boolean).join(' ')}</Note>
      ) : null}
      {tried && problem ? <Note tone="bad">{problem}</Note> : save.isError && !conflictOf(save.error) ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Save" variant="primary" loading={save.isPending} disabled={!!theirs} onPress={() => send(rev)} />
    </Screen>
  );
}
