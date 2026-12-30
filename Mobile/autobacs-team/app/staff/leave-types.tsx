/** HR: the kinds of leave, and giving the days out. Nothing shows as changed before the server says so. */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, leaveSetupApi } from '../../src/api';
import type { GrantPeriod, LeaveTypeSetup } from '../../src/api/leaveSetup';
import { OptionField } from '../../src/calendar/OptionField';
import { Note, Pick, Picks } from '../../src/calendar/ui';
import { formatMonth, istMonth } from '../../src/lib/dates';
import { Confirm } from '../../src/staff/Confirm';
import { HrGate } from '../../src/staff/Gate';
import { ACCRUAL_LABEL, ACCRUAL_OPTIONS, grantedText, leaveTypeForm, leaveTypeInput, leaveTypeLine, STANDARD_TYPES, type LeaveTypeForm } from '../../src/staff/leaveSetup';
import { useSend } from '../../src/staff/useSend';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Li, Row, Screen, SkeletonList, T } from '../../src/ui';

export default function LeaveTypesScreen() {
  return <HrGate><LeaveTypes /></HrGate>;
}

function useTypesChanged() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: ['leave-types'] }); };
}

function LeaveTypes() {
  const q = useQuery({ queryKey: ['leave-types', 'setup'], queryFn: () => leaveSetupApi.types() });
  // The type as it was when HR opened it: if someone else saves first, the server refuses this version.
  const [form, setForm] = useState<'new' | LeaveTypeSetup | null>(null);
  const [saved, setSaved] = useState('');
  const open = (which: 'new' | LeaveTypeSetup) => { setSaved(''); setForm(which); };

  if (form) {
    const before = form === 'new' ? undefined : form;
    return (
      <Screen edges={['bottom']}>
        <TypeForm before={before} onClose={(name) => { setForm(null); setSaved(name ? `${name} saved.` : ''); }} />
      </Screen>
    );
  }
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <T kind="small">The kinds of leave staff can apply for in the app. Turn a type off instead of deleting it: past leave keeps its history.</T>
      {saved ? <Note tone="info">{saved}</Note> : null}
      {q.isPending ? <SkeletonList rows={5} /> : !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !q.data.length ? (
        <Standard onOwn={() => open('new')} />
      ) : (
        <>
          <Button label="Add leave type" icon="add" onPress={() => open('new')} />
          {q.data.map((t) => <TypeCard key={t.id} type={t} onEdit={() => open(t)} />)}
          {q.data.some((t) => t.active) ? <GiveOut /> : null}
        </>
      )}
    </Screen>
  );
}

function TypeCard({ type: t, onEdit }: { type: LeaveTypeSetup; onEdit: () => void }) {
  const [asking, setAsking] = useState(false);
  const changed = useTypesChanged();
  const flip = useSend(() => leaveSetupApi.updateType(t.id, t.rev, { active: !t.active }), { success: () => { setAsking(false); changed(); }, error: changed });
  if (asking) {
    return (
      <Confirm title={`Turn off ${t.name}?`} yes="Yes, turn it off" danger busy={flip.busy} error={flip.error} onYes={() => flip.send()} onNo={() => { flip.reset(); setAsking(false); }}>
        Staff can no longer apply for it and no more days are given out. Leave already taken stays as it is. You can turn it on again at any time.
      </Confirm>
    );
  }
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ gap: 2 }}>
        <T kind="bodyBold">{`${t.name} (${t.code})`}</T>
        <T kind="small">{leaveTypeLine(t)}</T>
      </View>
      <Picks>
        <Chip label={t.paid ? 'Paid' : 'Unpaid'} tone={t.paid ? 'ok' : 'warn'} />
        <Chip label={t.active ? 'On' : 'Off'} tone={t.active ? 'ok' : 'grey'} />
      </Picks>
      {flip.error ? <Note tone="bad">{errorMessage(flip.error)}</Note> : null}
      <Row>
        <Button label="Edit" disabled={flip.busy} onPress={onEdit} style={{ flex: 1 }} />
        <Button label={t.active ? 'Turn off' : 'Turn on'} loading={flip.busy} onPress={() => (t.active ? setAsking(true) : flip.send())} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}

const SWITCHES: { key: 'paid' | 'allowHalfDay' | 'sandwich' | 'encashable' | 'allowNegative'; label: string; hint: string; earnedToo: boolean }[] = [
  { key: 'paid', label: 'Paid leave', hint: 'Off = leave without pay. It cuts a day’s salary.', earnedToo: true },
  { key: 'allowHalfDay', label: 'Half days allowed', hint: 'Staff can take half a day.', earnedToo: true },
  { key: 'sandwich', label: 'Count weekends in between', hint: 'A Sunday or holiday between two leave days counts as leave.', earnedToo: true },
  { key: 'encashable', label: 'Can be paid out', hint: 'Unused days can be turned into money.', earnedToo: false },
  { key: 'allowNegative', label: 'Can go below zero', hint: 'Usually only for leave without pay.', earnedToo: false },
];

