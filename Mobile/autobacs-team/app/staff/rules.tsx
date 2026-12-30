/** HR: when a day is late, half or absent (per shift), and what marks do to a month (everyone). */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, hrSetupApi } from '../../src/api';
import type { HrSettings, HrSettingsInput, ShiftRulesInput, ShiftSetup } from '../../src/api/hrSetup';
import { Note, Picks } from '../../src/calendar/ui';
import { formatClock } from '../../src/lib/dates';
import { HrGate } from '../../src/staff/Gate';
import { MONTH_RULES, monthExamples, monthForm, monthInput, SHIFT_RULES, shiftExamples, shiftForm, shiftInput } from '../../src/staff/hrSettings';
import { NumberRule } from '../../src/staff/RuleFields';
import { useSaveNote, type SaveNotes } from '../../src/staff/settingsChanged';
import { useSend } from '../../src/staff/useSend';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, SkeletonList, T } from '../../src/ui';

export default function RulesScreen() {
  return <HrGate><Rules /></HrGate>;
}

function Rules() {
  const shifts = useQuery({ queryKey: ['hr-setup', 'shifts'], queryFn: () => hrSetupApi.shifts() });
  const settings = useQuery({ queryKey: ['hr-setup', 'settings'], queryFn: () => hrSetupApi.settings() });
  // Kept here: a form is drawn afresh after each save, with what the server then holds.
  const notes = useSaveNote();
  return (
    <Screen edges={['bottom']} onRefresh={() => Promise.all([shifts.refetch(), settings.refetch()])}>
      <T kind="small">Changes apply to days and months not yet locked. Every change is logged.</T>
      <T kind="h2">Day rules (per shift)</T>
      <T kind="small">Late or leaving early gives 1 mark. A day too short to count is a half day or absent instead.</T>
      {shifts.isPending ? <SkeletonList rows={4} /> : !shifts.data ? <ErrorState message={errorMessage(shifts.error)} onRetry={() => void shifts.refetch()} /> : !shifts.data.length ? (
        <Card><T kind="small">No shifts yet. Until one is added, the default rules apply: 10 min grace, half day under 4 h 30 min.</T></Card>
      ) : shifts.data.map((s) => (
        <View key={s.id} style={{ gap: spacing.sm }}>
          <ShiftCard key={s.rev} shift={s} notes={notes} />
          <Answer at={s.id} notes={notes} />
        </View>
      ))}
      <T kind="h2">Month rules (everyone)</T>
      <T kind="small">Counted over the payroll month. Payroll works out the rupees; each payslip line shows the count behind it.</T>
      {settings.isPending ? <SkeletonList rows={4} /> : !settings.data ? <ErrorState message={errorMessage(settings.error)} onRetry={() => void settings.refetch()} /> : (
        <>
          <MonthCard key={settings.data.rev} settings={settings.data} notes={notes} />
          <Answer at="month" notes={notes} />
        </>
      )}
    </Screen>
  );
}

const Answer = ({ at, notes }: { at: string; notes: SaveNotes }) => (notes.note?.at === at ? <Note tone={notes.note.ok ? 'info' : 'bad'}>{notes.note.text}</Note> : null);

function ShiftCard({ shift, notes }: { shift: ShiftSetup; notes: SaveNotes }) {
  const [f, setF] = useState(() => shiftForm(shift));
  const [problem, setProblem] = useState('');
  const save = useSend((input: ShiftRulesInput) => hrSetupApi.saveShift(shift.id, shift.rev, input), notes.answers(shift.id));
  const examples = shiftExamples(f, shift);
  const submit = () => {
    const out = shiftInput(f, shift);
    setProblem('problem' in out ? out.problem : '');
    notes.clear();
    if ('input' in out) save.send(out.input);
  };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="bodyBold">{`${shift.name} · ${formatClock(shift.start)} to ${formatClock(shift.end)}`}</T>
      {shift.isDefault || !shift.active ? <Picks>{shift.isDefault ? <Chip label="Default" tone="info" /> : null}{shift.active ? null : <Chip label="Off" />}</Picks> : null}
      {SHIFT_RULES.map((r) => <NumberRule key={r.key} label={r.label} value={f[r.key]} hint={examples[r.key]} onChange={(v) => { notes.clear(); setF((was) => ({ ...was, [r.key]: v })); }} />)}
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Button label="Save shift rules" variant="primary" loading={save.busy} onPress={submit} />
    </Card>
  );
}

function MonthCard({ settings, notes }: { settings: HrSettings; notes: SaveNotes }) {
  const [f, setF] = useState(() => monthForm(settings));
  const [problem, setProblem] = useState('');
  const save = useSend((input: HrSettingsInput) => hrSetupApi.saveSettings(settings.rev, input), notes.answers('month'));
  const examples = monthExamples(f);
  const submit = () => {
    const out = monthInput(f, settings);
    setProblem('problem' in out ? out.problem : '');
    notes.clear();
    if ('input' in out) save.send(out.input);
  };
  return (
    <Card style={{ gap: spacing.md }}>
      {MONTH_RULES.map((r) => <NumberRule key={r.key} label={r.label} value={f[r.key]} hint={examples[r.key]} onChange={(v) => { notes.clear(); setF((was) => ({ ...was, [r.key]: v })); }} />)}
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Button label="Save month rules" variant="primary" loading={save.busy} onPress={submit} />
    </Card>
  );
}
