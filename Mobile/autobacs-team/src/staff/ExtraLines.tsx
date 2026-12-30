/** One-off lines for a payroll month: bonus, arrears, advance recovery. Only while it is a draft; they count after "Recalculate". */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, payrollApi } from '../api';
import type { ExtraLine, ExtraLineInput, PayrollRun } from '../api/payroll';
import { OptionField } from '../calendar/OptionField';
import { Note, Picks } from '../calendar/ui';
import { newClientId } from '../lib/device';
import { formatPaise } from '../lib/format';
import { spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Field, SkeletonList, T } from '../ui';
import { Confirm } from './Confirm';
import { requestIds } from './forms';
import { EXTRA_LABEL, EXTRA_OPTIONS, extraInput, type ExtraForm } from './payroll';
import { useSend } from './useSend';

export function ExtraLines({ month, run }: { month: string; run: PayrollRun }) {
  const key = ['payroll', month, 'lines'];
  const q = useQuery({ queryKey: key, queryFn: () => payrollApi.extraLines(month) });
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState('');
  const editable = run.status === 'draft';
  const nameOf = (id: string) => run.payslips.find((p) => p.employee === id)?.name || run.skipped.find((s) => s.employee === id)?.name || 'Employee';
  // The whole month is read again: a refusal usually means someone else moved it on.
  const changed = (text: string) => { setSaved(text); void qc.invalidateQueries({ queryKey: ['payroll', month] }); };
  return (
    <>
      <T kind="h2">Extra lines this month</T>
      <T kind="small">{editable ? 'After adding or removing a line, press “Recalculate” so the payslips include it.' : 'This month is locked, so lines cannot change. Unlock it to make a change.'}</T>
      {saved ? <Note tone="info">{saved}</Note> : null}
      {editable && adding ? <AddLine month={month} run={run} onClose={(done) => { setAdding(false); if (done) changed('Line added. Press “Recalculate” to include it.'); }} onRefused={() => changed('')} />
        : editable && run.payslips.length ? <Button label="Add bonus or deduction" icon="add" onPress={() => { setSaved(''); setAdding(true); }} /> : null}
      {q.isPending ? <SkeletonList rows={2} /> : !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !q.data.length ? <T kind="small">No extra lines.</T>
        : q.data.map((a) => <Line key={a.id} a={a} name={nameOf(a.employee)} editable={editable} onDone={(done) => changed(done ? 'Line removed. Press “Recalculate” to leave it out.' : '')} />)}
    </>
  );
}

function AddLine({ month, run, onClose, onRefused }: { month: string; run: PayrollRun; onClose: (done: boolean) => void; onRefused: () => void }) {
  const people = [...run.payslips].sort((a, b) => a.name.localeCompare(b.name));
  const [f, setF] = useState<ExtraForm>(() => ({ employeeId: '', kind: 'bonus', amount: '', reason: '' }));
  const [problem, setProblem] = useState('');
  const [idFor] = useState(() => requestIds(newClientId));
  const save = useSend((input: ExtraLineInput) => payrollApi.addExtraLine(month, input), { success: () => onClose(true), error: onRefused });
  const set = (patch: Partial<ExtraForm>) => setF((was) => ({ ...was, ...patch }));
  const submit = () => {
    const out = extraInput(f);
    setProblem('problem' in out ? out.problem : '');
    // The same form sent again after a lost answer keeps its id, so it is one line on the server.
    if ('input' in out) save.send({ ...out.input, clientRequestId: idFor(out.input) });
  };
  return (
    <Card style={{ gap: spacing.md }}>
      <OptionField label="Employee" value={f.employeeId} options={[...(f.employeeId ? [] : [{ value: '', label: 'Choose' }]), ...people.map((p) => ({ value: p.employee, label: p.employeeCode ? `${p.name} (${p.employeeCode})` : p.name }))]} onChange={(employeeId) => set({ employeeId })} />
      <OptionField label="Type" value={f.kind} options={EXTRA_OPTIONS} onChange={(kind) => set({ kind })} />
      <Field label="Amount (₹)" value={f.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" maxLength={13} placeholder="5000" />
      <Field label="What for (shown on the payslip)" value={f.reason} onChangeText={(reason) => set({ reason })} maxLength={500} placeholder="Diwali bonus" />
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Add line" variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => onClose(false)} />
    </Card>
  );
}

function Line({ a, name, editable, onDone }: { a: ExtraLine; name: string; editable: boolean; onDone: (done: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const remove = useSend(() => payrollApi.removeExtraLine(a.id), { success: () => { setAsking(false); onDone(true); }, error: () => onDone(false) });
  const label = EXTRA_LABEL[a.kind] ?? a.kind;
  const amount = `${a.earning ? '+' : '−'} ${formatPaise(a.amountPaise)}`;
  if (asking && editable) {
    return (
      <Confirm title="Remove this line?" yes="Yes, remove" danger busy={remove.busy} error={remove.error} onYes={() => remove.send()} onNo={() => { remove.reset(); setAsking(false); }}>
        {`${name}: ${label} ${amount}. It stays in the list as removed. To bring it back, add it again.`}
      </Confirm>
    );
  }
  return (
    <Card style={{ gap: 4 }}>
      <T kind="bodyBold">{name}</T>
      <T style={a.cancelled ? { textDecorationLine: 'line-through' } : undefined}>{`${label} ${amount}`}</T>
      <T kind="small">{a.reason}</T>
      {a.cancelled || a.system ? <Picks><Chip label={a.cancelled ? 'Removed' : 'Automatic'} /></Picks>
        : editable ? <View style={{ alignItems: 'flex-start' }}><Button label="Remove line" variant="ghost" onPress={() => setAsking(true)} /></View> : null}
    </Card>
  );
}
