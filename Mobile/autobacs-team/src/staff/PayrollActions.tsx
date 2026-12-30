/**
 * The payroll steps. Each waits for the server, and the page then shows the server's month.
 * Approve, re-open and payments show to an admin only; the server refuses them for anyone else.
 */
import { useState } from 'react';
import { errorMessage, payrollApi } from '../api';
import type { PayrollRun } from '../api/payroll';
import { Note } from '../calendar/ui';
import { formatMonth } from '../lib/dates';
import { formatPaise } from '../lib/format';
import { spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { Confirm } from './Confirm';
import { useSend } from './useSend';

type Step = 'prepare' | 'recompute' | 'lock' | 'unlock' | 'approve' | 'reopen' | 'payments';

export function PayrollActions({ month, run, isAdmin, monthEnded, onDone }: { month: string; run: PayrollRun | null; isAdmin: boolean; monthEnded: boolean; onDone: (run?: PayrollRun) => void }) {
  /** What is being asked, and for which version: when the month changes behind it, the question goes away. */
  const [asked, setAsked] = useState<{ step: Step; rev: number } | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const act = useSend((send: () => Promise<PayrollRun | void>) => send(), {
    success: (next) => { setAsked(null); setReason(''); onDone(next || undefined); },
    error: () => onDone(),
  });
  const name = formatMonth(month);
  const asking = run && asked?.rev === run.rev ? asked.step : null;
  const ask = (step: Step) => { act.reset(); setProblem(''); setReason(''); if (run) setAsked({ step, rev: run.rev }); };
  const back = () => { act.reset(); setAsked(null); };
  const refused = act.error ? <Note tone="bad">{errorMessage(act.error)}</Note> : null;

  if (!run) {
    if (!monthEnded) return null;
    return <>{refused}<Button label={`Prepare ${name}`} variant="primary" loading={act.busy} onPress={() => act.send(() => payrollApi.prepare(month))} /></>;
  }
  const { rev } = run;

  if (run.status === 'draft') {
    if (asking === 'lock') {
      return (
        <Confirm title={`Lock ${name}?`} yes="Yes, lock it" busy={act.busy} error={act.error} onYes={() => act.send(() => payrollApi.lock(month, rev))} onNo={back}>
          <T>{`Take-home ${formatPaise(run.totals.netPaise)} for ${run.employeeCount} people. The figures and this month’s attendance stop changing, and it waits for admin’s approval. Nobody is paid yet.`}</T>
          {run.skipped.length ? <Note>{`${run.skipped.length} left out of this month. Check the list first.`}</Note> : null}
          <T kind="small">You can unlock it, with a reason, until admin approves.</T>
        </Confirm>
      );
    }
    return (
      <>
        {refused}
        <Button label="Recalculate" icon="refresh" loading={act.busy} onPress={() => act.send(() => payrollApi.recompute(month, rev))} />
        <Button label={`Check and lock ${name}`} icon="lock-closed-outline" variant="primary" disabled={act.busy || run.blockedCount > 0 || !run.employeeCount} onPress={() => ask('lock')} />
      </>
    );
  }

  const why = (title: string, text: string, yes: string, send: (reason: string) => Promise<PayrollRun>) => (
    <Card style={{ gap: spacing.md }}>
      <T kind="h2">{title}</T>
      <T>{text}</T>
      <Field label="Why? (logged)" value={reason} onChangeText={setReason} maxLength={1000} />
      {problem ? <Note tone="bad">{problem}</Note> : refused}
      <Button label={yes} variant="primary" loading={act.busy} onPress={() => {
        const short = reason.trim().length < 3;
        setProblem(short ? 'Say why (it is logged).' : '');
        if (!short) act.send(() => send(reason.trim()));
      }} />
      <Button label="No, go back" disabled={act.busy} onPress={back} />
    </Card>
  );

  if (run.status === 'locked') {
    if (asking === 'approve' && isAdmin) {
      return (
        <Confirm title={`Approve ${name}?`} yes="Yes, approve" busy={act.busy} error={act.error} onYes={() => act.send(() => payrollApi.approve(month, rev, run.fingerprint))} onNo={back}>
          <T>{`Take-home ${formatPaise(run.totals.netPaise)} for ${run.employeeCount} people. Everyone gets their payslip, and one salary payment each goes to Payments for Accounts.`}</T>
          <T>Once the payments are raised this cannot be undone. A mistake is then corrected with an extra line next month.</T>
        </Confirm>
      );
    }
    if (asking === 'unlock') return why(`Unlock ${name}?`, 'It goes back to draft so figures can change. It must then be recalculated if anything changed, and locked again for approval.', 'Unlock', (r) => payrollApi.unlock(month, rev, r));
    return (
      <>
        <Note tone="info">Locked. Waiting for admin’s approval.</Note>
        {refused}
        {isAdmin ? <Button label="Approve" icon="shield-checkmark-outline" variant="primary" onPress={() => ask('approve')} /> : null}
        <Button label="Unlock" onPress={() => ask('unlock')} />
      </>
    );
  }

  if (asking === 'reopen' && isAdmin) return why(`Re-open ${name}?`, 'It goes back to draft and the payslips are taken back from everyone until it is approved again. Only possible while no salary payment has been raised.', 'Re-open', (r) => payrollApi.reopen(month, rev, r));
  if (asking === 'payments' && isAdmin) {
    return (
      <Confirm title="Raise the missing payments?" yes="Yes, raise them" busy={act.busy} error={act.error} onYes={() => act.send(() => payrollApi.raisePayments(month))} onNo={back}>
        One salary payment for each person who has none yet goes to Payments for Accounts. Nobody gets a second one. After this the month cannot be re-opened.
      </Confirm>
    );
  }
  const missing = run.payoutsCount < run.employeeCount;
  return (
    <>
      <Note tone={missing ? 'warn' : 'info'}>{missing ? `Approved. ${run.payoutsCount} of ${run.employeeCount} salary payments raised.` : 'Approved. The salary payments are in Payments.'}</Note>
      {refused}
      {isAdmin && missing ? <Button label="Raise the missing payments" variant="primary" onPress={() => ask('payments')} /> : null}
      {isAdmin && run.payoutsCount === 0 ? <Button label="Re-open" onPress={() => ask('reopen')} /> : null}
    </>
  );
}
