'use client';

import { useRef, useState, type FormEvent } from 'react';
import { CalendarPlus, Scale, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { halfDaysLabel, leaveWhen, todayIST } from '@/lib/hr/format';
import type { LeaveRequest, LeaveStatus, LeaveType } from '@/lib/hr/types';
import StatusChip, { type ChipTone } from './StatusChip';
import { useHrList } from './useHrList';
import { HrErrorState, HrLoadMore, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh } from './HrStates';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { balanceMessage, leaveAppliedMessage, leaveCancelledMessage, nameOf } from './hrMessages';

export const LEAVE_STATUS: Record<LeaveStatus, { label: string; tone: ChipTone }> = {
  pending_head: { label: 'Waiting for team head', tone: 'warn' },
  pending_hr: { label: 'Waiting for HR', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};
const LIVE: LeaveStatus[] = ['pending_head', 'pending_hr', 'approved'];

const newId = (prefix: string) => `${prefix}-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 64);

/** Whole or half days → half-days on the wire. Returns null when not a non-zero multiple of 0.5. */
export function daysToHalfDays(text: string): number | null {
  const n = Number(text);
  if (!text.trim() || !Number.isFinite(n) || n === 0) return null;
  const half = n * 2;
  return Number.isInteger(half) ? half : null;
}

function useActiveTypes() {
  const q = useQuery({ queryKey: hrKeys.leaveTypes(), queryFn: () => hrApi.listLeaveTypes(), retry: false });
  return { ...q, types: (q.data?.items ?? []).filter((t) => t.active) };
}

function invalidateLeave(qc: ReturnType<typeof useQueryClient>, employeeId: string) {
  qc.invalidateQueries({ queryKey: hrKeys.employeeLeave(employeeId) });
  qc.invalidateQueries({ queryKey: hrKeys.employees() });
  qc.invalidateQueries({ queryKey: hrKeys.leave() });
}

/** HR enters leave for someone (they phoned in sick). It goes to the Leave requests inbox like any other. */
function ApplyForThem({ employeeId, types, onDone }: { employeeId: string; types: LeaveType[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ leaveType: types[0]?.id ?? '', from: todayIST(), to: todayIST(), half: '' as '' | 'first' | 'second', reason: '' });
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(newId('hrl'));
  const set = (patch: Partial<typeof f>) => { setF((cur) => ({ ...cur, ...patch })); idRef.current = newId('hrl'); };
  const type = types.find((t) => t.id === f.leaveType);
  const single = f.from === f.to;
  const m = useMutation({
    mutationFn: () => hrApi.applyLeaveFor(employeeId, {
      clientRequestId: idRef.current, leaveType: f.leaveType, from: f.from, to: f.to,
      firstHalfOnly: single && f.half === 'first', secondHalfOnly: single && f.half === 'second', reason: f.reason.trim(),
    }),
    onSuccess: (res) => {
      idRef.current = newId('hrl');
      invalidateLeave(qc, employeeId);
      showActionMessage(leaveAppliedMessage(nameOf(qc, employeeId), res.request));
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.leaveType) { setError('Pick a leave type.'); return; }
    if (!f.from || !f.to || f.to < f.from) { setError('The last day must be on or after the first day.'); return; }
    if (f.reason.trim().length < 3) { setError('Say why (for example "phoned in sick").'); return; }
    setError(null);
    m.mutate();
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} aria-label="Apply leave for this person" className="mb-3 grid gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-4">
      <label className="text-xs text-gray-600">Leave type
        <select value={f.leaveType} onChange={(e) => set({ leaveType: e.target.value })} className={hrInput} disabled={busy}>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600">From
        <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">To
        <input type="date" value={f.to} min={f.from} onChange={(e) => set({ to: e.target.value })} className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Half day
        <select value={single ? f.half : ''} onChange={(e) => set({ half: e.target.value as typeof f.half })} className={hrInput} disabled={busy || !single || type?.allowHalfDay === false}>
          <option value="">Full day</option>
          <option value="first">First half</option>
          <option value="second">Second half</option>
        </select>
      </label>
      <label className="text-xs text-gray-600 sm:col-span-4">Reason
        <input value={f.reason} maxLength={1000} onChange={(e) => setF((cur) => ({ ...cur, reason: e.target.value }))} placeholder="Phoned in sick" className={hrInput} disabled={busy} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Send for approval'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
        <span className="text-xs text-gray-500">The server works out the days (weekly offs and holidays are not charged). Approve it in Leave requests.</span>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

/** Add or take away days from a balance (opening balance, a mistake). Kept in the leave ledger with the reason. */
function CorrectBalance({ employeeId, types, onDone }: { employeeId: string; types: LeaveType[]; onDone: () => void }) {
  const qc = useQueryClient();
  const year = Number(todayIST().slice(0, 4));
  const [leaveType, setLeaveType] = useState(types[0]?.id ?? '');
  const [days, setDays] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(newId('adj'));
  const m = useMutation({
    mutationFn: (deltaHalfDays: number) => hrApi.adjustLeaveBalance(employeeId, { leaveType, year, deltaHalfDays, reason: reason.trim(), clientRequestId: idRef.current }),
    onSuccess: (_res, delta) => {
      idRef.current = newId('adj');
      invalidateLeave(qc, employeeId);
      showActionMessage(balanceMessage(employeeId, nameOf(qc, employeeId), types.find((t) => t.id === leaveType)?.name ?? 'Leave', delta, reason.trim()));
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const delta = daysToHalfDays(days);
    if (!leaveType) { setError('Pick a leave type.'); return; }
    if (delta === null) { setError('Enter days to add (like 4 or 1.5) or take away (like -2).'); return; }
    if (reason.trim().length < 3) { setError('Say why the balance is being changed.'); return; }
    setError(null);
    m.mutate(delta);
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} aria-label="Correct a leave balance" className="mb-3 grid gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-3">
      <label className="text-xs text-gray-600">Leave type ({year})
        <select value={leaveType} onChange={(e) => { setLeaveType(e.target.value); idRef.current = newId('adj'); }} className={hrInput} disabled={busy}>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600">Days (+ add, − take away)
        <input inputMode="decimal" value={days} onChange={(e) => { setDays(e.target.value); idRef.current = newId('adj'); }} placeholder="4" className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Why
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Opening balance from the old system" className={hrInput} disabled={busy} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save correction'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function LeaveRow({ r, employeeId, readOnly }: { r: LeaveRequest; employeeId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [why, setWhy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => hrApi.cancelLeaveAsHr(r.id, why.trim()),
    onSuccess: () => {
      setCancelling(false);
      invalidateLeave(qc, employeeId);
      showActionMessage(leaveCancelledMessage(nameOf(qc, employeeId), r, why.trim(), r.status === 'approved'));
    },
    onError: (err) => {
      const v = describeHrError(err);
      setError(v.message);
      if (v.kind === 'conflict') invalidateLeave(qc, employeeId);
    },
  });
  const chip = LEAVE_STATUS[r.status] ?? { label: r.status, tone: 'muted' as ChipTone };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (why.trim().length < 3) { setError('Say why it is cancelled (the employee sees this).'); return; }
    setError(null);
    m.mutate();
  };
  return (
    <tr>
      <td className={`${hrTd} whitespace-nowrap`}>{leaveWhen(r)}</td>
      <td className={hrTd}>{r.leaveTypeName || r.leaveTypeCode || '—'}<span className="block text-xs text-gray-500">{halfDaysLabel(r.halfDays)}{r.number ? ` · ${r.number}` : ''}</span></td>
      <td className={`${hrTd} max-w-xs break-words`}>{r.reason || '—'}</td>
      <td className={hrTd}><StatusChip tone={chip.tone}>{chip.label}</StatusChip></td>
      <td className={hrTd}>
        {!readOnly && LIVE.includes(r.status) && (cancelling ? (
          <form noValidate onSubmit={submit} className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`lv-why-${r.id}`}>Reason for cancelling</label>
            <input id={`lv-why-${r.id}`} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why?" className={`${hrInput} w-40`} disabled={m.isPending} />
            <button type="submit" className={hrBtnDanger} disabled={m.isPending}>{m.isPending ? 'Cancelling…' : 'Cancel leave'}</button>
            <button type="button" className={hrBtnGhost} disabled={m.isPending} onClick={() => setCancelling(false)}>Back</button>
          </form>
        ) : (
          <button type="button" className={hrBtnGhost} aria-label={`Cancel leave ${leaveWhen(r)}`} onClick={() => setCancelling(true)}><X className="h-4 w-4" aria-hidden="true" /> Cancel</button>
        ))}
        {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
      </td>
    </tr>
  );
}

/** One employee's leave: history (newest first), HR applying for them, cancelling, correcting a balance. */
export default function EmployeeLeave({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const [open, setOpen] = useState<null | 'apply' | 'adjust'>(null);
  const list = useHrList<LeaveRequest>(hrKeys.employeeLeave(employeeId), (cursor) => hrApi.employeeLeave(employeeId, cursor));
  const types = useActiveTypes();
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-emp-leave">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="hr-emp-leave" className="font-bold text-gray-900">Leave</h2>
        {!readOnly && !open && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={hrBtnGhost} disabled={!types.types.length} onClick={() => setOpen('apply')}><CalendarPlus className="h-4 w-4" aria-hidden="true" /> Apply leave for them</button>
            <button type="button" className={hrBtnGhost} disabled={!types.types.length} onClick={() => setOpen('adjust')}><Scale className="h-4 w-4" aria-hidden="true" /> Correct a balance</button>
          </div>
        )}
      </div>
      {open === 'apply' && <ApplyForThem employeeId={employeeId} types={types.types} onDone={() => setOpen(null)} />}
      {open === 'adjust' && <CorrectBalance employeeId={employeeId} types={types.types} onDone={() => setOpen(null)} />}
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <p className="text-sm text-gray-500">No leave requests yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${hrTable} min-w-[720px]`}>
            <thead><tr><th className={hrTh}>When</th><th className={hrTh}>Type</th><th className={hrTh}>Reason</th><th className={hrTh}>Status</th><th className={hrTh}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.rows.map((r) => <LeaveRow key={`${r.id}:${r.rev}`} r={r} employeeId={employeeId} readOnly={readOnly} />)}</tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
    </section>
  );
}
