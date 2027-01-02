/** Add a shift, or change its name, times and weekly off. New times count from today; earlier days keep theirs. */
import { useState } from 'react';
import { errorMessage, hrSetupApi } from '../api';
import type { ShiftSetup } from '../api/hrSetup';
import { Note, Pick, Picks } from '../calendar/ui';
import { spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { useSettingsChanged } from './settingsChanged';
import { useSend } from './useSend';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ShiftForm({ before, onClose }: { before?: ShiftSetup; onClose: (savedName: string) => void }) {
  const [f, setF] = useState({ name: before?.name ?? '', start: before?.start ?? '', end: before?.end ?? '', weeklyOff: before?.weeklyOff ?? [0], active: before?.active ?? true });
  const [problem, setProblem] = useState('');
  const changed = useSettingsChanged();
  const save = useSend(() => {
    const { active, ...rest } = { ...f, name: f.name.trim() };
    return before ? hrSetupApi.saveShift(before.id, before.rev, { ...rest, active }) : hrSetupApi.createShift(rest);
  }, { success: (s) => { changed(); onClose(s.name); }, error: changed });
  const submit = () => {
    const p = f.name.trim() && f.start && f.end ? '' : 'Give the shift a name, a start and an end.';
    setProblem(p);
    if (!p) save.send();
  };
  const off = (day: number) => (f.weeklyOff.includes(day) ? f.weeklyOff.filter((d) => d !== day) : [...f.weeklyOff, day].sort());
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="h2">{before ? `Change ${before.name}` : 'Add a shift'}</T>
      <Field label="Name" value={f.name} onChangeText={(name) => setF({ ...f, name })} maxLength={60} placeholder="For example: Early shift" />
      <DateField label="Starts" mode="time" value={f.start} onChange={(start) => setF({ ...f, start })} />
      <DateField label="Ends" mode="time" value={f.end} onChange={(end) => setF({ ...f, end })} />
      <T kind="small">Weekly off</T>
      <Picks>{DAYS.map((d, i) => <Pick key={d} box label={d} on={f.weeklyOff.includes(i)} onPress={() => setF({ ...f, weeklyOff: off(i) })} />)}</Picks>
      {before && !before.isDefault ? <Picks><Pick box label="Can be given to people" on={f.active} onPress={() => setF({ ...f, active: !f.active })} /></Picks> : null}
      {before ? <T kind="caption">New times count from today for everyone on this shift. Earlier days keep the old times.</T> : null}
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Save shift" variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => onClose('')} />
    </Card>
  );
}
