/**
 * HR and admin: add a holiday or home days, change or remove a holiday, move one month's salary
 * date. The same HR records as the website; the server refuses anyone else.
 */
import { useRef, useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, calendarApi, errorMessage, type StaffRow } from '../../src/api';
import type { HomeDaysResult, HolidaySaved } from '../../src/api/calendar';
import { useCalendarChanged } from '../../src/calendar/hooks';
import type { HrItem } from '../../src/calendar/model';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import { newClientId } from '../../src/lib/device';
import { formatDay, formatMonth, isRealDate, istDate } from '../../src/lib/dates';
import { DateField } from '../../src/ui/DateField';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';

function readItem(raw: unknown): HrItem | null {
  try { const i = JSON.parse(String(raw)) as HrItem; return i?.kind === 'hr' && isRealDate(i.day) ? i : null; } catch { return null; }
}

export default function CalendarHrScreen() {
  const p = useLocalSearchParams<{ add?: string; day?: string; item?: string }>();
  const item = p.item ? readItem(p.item) : null;
  const day = p.day && isRealDate(p.day) ? p.day : istDate();
  const title = item?.category === 'salary' ? 'Salary date' : p.add === 'home' ? 'Work from home' : item ? 'Change holiday' : 'Add a holiday';
  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title }} />
      {item?.category === 'salary' ? <SalaryForm item={item} /> : p.add === 'home' ? <HomeForm day={day} /> : <HolidayForm day={item?.day ?? day} existing={item?.category === 'holiday' ? item : undefined} />}
    </Screen>
  );
}

function HolidayForm({ day, existing }: { day: string; existing?: HrItem }) {
  const [date, setDate] = useState(day);
  const [name, setName] = useState(existing?.title ?? '');
  const [optional, setOptional] = useState(!!existing?.optional);
  const [removing, setRemoving] = useState(false);
  const [tried, setTried] = useState(false);
  const [onLeave, setOnLeave] = useState<string[] | null>(null);
  const changed = useCalendarChanged();
  const sites = existing?.sites ?? [];
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (): Promise<HolidaySaved> => {
      const input = { date, name: name.trim(), optional, sites };
      return existing ? calendarApi.changeHoliday(existing.id, existing.updatedAt ?? '', input) : calendarApi.addHoliday(input);
    },
    onSuccess: (out) => { changed(); if (out.onLeave?.length) setOnLeave(out.onLeave.map((x) => x.name)); else router.back(); },
  });
  const remove = useMutation({ meta: { haptic: true }, mutationFn: () => calendarApi.removeHoliday(existing!.id), onSuccess: () => { changed(); router.back(); } });
  const busy = save.isPending || remove.isPending;
  if (onLeave) {
    return (
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">Saved</T>
        <Note>{`${onLeave.join(', ')} already had approved leave on this day. Their leave count has not changed. To give the day back, open their page in the HR panel.`}</Note>
        <Button label="Done" variant="primary" onPress={() => router.back()} />
      </Card>
    );
  }
  const error = save.error ?? remove.error;
  return (
    <Card style={{ gap: spacing.md }}>
      <DateField label="Date" value={date} onChange={setDate} />
      <Field label="Name" value={name} onChangeText={setName} maxLength={80} placeholder="e.g. Republic Day" />
      <Picks><Pick box label="Optional (the office stays open)" on={optional} onPress={() => setOptional(!optional)} /></Picks>
      <T kind="small">{sites.length ? 'Only for some work sites. Change the sites in the HR panel.' : 'For every work site.'}</T>
      {tried && !name.trim() ? <Note tone="bad">Write the name of the holiday.</Note> : error ? <Note tone="bad">{errorMessage(error)}</Note> : null}
      <Button label="Save" variant="primary" loading={save.isPending} disabled={busy} onPress={() => { setTried(true); if (name.trim() && !busy) save.mutate(); }} />
      {!existing ? null : removing ? (
        <>
          <Note>{`Remove this holiday? The day becomes a working day again${existing.day < istDate() ? ', and people who did not work may show as absent' : ''}.`}</Note>
          <Button label="Yes, remove" variant="danger" loading={remove.isPending} disabled={busy} onPress={() => remove.mutate()} />
          <Button label="No" onPress={() => setRemoving(false)} />
        </>
      ) : <Button label="Remove" variant="danger" onPress={() => setRemoving(true)} />}
    </Card>
  );
}

