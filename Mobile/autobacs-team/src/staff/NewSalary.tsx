/** HR adds a salary from a month. A saved salary is never edited or removed, so it is read back before it is sent. */
import { useState } from 'react';
import { staffAdminApi, type SalaryInput, type SalaryStructure } from '../api';
import { OptionField } from '../calendar/OptionField';
import { Note, Pick } from '../calendar/ui';
import { formatMonth } from '../lib/dates';
import { formatPaise } from '../lib/format';
import { spacing } from '../theme';
import { Button, Card, Field, Li, T } from '../ui';
import { useStaffChanged } from './changed';
import { Confirm } from './Confirm';
import { MonthPicker } from './MonthPicker';
import { newLine, salaryForm, salaryInput, type SalaryForm, type SalaryLine } from './salaryForm';
import { useSend } from './useSend';

export function NewSalary({ id, latest: now, onClose }: { id: string; latest?: SalaryStructure; onClose: (saved: boolean) => void }) {
  // What the form started from, so a refresh behind it changes nothing HR is typing.
  const [latest] = useState(now);
  const [f, setF] = useState(() => salaryForm(latest));
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState<SalaryInput | null>(null);
  const changed = useStaffChanged(id);
  const save = useSend((input: SalaryInput) => staffAdminApi.addSalary(id, input), { success: () => { changed(); onClose(true); }, error: () => changed() });
  const edit = (change: (was: SalaryForm) => SalaryForm) => { if (save.busy) return; setReady(null); setF(change); };
  // Any change closes the question, so what is confirmed is always what is on the form.
  const set = (patch: Partial<SalaryForm>) => edit((was) => ({ ...was, ...patch }));
  const setLine = (key: number, patch: Partial<SalaryLine>) => edit((was) => ({ ...was, lines: was.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const check = () => {
    const out = salaryInput(f, latest);
    setProblem('problem' in out ? out.problem : '');
    if ('input' in out) { save.reset(); setReady(out.input); }
  };

  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">{latest ? 'New salary' : 'Add salary'}</T>
        <T kind="small">Starts from month</T>
        <MonthPicker value={f.from} onChange={(from) => set({ from })} />
        {f.lines.map((l) => (
          <Card key={l.key} style={{ gap: spacing.sm }}>
            <Field label="Line name" value={l.label} onChangeText={(label) => setLine(l.key, { label })} maxLength={60} />
            <Field label="Rupees a month" accessibilityLabel={`${l.label || 'New line'}, rupees a month`} value={l.rupees} onChangeText={(rupees) => setLine(l.key, { rupees })} keyboardType="decimal-pad" maxLength={13} />
            <OptionField label="Type" value={l.kind} options={[{ value: 'earning', label: 'Earning' }, { value: 'deduction', label: 'Deduction' }]} onChange={(kind) => setLine(l.key, { kind })} />
            {l.added ? <Field label="Short code (optional)" value={l.code} onChangeText={(code) => setLine(l.key, { code })} autoCapitalize="none" autoCorrect={false} maxLength={30} placeholder="travel" /> : null}
            <Pick box label="Cut for unpaid days" on={l.prorate} onPress={() => setLine(l.key, { prorate: !l.prorate })} />
            {f.lines.length > 1 ? <Button label={`Remove ${l.label || 'line'}`} variant="ghost" onPress={() => set({ lines: f.lines.filter((x) => x.key !== l.key) })} /> : null}
          </Card>
        ))}
        <Button label="Add line" icon="add" onPress={() => set({ lines: [...f.lines, newLine(f.lines)] })} />
        <Pick box label="PF applies" on={f.pfApplicable} onPress={() => set({ pfApplicable: !f.pfApplicable })} />
        <Pick box label="ESI applies (if under the limit)" on={f.esiApplicable} onPress={() => set({ esiApplicable: !f.esiApplicable })} />
        <Pick box label="Gets the punctuality bonus" on={f.punctualityBonusEligible} onPress={() => set({ punctualityBonusEligible: !f.punctualityBonusEligible })} />
        <Field label="TDS a month (₹)" value={f.tds} onChangeText={(tds) => set({ tds })} keyboardType="decimal-pad" maxLength={13} />
        <Field label="Why" value={f.reason} onChangeText={(reason) => set({ reason })} maxLength={500} placeholder="Joining salary / Annual raise" />
        <T kind="caption">PF, ESI and PT amounts are worked out by payroll. Past salaries are never changed: a raise is a new one from a later month.</T>
        {problem ? <Note tone="bad">{problem}</Note> : null}
        {ready ? null : (
          <>
            <Button label="Check and save" variant="primary" onPress={check} />
            <Button label="Cancel" onPress={() => onClose(false)} />
          </>
        )}
      </Card>
      {/* Opens where HR pressed: at the top of this long form it would be out of sight. */}
      {ready ? (
        <Confirm title={`Save this salary from ${formatMonth(ready.effectiveFrom)}?`} yes="Yes, save salary" busy={save.busy} error={save.error} onYes={() => save.send(ready)} onNo={() => setReady(null)}>
          {ready.components.map((c) => (
            <Li key={c.code}>
              <T kind="small" style={{ flexShrink: 1 }}>{`${c.label}${c.prorate ? '' : ' (not cut for unpaid days)'}`}</T>
              <T kind="bodyBold">{`${c.kind === 'deduction' ? '− ' : ''}${formatPaise(c.monthlyPaise)}`}</T>
            </Li>
          ))}
          <T kind="small">{[ready.pfApplicable ? 'PF' : 'No PF', ready.esiApplicable ? 'ESI' : 'No ESI', ready.punctualityBonusEligible ? 'Bonus' : 'No bonus', `TDS ${formatPaise(ready.tdsMonthlyPaise)}`].join(' · ')}</T>
          <T>A saved salary cannot be changed or removed. To correct it, add another one from a later month.</T>
        </Confirm>
      ) : null}
    </>
  );
}
