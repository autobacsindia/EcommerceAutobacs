/**
 * HR: a month's payroll. Prepare, check each payslip, add one-off lines, recalculate, lock. The
 * final approval is admin's. Every rupee here is the server's; the app adds nothing up.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, payrollApi } from '../../src/api';
import type { PayrollRow, PayrollRun } from '../../src/api/payroll';
import { useCapabilityState } from '../../src/auth/capabilities';
import { Note, Picks } from '../../src/calendar/ui';
import { formatMonth, istMonth, shiftMonth } from '../../src/lib/dates';
import { formatPaise } from '../../src/lib/format';
import { openPdf } from '../../src/lib/openPdf';
import { ExtraLines } from '../../src/staff/ExtraLines';
import { HrGate } from '../../src/staff/Gate';
import { MonthPicker } from '../../src/staff/MonthPicker';
import { lineGroups, stepAt, STEPS, warningText } from '../../src/staff/payroll';
import { PayrollActions } from '../../src/staff/PayrollActions';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, Li, Screen, SkeletonList, T } from '../../src/ui';

export default function PayrollScreen() {
  return <HrGate><Payroll /></HrGate>;
}

function Payroll() {
  const thisMonth = istMonth();
  // Payroll runs for a month that has ended, so it opens on last month.
  const [month, setMonth] = useState(() => shiftMonth(thisMonth, -1));
  const { caps } = useCapabilityState();
  const qc = useQueryClient();
  const key = ['payroll', month, 'run'];
  const q = useQuery({ queryKey: key, queryFn: () => payrollApi.run(month) });
  const run = q.data ?? null;
  const monthEnded = month < thisMonth;
  const done = (next?: PayrollRun) => {
    if (next) qc.setQueryData(key, next);
    void qc.invalidateQueries({ queryKey: ['payroll', month] });
    void qc.invalidateQueries({ queryKey: ['staff'] });
  };

  return (
    <Screen edges={['bottom']} onRefresh={() => qc.refetchQueries({ queryKey: ['payroll', month] })}>
      <MonthPicker value={month} max={thisMonth} onChange={setMonth} />
      {q.isPending ? <SkeletonList rows={6} /> : q.data === undefined ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <>
          {q.error ? <Note tone="bad">{`Could not refresh, so this may be old. ${errorMessage(q.error)}`}</Note> : null}
          <Steps status={run?.status} />
          {run ? <Totals run={run} /> : (
            <Card>
              <EmptyState icon="cash-outline" title={`${formatMonth(month)} is not prepared yet`} message={monthEnded ? 'Prepare it to see each person’s pay. Nothing is paid until admin approves.' : 'Payroll can be prepared once this month is over.'} />
            </Card>
          )}
          <PayrollActions key={month} month={month} run={run} isAdmin={!!caps.isAdmin} monthEnded={monthEnded} onDone={done} />
          {run ? (
            <>
              <T kind="h2">Payslips</T>
              {run.payslips.length ? run.payslips.map((p) => <Slip key={`${p.id}:${run.rev}`} row={p} />)
                : <Card><EmptyState icon="document-text-outline" title="No payslips in this run" message="Add a salary for each employee, then recalculate." /></Card>}
              <ExtraLines key={month} month={month} run={run} />
            </>
          ) : null}
        </>
      )}
      <T kind="caption">The server works out every number. Open a payslip to see how each line was worked out.</T>
    </Screen>
  );
}

function Steps({ status }: { status?: PayrollRun['status'] }) {
  const at = stepAt(status);
  return (
    <Card style={{ gap: spacing.sm }}>
      {STEPS.map((s, i) => (
        <View key={s.key} accessible accessibilityLabel={`${s.title}${i < at ? ', done' : i === at ? ', now' : ''}. ${s.note}`} style={{ opacity: i <= at ? 1 : 0.6 }}>
          <T kind="bodyBold" style={i === at ? { color: colors.green } : undefined}>{`${s.title}${i < at ? ' ✓' : ''}`}</T>
          <T kind="caption">{s.note}</T>
        </View>
      ))}
    </Card>
  );
}

function Totals({ run }: { run: PayrollRun }) {
  const rows: [string, string][] = [
    ['Total take-home', formatPaise(run.totals.netPaise)], ['Gross', formatPaise(run.totals.grossPaise)], ['Deductions', formatPaise(run.totals.deductionsPaise)], ['Payslips', String(run.employeeCount)],
  ];
  return (
    <>
      <Card style={{ paddingVertical: 4 }}>
        {rows.map(([label, value], i) => <Li key={label} last={i === rows.length - 1}><T kind="small">{label}</T><T kind="bodyBold">{value}</T></Li>)}
      </Card>
      {run.blockedCount > 0 ? <Note tone="bad">{`${run.blockedCount} payslip(s) have deductions above earnings. Fix the extra line, then recalculate. It cannot be locked until then.`}</Note> : null}
      {run.skipped.length ? (
        <Card style={{ gap: 4 }}>
          <T kind="bodyBold">Left out of this month</T>
          {run.skipped.map((s) => <T key={s.employee} kind="small">{`${s.name || 'Employee'}: ${s.reason}`}</T>)}
        </Card>
      ) : null}
    </>
  );
}

function Slip({ row }: { row: PayrollRow }) {
  const [open, setOpen] = useState(false);
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{row.name}</T>
      <T kind="caption">{row.employeeCode}</T>
      <Li><T kind="small">Gross</T><T kind="small">{formatPaise(row.grossPaise)}</T></Li>
      <Li><T kind="small">Deductions</T><T kind="small">{`− ${formatPaise(row.deductionsPaise)}`}</T></Li>
      <Li last><T kind="bodyBold">Take-home</T><T kind="bodyBold">{formatPaise(row.netPaise)}</T></Li>
      {row.warnings.length ? row.warnings.map((w) => <Note key={w}>{warningText(w)}</Note>) : <Picks><Chip label="OK" tone="ok" /></Picks>}
      <Button label={open ? 'Hide the lines' : 'Explain'} onPress={() => setOpen(!open)} />
      {open ? <Explain row={row} /> : null}
    </Card>
  );
}

function Explain({ row }: { row: PayrollRow }) {
  const q = useQuery({ queryKey: ['payroll', row.month, 'slip', row.id], queryFn: () => payrollApi.payslip(row.employee, row.id) });
  const [pdf, setPdf] = useState({ busy: false, error: '' });
  if (q.isPending) return <SkeletonList rows={3} />;
  if (!q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const view = async () => {
    if (pdf.busy) return;
    setPdf({ busy: true, error: '' });
    try {
      await openPdf(await api.staffPayslipPdf(row.employee, row.id), `Payslip ${formatMonth(row.month)}`);
      setPdf({ busy: false, error: '' });
    } catch (err) { setPdf({ busy: false, error: errorMessage(err) }); }
  };
  return (
    <>
      {lineGroups(q.data.lines).map((g) => (
        <View key={g.kind}>
          <T kind="label">{g.title}</T>
          {g.lines.map((l, i) => (
            <Li key={`${l.code}-${i}`} last={i === g.lines.length - 1}>
              <View style={{ flex: 1 }}><T kind="small">{l.label}</T>{l.calc ? <T kind="caption">{l.calc}</T> : null}</View>
              <T kind="small">{`${g.kind === 'deduction' ? '− ' : ''}${formatPaise(l.amountPaise)}`}</T>
            </Li>
          ))}
        </View>
      ))}
      <T kind="caption">{`Payslip ${q.data.number}`}</T>
      <Button label="Payslip PDF" icon="document-attach-outline" loading={pdf.busy} onPress={() => void view()} />
      {pdf.error ? <Note tone="bad">{pdf.error}</Note> : null}
    </>
  );
}
