'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel, halfDaysNumber } from '@/lib/hr/format';
import type { CompOffAdjustInput, CompOffCredit } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { PersonCell } from './Initials';
import {
  HrEmpty, HrErrorState, HrLoading, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh,
} from './HrStates';

const MIN_REASON = 3;
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `co-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

function creditState(c: CompOffCredit): { tone: 'ok' | 'warn' | 'muted'; text: string } {
  if (c.expired) return { tone: 'muted', text: c.lapsed > 0 ? `${halfDaysNumber(c.lapsed)} expired` : 'Used' };
  if (c.left <= 0) return { tone: 'muted', text: c.earned <= 0 ? 'Taken back' : 'Used' };
  return { tone: 'ok', text: `${halfDaysNumber(c.left)} left` };
}

const NO_TYPE = (
  <p className="text-sm text-gray-500">
    Comp-off is not switched on yet.{' '}
    <Link href="/hr/leave-types" className="font-semibold text-emerald-700 underline">Add standard leave types</Link> to add it.
  </p>
);

/**
 * One employee's comp-off: balance, each worked day off with its expiry, and
 * HR's grant / take-back with a reason. All numbers are the server's; the card
 * updates only from the server's answer (never optimistic).
 */
export default function CompOffPanel({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.compOff(employeeId), queryFn: () => hrApi.employeeCompOff(employeeId), retry: false });
  const [open, setOpen] = useState(false);
  const [workDate, setWorkDate] = useState('');
  const [kind, setKind] = useState<'grant' | 'revoke'>('grant');
  const [half, setHalf] = useState(false);
  const [reason, setReason] = useState('');
  // One id per filled-in form: a double click or a retry is the same request.
  const [requestId, setRequestId] = useState(newId);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = useMutation({
    mutationFn: (input: CompOffAdjustInput) => hrApi.adjustCompOff(employeeId, input),
    onSuccess: (res) => {
      qc.setQueryData(hrKeys.compOff(employeeId), res.summary);
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      qc.invalidateQueries({ queryKey: hrKeys.compOffBalances() });
      const days = halfDaysNumber(Math.abs(res.entry.deltaHalfDays));
      setMsg({ ok: true, text: res.entry.deltaHalfDays > 0 ? `Added ${days} day for ${dayLabel(res.entry.workDate)}.` : `Took back ${days} day for ${dayLabel(res.entry.workDate)}.` });
      setOpen(false);
      setWorkDate('');
      setReason('');
      setHalf(false);
      setRequestId(newId());
    },
    onError: (err) => setMsg({ ok: false, text: describeHrError(err).message }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!workDate) { setMsg({ ok: false, text: 'Pick the day that was worked.' }); return; }
    if (reason.trim().length < MIN_REASON) { setMsg({ ok: false, text: 'Say why (at least 3 letters).' }); return; }
    const halves = half ? 1 : 2;
    save.mutate({
      workDate, halfDays: (kind === 'grant' ? halves : -halves) as CompOffAdjustInput['halfDays'], reason: reason.trim(), clientRequestId: requestId,
    });
  };

  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-compoff">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="hr-compoff" className="font-bold text-gray-900">Comp-off</h2>
        {q.data?.enabled && !readOnly && !open && (
          <button type="button" className={hrBtnGhost} onClick={() => { setOpen(true); setMsg(null); }}>Add or take back</button>
        )}
      </div>
      {q.isPending ? <HrLoading /> : q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data.enabled ? NO_TYPE : (
        <>
          <p className="text-sm text-gray-700">
            <span className="text-2xl font-bold text-gray-900">{halfDaysNumber(q.data.available)}</span> day(s) available
            {q.data.pending > 0 && <span className="ml-2 text-xs text-amber-700">{halfDaysNumber(q.data.pending)} waiting for approval</span>}
          </p>
          <p className="mb-2 text-xs text-gray-500">
            Earned by working a weekly off or holiday (a full day = 1, a short day = ½). Each one can be used within {q.data.expiryDays} days.
          </p>
          {!q.data.credits.length ? <p className="text-sm text-gray-500">No comp-off yet.</p> : (
            <ul className="divide-y divide-gray-100 text-sm">
              {q.data.credits.map((c) => {
                const st = creditState(c);
                return (
                  <li key={c.workDate} className="flex items-center justify-between gap-2 py-1.5">
                    <span>
                      <span className="font-medium text-gray-900">Worked {dayLabel(c.workDate)}</span>
                      <span className="block text-xs text-gray-500">
                        {halfDaysNumber(c.earned)} day · use by {dayLabel(c.expiresOn)}{c.used > 0 ? ` · ${halfDaysNumber(c.used)} used` : ''}
                      </span>
                    </span>
                    <StatusChip tone={st.tone}>{st.text}</StatusChip>
                  </li>
                );
              })}
            </ul>
          )}
          {open && (
            <form onSubmit={submit} className="mt-3 space-y-2 border-t border-gray-100 pt-3" aria-label="Add or take back comp-off">
              <div className="flex gap-3 text-sm" role="radiogroup" aria-label="Add or take back">
                <label className="flex items-center gap-1"><input type="radio" name="co-kind" checked={kind === 'grant'} onChange={() => setKind('grant')} /> Add</label>
                <label className="flex items-center gap-1"><input type="radio" name="co-kind" checked={kind === 'revoke'} onChange={() => setKind('revoke')} /> Take back</label>
              </div>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-gray-700">Day worked (weekly off or holiday)</span>
                <input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} className={hrInput} />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} /> Half day only
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-gray-700">Why</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Worked at the customer site on Sunday" className={hrInput} />
              </label>
              <div className="flex gap-2">
                <button type="submit" className={hrBtnPrimary} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
                <button type="button" className={hrBtnGhost} onClick={() => { setOpen(false); setMsg(null); }}>Cancel</button>
              </div>
            </form>
          )}
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
    </section>
  );
}

/** Leave page: everyone's comp-off balance, plus "run tonight's job now". */
export function CompOffBalances() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.compOffBalances(), queryFn: () => hrApi.compOffBalances(), retry: false });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = useMutation({
    mutationFn: () => hrApi.runCompOff(),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: hrKeys.compOffBalances() });
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      setMsg({
        ok: true,
        text: r.skipped ? 'Comp-off is not switched on yet.' : `Done: ${halfDaysNumber(r.granted)} day(s) added, ${halfDaysNumber(r.reversed)} taken back, ${halfDaysNumber(r.lapsed)} expired.`,
      });
    },
    onError: (err) => setMsg({ ok: false, text: describeHrError(err).message }),
  });

  return (
    <section className="mt-6" aria-labelledby="hr-compoff-all">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="hr-compoff-all" className="text-lg font-bold text-gray-900">Comp-off balances</h2>
          <p className="text-xs text-gray-500">Worked weekly offs and holidays are added every night from attendance. Open a person to add or take back by hand.</p>
        </div>
        {q.data?.enabled && (
          <button type="button" className={hrBtnGhost} disabled={run.isPending} onClick={() => { setMsg(null); run.mutate(); }}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> {run.isPending ? 'Checking…' : 'Check attendance now'}
          </button>
        )}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mb-2 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
      {q.isPending ? <HrLoading /> : q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data.enabled ? NO_TYPE : !q.data.items.length ? (
        <HrEmpty title="Nobody has comp-off yet">It appears here the morning after someone works a weekly off or holiday.</HrEmpty>
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={hrTable}>
            <thead><tr><th className={hrTh}>Employee</th><th className={hrTh}>Comp-off left (days)</th></tr></thead>
            <tbody>
              {q.data.items.map((r) => (
                <tr key={r.employeeId}>
                  <td className={hrTd}>
                    <Link href={`/hr/employees/${r.employeeId}`} className="hover:underline">
                      <PersonCell name={r.name} sub={r.employeeCode || undefined} />
                    </Link>
                  </td>
                  <td className={`${hrTd} font-semibold ${r.balance < 0 ? 'text-red-700' : ''}`}>{halfDaysNumber(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
