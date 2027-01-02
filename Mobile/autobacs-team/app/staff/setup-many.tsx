/** HR: one attendance setting for several people at once: shift, work sites, or how they clock in. */
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { api, controlApi, errorMessage, type AttendanceSetup, type AttendanceSetupResult } from '../../src/api';
import { OptionField } from '../../src/calendar/OptionField';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import { istDate } from '../../src/lib/dates';
import { useAttendanceChoices } from '../../src/staff/choices';
import { HrGate, TeamPicks } from '../../src/staff/Gate';
import { CLOCK_LABEL, dateWithYear, shiftLabel, type ClockMode } from '../../src/staff/profile';
import { useSend } from '../../src/staff/useSend';
import { spacing } from '../../src/theme';
import { Button, Card, EmptyState, ErrorState, Field, Screen, SkeletonList, T } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { ShowMore } from '../../src/ui/ShowMore';

type What = 'shift' | 'sites' | 'clock';
const WHAT: { value: What; label: string }[] = [{ value: 'shift', label: 'Shift' }, { value: 'sites', label: 'Work sites' }, { value: 'clock', label: 'How they clock in' }];
/** The server's limit for one save. */
const MAX_PEOPLE = 100;

export default function SetupManyScreen() {
  return <HrGate><SetupMany /></HrGate>;
}

function SetupMany() {
  const choices = useAttendanceChoices();
  const qc = useQueryClient();
  const [team, setTeam] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [f, setF] = useState({ what: 'shift' as What, shift: '', from: istDate(), sites: [] as string[], clock: 'sites' as ClockMode, reason: '' });
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<AttendanceSetupResult | null>(null);
  const set = (patch: Partial<typeof f>) => { setResult(null); setF((was) => ({ ...was, ...patch })); };
  const people = useInfiniteQuery({
    queryKey: ['staff', 'list', '', team, 'current'],
    queryFn: ({ pageParam }) => api.staffList({ q: '', team, status: 'current' }, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  const rows = people.data?.pages.flatMap((p) => p.items) ?? [];
  const save = useSend((setup: AttendanceSetup) => controlApi.setupMany(ids, setup, f.reason.trim()), {
    // Anyone it could not save for stays ticked, to try again.
    success: (out) => { setResult(out); setIds(out.failed.map((x) => x.id)); void qc.invalidateQueries({ queryKey: ['staff'] }); },
  });
  const submit = () => {
    const p = !ids.length ? 'Tick the people first.' : ids.length > MAX_PEOPLE ? `At most ${MAX_PEOPLE} people at a time.` : '';
    setProblem(p);
    if (p) return;
    save.send(f.what === 'shift' ? { shift: f.shift || null, shiftFrom: f.from } : f.what === 'sites' ? { workSites: f.sites } : { manualAttendance: f.clock === 'hr', anywhereAllowed: f.clock === 'anywhere' });
  };
  return (
    <Screen edges={['bottom']}>
      <Card style={{ gap: spacing.md }}>
        <OptionField label="Setting" value={f.what} options={WHAT} onChange={(what) => set({ what })} />
        {choices.failed ? <Note tone="bad">Could not load the shifts and sites. Close this and try again.</Note> : null}
        {f.what === 'shift' ? (
          <>
            <OptionField label="Shift" value={f.shift} options={[{ value: '', label: 'The usual shift' }, ...choices.shifts.filter((s) => s.active).map((s) => ({ value: s.id, label: shiftLabel(s) }))]} onChange={(shift) => set({ shift })} />
            <DateField label="First day" value={f.from} show={dateWithYear} onChange={(from) => set({ from })} />
            {f.from < istDate() ? <Note>The first day is in the past: late marks since then are worked out again with the new times.</Note> : null}
          </>
        ) : f.what === 'sites' ? (
          <>
            <T kind="small">Work sites (none ticked = any active site)</T>
            <Picks>{choices.sites.filter((s) => s.active).map((s) => <Pick key={s.id} box label={s.name} on={f.sites.includes(s.id)} onPress={() => set({ sites: f.sites.includes(s.id) ? f.sites.filter((x) => x !== s.id) : [...f.sites, s.id] })} />)}</Picks>
          </>
        ) : (
          <OptionField label="How they clock in" value={f.clock} options={(Object.keys(CLOCK_LABEL) as ClockMode[]).map((value) => ({ value, label: CLOCK_LABEL[value] }))} onChange={(clock) => set({ clock })} />
        )}
        <Field label="Why (optional)" value={f.reason} onChangeText={(reason) => set({ reason })} maxLength={400} />
      </Card>
      <T kind="h2">{`People: ${ids.length} ticked`}</T>
      <TeamPicks value={team} onChange={setTeam} />
      {people.isPending ? <SkeletonList rows={4} /> : !people.data ? <ErrorState message={errorMessage(people.error)} onRetry={() => void people.refetch()} /> : rows.length ? (
        <Picks>{rows.map((p) => <Pick key={p.id} box label={p.name} on={ids.includes(p.id)} onPress={() => { setResult(null); setIds(ids.includes(p.id) ? ids.filter((x) => x !== p.id) : [...ids, p.id]); }} />)}</Picks>
      ) : <Card><EmptyState icon="people-outline" title="No one found" message="Try another team." /></Card>}
      <ShowMore q={people} />
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      {result ? <Note tone="info">{`${result.saved.length} saved.`}</Note> : null}
      {result?.failed.map((x) => <Note key={x.id} tone="bad">{`${x.name || 'Someone'}: ${x.message}`}</Note>)}
      <Button label={`Save for ${ids.length}`} variant="primary" loading={save.busy} disabled={choices.failed} onPress={submit} />
    </Screen>
  );
}
