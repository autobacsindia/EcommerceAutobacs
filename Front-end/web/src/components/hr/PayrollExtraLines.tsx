'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { paise } from '@/lib/hr/format';
import type { PayrollAdjustment, PayrollAdjustmentKind, PayrollRun } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { HrErrorState, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh } from './HrStates';

export const ADJ_KIND_LABEL: Record<PayrollAdjustmentKind, string> = {
  bonus: 'Bonus',
  arrears: 'Arrears (pay owed from earlier)',
  other_earning: 'Other addition',
  leave_encashment: 'Leave encashment',
  advance_recovery: 'Salary advance recovery',
  other_deduction: 'Other deduction',
};
const KINDS = Object.keys(ADJ_KIND_LABEL) as PayrollAdjustmentKind[];
const EARNINGS: PayrollAdjustmentKind[] = ['bonus', 'arrears', 'other_earning', 'leave_encashment'];

/**
 * "5,000.50" → 500050 paise. Exact (string split, no float maths); null unless
 * a positive amount with at most 2 decimals. This is the one figure HR types;
 * every total built from it is worked out by the server on recalculate.
 */
export function rupeesToPaise(text: string): number | null {
  const t = text.replace(/[,\s₹]/g, '');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const p = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  return p >= 1 ? p : null;
}

const newId = () => `adj-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 80);

function AddLine({ month, run, onDone }: { month: string; run: PayrollRun; onDone: () => void }) {
  const qc = useQueryClient();
  const people = [...run.payslips].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const [employeeId, setEmployeeId] = useState(people[0]?.employee ?? '');
  const [kind, setKind] = useState<PayrollAdjustmentKind>('bonus');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(newId());
  const fresh = () => { idRef.current = newId(); };
  const m = useMutation({
    mutationFn: (amountPaise: number) => hrApi.addAdjustment(month, { employeeId, kind, amountPaise, reason: reason.trim(), clientRequestId: idRef.current }),
    onSuccess: () => {
      fresh();
      qc.invalidateQueries({ queryKey: hrKeys.adjustments(month) });
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = rupeesToPaise(amount);
    if (!employeeId) { setError('Pick the employee.'); return; }
    if (p === null) { setError('Enter the amount in rupees, for example 5000 or 2500.50.'); return; }
    if (reason.trim().length < 3) { setError('Say what this is for (the employee sees it on the payslip).'); return; }
    setError(null);
    m.mutate(p);
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} aria-label="Add an extra line" className="mb-3 grid gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-4">
      <label className="text-xs text-gray-600">Employee
        <select value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); fresh(); }} className={hrInput} disabled={busy}>
          {people.map((p) => <option key={p.employee} value={p.employee}>{p.name}{p.employeeCode ? ` (${p.employeeCode})` : ''}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600">Type
        <select value={kind} onChange={(e) => { setKind(e.target.value as PayrollAdjustmentKind); fresh(); }} className={hrInput} disabled={busy}>
          {KINDS.map((k) => <option key={k} value={k}>{EARNINGS.includes(k) ? '+ ' : '− '}{ADJ_KIND_LABEL[k]}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600">Amount (₹)
        <input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); fresh(); }} placeholder="5000" className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">What for
        <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Diwali bonus" className={hrInput} disabled={busy} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Add line'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function LineRow({ a, name, editable, month }: { a: PayrollAdjustment; name: string; editable: boolean; month: string }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const m = useMutation({
    mutationFn: () => hrApi.cancelAdjustment(a.id, 'Removed in the HR panel'),
    onSuccess: () => { setConfirm(false); qc.invalidateQueries({ queryKey: hrKeys.adjustments(month) }); },
  });
  return (
    <tr className={a.cancelled ? 'text-gray-400' : undefined}>
      <td className={hrTd}>{name}</td>
      <td className={hrTd}>{ADJ_KIND_LABEL[a.kind] ?? a.kind}{a.system && <span className="ml-1 text-xs text-gray-500">(automatic)</span>}</td>
      <td className={`${hrTd} text-right tabular-nums ${a.cancelled ? 'line-through' : ''}`}>{a.earning ? '+' : '−'} {paise(a.amountPaise)}</td>
      <td className={`${hrTd} max-w-xs break-words`}>{a.reason}</td>
      <td className={hrTd}>
        {a.cancelled ? <StatusChip tone="muted">Removed</StatusChip> : editable && !a.system && (confirm ? (
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" className={hrBtnDanger} disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? 'Removing…' : 'Yes, remove'}</button>
            <button type="button" className={hrBtnGhost} disabled={m.isPending} onClick={() => setConfirm(false)}>No</button>
          </span>
        ) : (
          <button type="button" className={hrBtnGhost} aria-label={`Remove ${ADJ_KIND_LABEL[a.kind] ?? a.kind} for ${name}`} onClick={() => setConfirm(true)}><X className="h-4 w-4" aria-hidden="true" /> Remove</button>
        ))}
        {m.isError && <p role="alert" className="mt-1 text-sm text-red-700">{describeHrError(m.error).message}</p>}
      </td>
    </tr>
  );
}

/**
 * One-off lines for a payroll month: bonus, arrears, advance recovery… Only
 * while the month is a draft (the server refuses otherwise). A line changes pay
 * only after "Recalculate"; the totals above always come from the server.
 */
export default function PayrollExtraLines({ month, run }: { month: string; run: PayrollRun }) {
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: hrKeys.adjustments(month), queryFn: () => hrApi.adjustments(month), retry: false });
  const editable = run.status === 'draft';
  const nameOf = (id: string) => run.payslips.find((p) => p.employee === id)?.name || 'Employee';
  const items = q.data?.items ?? [];
  return (
    <section className={`${hrCard} mt-4 p-4`} aria-labelledby="hr-extra-lines">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="hr-extra-lines" className="font-bold text-gray-900">Extra lines this month</h2>
        {editable && !adding && run.payslips.length > 0 && (
          <button type="button" className={hrBtnGhost} onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Add bonus / deduction</button>
        )}
      </div>
      <p className="mb-2 text-sm text-gray-500">
        {editable
          ? 'After adding or removing a line, press "Recalculate" so the payslips include it.'
          : 'This month is locked, so lines can’t change. Unlock it to make a change.'}
      </p>
      {adding && <AddLine month={month} run={run} onDone={() => setAdding(false)} />}
      {q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isPending ? <HrLoading /> : !items.length ? (
        <p className="text-sm text-gray-500">No extra lines.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${hrTable} min-w-[720px]`}>
            <thead><tr><th className={hrTh}>Employee</th><th className={hrTh}>Type</th><th className={`${hrTh} text-right`}>Amount</th><th className={hrTh}>What for</th><th className={hrTh}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{items.map((a) => <LineRow key={a.id} a={a} name={nameOf(a.employee)} editable={editable} month={month} />)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
