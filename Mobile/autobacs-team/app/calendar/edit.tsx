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
  clashAsk, dateOf, firstTime, formBody, formOf, formProblem, kindsOf, LAYERS, modesOf, newForm, picksAnyone, reachesAll, REMINDERS, withCalendar, withKind,
  type AudienceMode, type CompanyEvent, type EventForm, type SharedCalendar, type You,
} from '../../src/calendar/model';
import { OptionField } from '../../src/calendar/OptionField';
import { repeatChoices, repeatForDay } from '../../src/calendar/repeat';
import { FreeTimes } from '../../src/calendar/FreeTimes';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import { DateField } from '../../src/ui/DateField';
import { useOfficeHours } from '../../src/hooks/useOfficeHours';
import { newClientId } from '../../src/lib/device';
import { clockText, hoursOn } from '../../src/lib/officeHours';
import { formatDay, isRealDate, istDate } from '../../src/lib/dates';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, SkeletonList, T } from '../../src/ui';

export default function CalendarEditScreen() {
  const p = useLocalSearchParams<{ id?: string; on?: string; following?: string; day?: string }>();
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
  const later = !!only && p.following === '1';
  return <Form key={p.id ?? 'new'} you={me.data.you} calendars={me.data.calendars ?? []} later={later ? only : undefined} day={day} today={today} existing={p.id ? event.data : undefined} only={later ? undefined : only} />;
}

