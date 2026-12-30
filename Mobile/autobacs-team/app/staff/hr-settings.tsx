/** HR: payday, face and GPS limits, reminders, phone alarms and breaks. The website's "HR settings". */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, hrSetupApi } from '../../src/api';
import type { HrSettings, HrSettingsInput } from '../../src/api/hrSetup';
import { Note } from '../../src/calendar/ui';
import { HrGate } from '../../src/staff/Gate';
import { ALARM_NUMBERS, ALARM_SWITCHES, GENERAL_NUMBERS, GENERAL_SWITCHES, settingsForm, settingsInput, type SettingsForm } from '../../src/staff/hrSettings';
import { NumberRule, SwitchRule } from '../../src/staff/RuleFields';
import { useSaveNote, type SaveNotes } from '../../src/staff/settingsChanged';
import { useSend } from '../../src/staff/useSend';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Screen, SkeletonList, T } from '../../src/ui';

export default function HrSettingsScreen() {
  return <HrGate><Settings /></HrGate>;
}

function Settings() {
  const q = useQuery({ queryKey: ['hr-setup', 'settings'], queryFn: () => hrSetupApi.settings() });
  const notes = useSaveNote();
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {q.isPending ? <SkeletonList rows={8} /> : !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        // Drawn afresh on a new version, so it always shows what the server now holds.
        <Form key={q.data.rev} settings={q.data} notes={notes} />
      )}
      {notes.note ? <Note tone={notes.note.ok ? 'info' : 'bad'}>{notes.note.text}</Note> : null}
      <T kind="caption">PF, ESI and professional-tax rates are set with the accountant and are not changed here.</T>
    </Screen>
  );
}

function Form({ settings, notes }: { settings: HrSettings; notes: SaveNotes }) {
  const [f, setF] = useState(() => settingsForm(settings));
  const [problem, setProblem] = useState('');
  const save = useSend((input: HrSettingsInput) => hrSetupApi.saveSettings(settings.rev, input), notes.answers('settings'));
  const set = (patch: Partial<SettingsForm>) => { notes.clear(); setF((was) => ({ ...was, ...patch })); };
  const submit = () => {
    const out = settingsInput(f, settings);
    setProblem('problem' in out ? out.problem : '');
    notes.clear();
    if ('input' in out) save.send(out.input);
  };
  return (
    <>
      <Card style={{ gap: spacing.md }}>
        {GENERAL_NUMBERS.map((n) => <NumberRule key={n.key} label={n.label} value={f[n.key]} onChange={(v) => set({ [n.key]: v })} />)}
      </Card>
      <Card style={{ gap: spacing.md }}>
        {GENERAL_SWITCHES.map((s) => <SwitchRule key={s.key} label={s.label} hint={s.hint} on={f[s.key]} onChange={(on) => set({ [s.key]: on })} />)}
      </Card>
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">Phone alarms</T>
        <T kind="small">The phone rings for at least 10 seconds with vibration, even on silent, and asks for a reason. The answers are on Alarm answers.</T>
        {ALARM_SWITCHES.map((s) => <SwitchRule key={s.key} label={s.label} hint={s.hint} on={f[s.key]} onChange={(on) => set({ [s.key]: on })} />)}
        {ALARM_NUMBERS.map((n) => <NumberRule key={n.key} label={n.label} value={f[n.key]} onChange={(v) => set({ [n.key]: v })} />)}
      </Card>
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Button label="Save settings" variant="primary" loading={save.busy} onPress={submit} />
    </>
  );
}
