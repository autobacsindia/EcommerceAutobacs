'use client';

import { useRef, useState, type FormEvent } from 'react';
import { House, X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { leaveWhen, todayIST } from '@/lib/hr/format';
import type { AwayKind, OnDutyRequest, OnDutySession } from '@/lib/hr/types';
import { DateField } from '@/components/ui/DateField';
import StatusChip from './StatusChip';
import { LEAVE_STATUS } from './EmployeeLeave';
import { useHrList } from './useHrList';
import { HrErrorState, HrLoadMore, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh } from './HrStates';

export const AWAY_LABEL: Record<AwayKind, string> = { work_from_home: 'Work from home', on_duty: 'On-duty' };
/** Older rows and older servers send no kind: they are on-duty. */
export const awayKind = (r: { kind?: AwayKind }): AwayKind => (r.kind === 'work_from_home' ? 'work_from_home' : 'on_duty');

const newId = () => `hrw-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 64);

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  // Under employees(): this list, the attendance month and the balances.
  qc.invalidateQueries({ queryKey: hrKeys.employees() });
  qc.invalidateQueries({ queryKey: hrKeys.leave() });
};

function AddHomeDays({ employeeId, onDone }: { employeeId: string; onDone: (r: OnDutyRequest | null) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ from: todayIST(), to: todayIST(), session: 'full' as OnDutySession, reason: 'Working from home' });
  const [error, setError] = useState<string | null>(null);
  // One id per filled-in form: a double click or a retry is one request.
  const idRef = useRef(newId());
  const set = (patch: Partial<typeof f>) => { setF((cur) => ({ ...cur, ...patch })); idRef.current = newId(); };
  const single = f.from === f.to;
  const m = useMutation({
    mutationFn: () => hrApi.addAwayFor(employeeId, {
      clientRequestId: idRef.current, kind: 'work_from_home', from: f.from, to: f.to, session: single ? f.session : 'full', reason: f.reason.trim(),
    }),
    onSuccess: ({ request }) => { refresh(qc); onDone(request); },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.from || !f.to || f.to < f.from) { setError('The last day must be on or after the first day.'); return; }
    if (f.reason.trim().length < 3) { setError('Say what they will work on.'); return; }
    setError(null);
    m.mutate();
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} aria-label="Add work from home" className="mb-3 grid gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-3">
      <label className="text-xs text-gray-600">First day
        <DateField value={f.from} onChange={(v) => set({ from: v, to: f.to < v ? v : f.to })} className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Last day
        <DateField value={f.to} min={f.from} onChange={(v) => set({ to: v })} className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Part of the day
        <select value={single ? f.session : 'full'} onChange={(e) => set({ session: e.target.value as OnDutySession })} className={hrInput} disabled={busy || !single}>
          <option value="full">Full day</option>
          <option value="first_half">First half</option>
          <option value="second_half">Second half</option>
        </select>
      </label>
      <label className="text-xs text-gray-600 sm:col-span-3">What they will work on
        <input value={f.reason} maxLength={1000} onChange={(e) => set({ reason: e.target.value })} className={hrInput} disabled={busy} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Add work from home'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => onDone(null)}>Close</button>
        <span className="text-xs text-gray-500">They clock in and out from home on these days. Late and half-day rules stay the same.</span>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function AwayRow({ r, readOnly }: { r: OnDutyRequest; readOnly: boolean }) {
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => hrApi.cancelAwayAsHr(r.id, reason.trim()),
    onSuccess: () => { setCancelling(false); refresh(qc); },
    onError: (err) => setError(describeHrError(err).message),
  });
  const live = r.status === 'approved' || r.status === 'pending_head' || r.status === 'pending_hr';
  const when = leaveWhen({ from: r.from, to: r.to, firstHalfOnly: r.session === 'first_half', secondHalfOnly: r.session === 'second_half' });
  const status = LEAVE_STATUS[r.status];
  return (
    <tr>
      <td className={hrTd}>{when}</td>
      <td className={hrTd}>{AWAY_LABEL[awayKind(r)]}</td>
      <td className={`${hrTd} max-w-xs`}>{[r.place, r.reason].filter(Boolean).join(' · ')}</td>
      <td className={hrTd}><StatusChip tone={status.tone}>{status.label}</StatusChip></td>
      <td className={hrTd}>
        {live && !readOnly && (cancelling ? (
          <form
            noValidate
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim().length < 3) { setError('Say why it is being cancelled.'); return; }
              setError(null);
              m.mutate();
            }}
          >
            <input aria-label="Reason for cancelling" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Reason" className={hrInput} disabled={m.isPending} />
            <button type="submit" className={hrBtnDanger} disabled={m.isPending}>{m.isPending ? 'Cancelling…' : 'Cancel these days'}</button>
            <button type="button" className={hrBtnGhost} disabled={m.isPending} onClick={() => { setCancelling(false); setError(null); }}>Back</button>
          </form>
        ) : (
          <button type="button" className={hrBtnGhost} aria-label={`Cancel ${AWAY_LABEL[awayKind(r)]} ${when}`} onClick={() => setCancelling(true)}><X className="h-4 w-4" aria-hidden="true" /> Cancel</button>
        ))}
        {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
      </td>
    </tr>
  );
}

/** One employee's days worked away from the office: work from home and on-duty. HR can add home days. */
export default function EmployeeAway({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState<OnDutyRequest | null>(null);
  const list = useHrList<OnDutyRequest>(hrKeys.employeeAway(employeeId), (cursor) => hrApi.employeeAway(employeeId, cursor));
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-emp-away">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="hr-emp-away" className="font-bold text-gray-900">Work from home and on-duty</h2>
        {!readOnly && !adding && (
          <button type="button" className={hrBtnGhost} onClick={() => { setSaved(null); setAdding(true); }}><House className="h-4 w-4" aria-hidden="true" /> Add work from home</button>
        )}
      </div>
      {adding && <AddHomeDays employeeId={employeeId} onDone={(r) => { setAdding(false); setSaved(r); }} />}
      {saved && (
        <p role="status" className="mb-2 text-sm text-emerald-700">
          {saved.status === 'approved' ? 'Added. They can clock in from home on those days.' : 'Saved. Another HR person or an admin must approve it.'}
        </p>
      )}
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <p className="text-sm text-gray-500">None yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${hrTable} min-w-[640px]`}>
            <thead><tr><th className={hrTh}>When</th><th className={hrTh}>Type</th><th className={hrTh}>Work</th><th className={hrTh}>Status</th><th className={hrTh}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.rows.map((r) => <AwayRow key={`${r.id}:${r.rev}`} r={r} readOnly={readOnly} />)}</tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
    </section>
  );
}