function TypeForm({ before, onClose }: { before?: LeaveTypeSetup; onClose: (savedName: string) => void }) {
  const [f, setF] = useState<LeaveTypeForm>(() => leaveTypeForm(before));
  const [problem, setProblem] = useState('');
  const changed = useTypesChanged();
  const set = (patch: Partial<LeaveTypeForm>) => setF((was) => ({ ...was, ...patch }));
  const save = useSend(
    (input: Parameters<typeof leaveSetupApi.createType>[0]) => (before ? leaveSetupApi.updateType(before.id, before.rev, input) : leaveSetupApi.createType(input)),
    { success: (t) => { changed(); onClose(t.name); }, error: changed },
  );
  const submit = () => {
    const out = leaveTypeInput(f, !before);
    setProblem('problem' in out ? out.problem : '');
    if ('input' in out) save.send(out.input);
  };
  const earned = f.accrual === 'comp_off';
  const number = (label: string, key: 'days' | 'carryDays' | 'noticeDays' | 'documentDays', hint: string, decimal = false) => (
    <View style={{ gap: 4 }}>
      <Field label={label} value={f[key]} onChangeText={(v) => set({ [key]: v })} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} maxLength={5} />
      <T kind="caption">{hint}</T>
    </View>
  );
  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">{before ? `Edit ${before.name} (${before.code})` : 'Add leave type'}</T>
        {before ? null : (
          <View style={{ gap: 4 }}>
            <Field label="Code" value={f.code} onChangeText={(code) => set({ code })} maxLength={10} autoCapitalize="characters" autoCorrect={false} />
            <T kind="caption">Short, e.g. CL. It can’t be changed later.</T>
          </View>
        )}
        <Field label="Name" value={f.name} onChangeText={(name) => set({ name })} maxLength={60} />
        {earned ? <T kind="small">{`How it’s given: ${ACCRUAL_LABEL.comp_off}.`}</T> : (
          <>
            {number('Days per year', 'days', 'Half days allowed, e.g. 7.5. Use 0 for unpaid leave.', true)}
            <OptionField label="How it’s given" value={f.accrual} options={ACCRUAL_OPTIONS} onChange={(accrual) => set({ accrual })} />
            {number('Carry over to next year (days)', 'carryDays', '0 = unused days lapse at year end.', true)}
          </>
        )}
        {number('Days of notice needed', 'noticeDays', '0 = can apply for today.')}
        {number('Ask for a document after (days)', 'documentDays', 'For example a doctor’s note. 0 = never.')}
      </Card>
      <Card style={{ gap: spacing.md }}>
        {SWITCHES.filter((s) => !earned || s.earnedToo).map((s) => (
          <View key={s.key} style={{ gap: 4, alignItems: 'flex-start' }}>
            <Pick box label={s.label} on={f[s.key]} onPress={() => set({ [s.key]: !f[s.key] })} />
            <T kind="caption">{s.hint}</T>
          </View>
        ))}
      </Card>
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label={before ? 'Save changes' : 'Add leave type'} variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => onClose('')} />
    </>
  );
}

function Standard({ onOwn }: { onOwn: () => void }) {
  const changed = useTypesChanged();
  const add = useSend(() => leaveSetupApi.addStandard(), { success: changed });
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="h2">No leave types set up yet</T>
      <T kind="small">Staff can’t apply for leave until there is at least one. Most companies start with these:</T>
      <View>
        {STANDARD_TYPES.map((t, i) => (
          <Li key={t.name} last={i === STANDARD_TYPES.length - 1}><View style={{ flex: 1 }}><T kind="bodyBold">{t.name}</T><T kind="small">{t.note}</T></View></Li>
        ))}
      </View>
      <T kind="caption">You can change any of these afterwards.</T>
      {add.error ? <Note tone="bad">{errorMessage(add.error)}</Note> : null}
      <Button label="Add standard leave types" variant="primary" loading={add.busy} onPress={() => add.send()} />
      <Button label="Add my own instead" disabled={add.busy} onPress={onOwn} />
    </Card>
  );
}

function GiveOut() {
  const month = istMonth();
  const year = Number(month.slice(0, 4));
  const [done, setDone] = useState('');
  const qc = useQueryClient();
  const give = useSend((period: GrantPeriod) => leaveSetupApi.grant(period), {
    success: (r, period) => {
      setDone(grantedText('year' in period ? `${period.year} yearly leave` : `${formatMonth(period.month)} monthly leave`, r.inserted));
      void qc.invalidateQueries({ queryKey: ['staff'] });
      void qc.invalidateQueries({ queryKey: ['leave'] });
    },
  });
  const press = (period: GrantPeriod) => { setDone(''); give.send(period); };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="h2">Give out leave</T>
      <T kind="small">Adds each type’s days to every current employee’s balance. Safe to press again: anyone who already has it is skipped, so press it again after adding a new employee.</T>
      <Button label={`Give ${year} yearly leave`} disabled={give.busy} onPress={() => press({ year })} />
      <Button label={`Add ${formatMonth(month)} leave`} disabled={give.busy} onPress={() => press({ month })} />
      {give.busy ? <T kind="small">Giving out leave…</T> : done ? <Note tone="info">{done}</Note> : give.error ? <Note tone="bad">{errorMessage(give.error)}</Note> : null}
    </Card>
  );
}