type Only = { onDay: string; day: string; endDay: string; time: string | null; endTime: string | null };
/** `later` = this date and every later one. */
function Form({ you, calendars, day, today, existing, only, later }: { you: You; calendars: SharedCalendar[]; day: string; today: string; existing?: CompanyEvent; only?: Only; later?: Only }) {
  // One id per form: a double tap, or a retry after a lost answer, makes one event.
  const [clientId] = useState(newClientId);
  const [rev, setRev] = useState(existing?.rev ?? 0);
  const [theirs, setTheirs] = useState<CompanyEvent | null>(null);
  const hours = useOfficeHours();
  const [hourNow] = useState(() => new Date(Date.now() + 330 * 60_000).getUTCHours());
  const usual = firstTime(day, today, hourNow, hoursOn(hours, day)?.start);
  const [f, setF] = useState<EventForm>(() => (existing ? formOf(existing, later ?? only, !!later, hoursOn(hours, (later ?? only ?? existing).day)?.start) : newForm(you, day, usual)));
  // The office hours can arrive after the form: a time nobody has touched follows them.
  const [offered, setOffered] = useState(usual);
  if (offered !== usual) {
    setOffered(usual);
    if (!existing && f.startTime === offered) setF({ ...f, startTime: usual });
  }
  const opens = hoursOn(hours, f.day)?.start;
  const [tried, setTried] = useState(false);
  const [find, setFind] = useState('');
  const set = (change: Partial<EventForm>) => setF((was) => ({ ...was, ...change }));
  const qc = useQueryClient();
  const changed = useCalendarChanged();
  const picks = usePickList();
  const wide = reachesAll(you, f.kind);
  const anyone = picksAnyone(you, f.kind);
  const mayAdd = kindsOf(you);
  const people = useMemo(() => {
    const list = (picks.data?.people ?? []).filter((x) => anyone || x.team === you.team);
    const known = new Set(list.map((x) => x.id));
    return [...list, ...(existing?.audience.people ?? []).filter((x) => !known.has(x.id))];
  }, [picks.data, anyone, you.team, existing]);
  const shown = people.filter((x) => f.people.includes(x.id) || x.name.toLowerCase().includes(find.trim().toLowerCase()));
  const clash = useClashes(clashAsk(f, !!only)).data;

  const sending = useRef(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (useRev: number) => (existing ? calendarApi.update(existing.id, { rev: useRev, ...formBody(f, only?.onDay, true), ...(later ? { onDay: later.onDay, following: true } : {}) }) : calendarApi.create({ clientId, ...formBody(f) })),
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
  const personal = f.kind === 'personal';
  const calendar = calendars.find((c) => c.id === f.calendar);
  const addTo = existing ? [] : calendars.filter((c) => c.can.add);
  // Private and shared do not turn into each other, and an event stays in its calendar.
  const kinds = f.calendar ? calendar?.kinds ?? [] : existing ? (personal ? [] : mayAdd.filter((k) => k !== 'personal')) : mayAdd;
  const free = clashAsk(f, !!only);
  const several = f.several && !f.repeat && !only;
  const modes = ([['all', 'Everyone'], ['teams', wide ? 'Teams' : 'My team'], ['people', 'Chosen people']] as [AudienceMode, string][]).filter(([m]) => modesOf(you, f.kind).includes(m));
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
          {later ? <Note tone="info">{`You are changing ${formatDay(later.onDay)} and every later date. Earlier dates stay as they are.`}</Note> : null}
          <Field label="Title" value={f.title} onChangeText={(title) => set({ title })} maxLength={120} placeholder="e.g. Monthly review" />
          {addTo.length ? <OptionField label="Calendar" value={f.calendar} options={[{ value: '', label: mayAdd.length > 1 ? 'No shared calendar' : 'My own calendar' }, ...addTo.map((c) => ({ value: c.id, label: c.name }))]} onChange={(id) => setF((was) => withCalendar(was, id, calendars, you))} /> : null}
          {calendar ? <T kind="small">In “{calendar.name}”. Seen by: {calendar.label}.</T> : null}
          {kinds.length > 1 ? (
            <View style={{ gap: 4 }}>
              <T kind="small">Type</T>
              <Picks>{kinds.map((k) => <Pick key={k} label={LAYERS[k].one} icon={LAYERS[k].icon} tint={LAYERS[k].main} on={f.kind === k} onPress={() => setF((was) => withKind(was, k, you, picks.data?.people.filter((x) => x.team === you.team).map((x) => x.id)))} />)}</Picks>
            </View>
          ) : null}
          {f.kind === 'hr_event' ? <T kind="small">People on it do not see who else was invited.</T> : f.kind === 'deadline' ? <T kind="small">Shows on the day. It is not a task, so nobody is marked late.</T> : personal ? <T kind="small">Only you see it. Not your team, not HR, not an admin.</T> : null}
        </Card>
      )}

      <Card style={{ gap: spacing.md }}>
        <DateField label={several ? 'First day' : 'Date'} value={f.day} onChange={(v) => set({ day: v, repeat: repeatForDay(f.repeat, v), ...(f.endDay < v ? { endDay: v } : {}) })} />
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
        {!only && !f.several ? <OptionField label="Repeat" value={f.repeat} options={repeatChoices(f.day, existing)} onChange={(repeat) => set({ repeat })} /> : null}
        {!only && f.repeat ? (
          <>
            <DateField label="Until (optional)" value={f.repeatUntil} min={f.day} onChange={(repeatUntil) => set({ repeatUntil })} />
            {f.repeatUntil ? <Picks><Pick label="No end date" on={false} onPress={() => set({ repeatUntil: '' })} /></Picks> : null}
          </>
        ) : null}
      </Card>

      {only ? null : (
        <Card style={{ gap: spacing.md }}>
          {personal || f.calendar ? null : (
            <>
          <T kind="small">Who is it for?</T>
          {modes.length > 1 ? <Picks>{modes.map(([m, label]) => <Pick key={m} label={label} on={f.mode === m} onPress={() => set({ mode: m, ...(m === 'teams' && !wide ? { teams: [you.team] } : {}) })} />)}</Picks> : <T kind="small">Pick the colleagues to invite. They get a message and can answer. Admins can see it too.</T>}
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
          {free && f.mode !== 'all' && !several && f.kind !== 'deadline' && f.kind !== 'announcement' ? (
            <FreeTimes ask={free} from={f.day < today ? today : f.day} startTime={f.allDay ? '' : f.startTime} endTime={f.allDay ? '' : f.endTime} ignore={existing?.id}
              onPick={(t) => set({ day: t.day, endDay: t.day, allDay: false, startTime: t.start, endTime: t.end, repeat: repeatForDay(f.repeat, t.day) })} />
          ) : null}
            </>
          )}
          <Field label="Place or meeting link (optional)" value={f.location} onChangeText={(location) => set({ location })} maxLength={200} />
          <OptionField label="Reminder" value={f.reminderMin} options={REMINDERS} onChange={(reminderMin) => set({ reminderMin })} />
          {f.allDay && f.reminderMin !== null && opens ? <T kind="small">An all-day event counts from {clockText(opens)}.</T> : null}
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