function SalaryForm({ item }: { item: HrItem }) {
  const [date, setDate] = useState(item.day);
  const changed = useCalendarChanged();
  const save = useMutation({ meta: { haptic: true }, mutationFn: (next: string | null) => calendarApi.setSalaryDate(item.id, next, item.day), onSuccess: () => { changed(); router.back(); } });
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="h2">{/^\d{4}-\d{2}$/.test(item.id) ? formatMonth(item.id) : 'This month'}</T>
      <DateField label="Salary date" value={date} onChange={setDate} />
      <T kind="small">Only this month changes. Everyone gets a message with the new date, never an amount.</T>
      {save.isError ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Save" variant="primary" loading={save.isPending} disabled={save.isPending} onPress={() => save.mutate(date)} />
      {item.chosen ? <Button label={`Use the usual date${item.usual ? ` (${formatDay(item.usual)})` : ''}`} disabled={save.isPending} onPress={() => save.mutate(null)} /> : null}
    </Card>
  );
}

const MAX_PAGES = 12;
async function everyone(): Promise<StaffRow[]> {
  const out: StaffRow[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const page = await api.staffList({}, cursor);
    out.push(...page.items);
    if (!page.nextCursor) return out;
    cursor = page.nextCursor;
  }
  // Never let "Everyone" quietly mean "some of them".
  throw new Error('There are too many people to list here. Use the HR panel.');
}
const names = (list: { name: string }[]) => list.map((x) => x.name).join(', ');

/** HR adding a home day is the approval; nobody needs to ask. */
function HomeForm({ day }: { day: string }) {
  const [batchId, setBatchId] = useState(newClientId);
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [tried, setTried] = useState(false);
  const [result, setResult] = useState<HomeDaysResult | null>(null);
  const staff = useQuery({ queryKey: ['staff-pick-all'], queryFn: everyone, staleTime: 5 * 60_000, retry: false });
  const changed = useCalendarChanged();
  const sending = useRef(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => calendarApi.addHomeDays({ batchId, employeeIds: picked, from, to, reason: reason.trim() }),
    onSettled: () => { sending.current = false; },
    onSuccess: (res) => { changed(); if (res.skipped.length || res.waiting.length) setResult(res); else router.back(); },
  });
  // Another day, reason or person is another request; the same one again is a retry.
  const edit = (fn: () => void) => { fn(); setBatchId(newClientId()); };
  const people = staff.data ?? [];
  const all = people.length > 0 && picked.length === people.length;
  const shown = people.filter((x) => picked.includes(x.id) || x.name.toLowerCase().includes(find.trim().toLowerCase()));
  const problem = to < from ? 'The last day must be on or after the first day.' : !reason.trim() ? 'Write a short reason.' : !picked.length ? 'Pick at least one person.' : '';
  if (result) {
    return (
      <Card style={{ gap: spacing.md }}>
        {result.added.length ? <T>Saved for {String(result.added.length)} {result.added.length === 1 ? 'person' : 'people'}.</T> : null}
        {result.waiting.length ? <Note>{`Waiting for another HR person to approve: ${names(result.waiting)}.`}</Note> : null}
        {result.skipped.length ? <Note>{`Not added: ${result.skipped.map((x) => `${x.name}${x.why ? ` (${x.why})` : ''}`).join(', ')}`}</Note> : null}
        <Button label="Done" variant="primary" onPress={() => router.back()} />
      </Card>
    );
  }
  return (
    <Card style={{ gap: spacing.md }}>
      <DateField label="First day" value={from} onChange={(v) => edit(() => { setFrom(v); if (to < v) setTo(v); })} />
      <DateField label="Last day" value={to} min={from} onChange={(v) => edit(() => setTo(v))} />
      <T kind="small">Sundays and holidays in between are left out.</T>
      <Field label="Reason" value={reason} onChangeText={(v) => edit(() => setReason(v))} maxLength={300} placeholder="e.g. Office painting" />
      <T kind="small">Who ({String(picked.length)} picked)</T>
      {staff.isError ? <ErrorState message={errorMessage(staff.error)} onRetry={() => void staff.refetch()} /> : staff.isPending ? <T kind="small">Loading names…</T> : (
        <>
          {people.length > 8 ? <Field label="Find a name" value={find} onChangeText={setFind} autoCorrect={false} /> : null}
          <Picks>
            <Pick box label="Everyone" on={all} onPress={() => edit(() => setPicked(all ? [] : people.map((x) => x.id)))} />
            {shown.map((x) => <Pick key={x.id} box label={x.name} on={picked.includes(x.id)} onPress={() => edit(() => setPicked(picked.includes(x.id) ? picked.filter((y) => y !== x.id) : [...picked, x.id]))} />)}
          </Picks>
        </>
      )}
      {tried && problem ? <Note tone="bad">{problem}</Note> : save.isError ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Save" variant="primary" loading={save.isPending} onPress={() => { setTried(true); if (!problem && !sending.current) { sending.current = true; save.mutate(); } }} />
    </Card>
  );
}
