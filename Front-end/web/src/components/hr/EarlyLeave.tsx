'use client';

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel } from '@/lib/hr/format';
import type { EarlyLeaveRequest, LeaveDecision } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { PersonCell } from './Initials';
import { LEAVE_STATUS } from './EmployeeLeave';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh,
} from './HrStates';

/** '15:30' → '3:30 PM' */
export const clock12 = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
/** 90 → '1 h 30 min early' */
export const earlyLabel = (minutes: number): string =>
  `${[Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ')} early`;

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  // The attendance day may have moved on the server.
  qc.invalidateQueries({ queryKey: hrKeys.employees() });
  qc.invalidateQueries({ queryKey: hrKeys.earlyLeaveInbox() });
  qc.invalidateQueries({ queryKey: hrKeys.earlyLeaveBadge() });
};

/** A reason the employee sees, then the button that uses it. */
function ReasonForm({ label, action, busyText, busy, onSubmit, onBack }: {
  label: string; action: string; busyText: string; busy: boolean; onSubmit: (reason: string) => void; onBack: () => void;
}) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  return (
    <form
      noValidate className="space-y-2"
      onSubmit={(e) => { e.preventDefault(); const r = reason.trim(); setProblem(r.length < 3); if (r.length >= 3) onSubmit(r); }}
    >
      <input aria-label={label} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Reason" className={hrInput} disabled={busy} autoFocus />
      <div className="flex gap-2">
        <button type="submit" className={hrBtnDanger} disabled={busy}>{busy ? busyText : action}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onBack}>Back</button>
      </div>
      {problem && <p role="alert" className="text-xs text-red-700">Please write why.</p>}
    </form>
  );
}

/** Never optimistic: the row leaves the list only after the server answered and the list was read again. */
function DecisionCell({ request }: { request: EarlyLeaveRequest }) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const decide = useMutation({
    mutationFn: ({ decision, note }: { decision: LeaveDecision; note: string }) => hrApi.decideEarlyLeave(request.id, decision, request.rev, note),
    onSettled: () => refresh(qc),
  });
  const busy = decide.isPending;
  if (decide.isSuccess) {
    const ok = decide.data.request.status === 'approved';
    return <StatusChip tone={ok ? 'ok' : 'bad'}>{ok ? 'Approved' : 'Rejected'}</StatusChip>;
  }
  return (
    <div className="min-w-[13rem] space-y-2">
      {rejecting ? (
        <ReasonForm label="Reason for rejecting" action="Reject request" busyText="Rejecting…" busy={busy} onSubmit={(note) => decide.mutate({ decision: 'rejected', note })} onBack={() => setRejecting(false)} />
      ) : (
        <div className="flex gap-2">
          <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => setRejecting(true)}><X className="h-4 w-4" aria-hidden="true" /> Reject</button>
          <button type="button" className={hrBtnPrimary} disabled={busy} onClick={() => decide.mutate({ decision: 'approved', note: '' })}>
            <Check className="h-4 w-4" aria-hidden="true" /> {busy ? 'Approving…' : 'Approve'}
          </button>
        </div>
      )}
      {decide.isError && <p role="alert" className="text-xs text-red-700">{describeHrError(decide.error).message}</p>}
    </div>
  );
}

/** Requests to go home before closing. One answer decides it: the team head's or HR's. */
export default function EarlyLeaveInbox() {
  const list = useHrList<EarlyLeaveRequest>(hrKeys.earlyLeaveInbox(), (cursor) => hrApi.earlyLeaveInbox(cursor));
  return (
    <section className="mt-8 max-w-6xl" aria-labelledby="early-leave-heading">
      <h2 id="early-leave-heading" className="text-lg font-semibold text-gray-900">Leave early requests</h2>
      <p className="mb-3 text-sm text-gray-500">The team head answers these. You can answer too, for example when the head is away. One answer is enough.</p>
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title="Nothing waiting">Requests from the RV Team app arrive here.</HrEmpty>
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={hrTable}>
            <thead><tr><th className={hrTh}>Employee</th><th className={hrTh}>Day</th><th className={hrTh}>Leaves at</th><th className={hrTh}>Reason</th><th className={hrTh}>Decision</th></tr></thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.id}>
                  <td className={hrTd}>
                    <PersonCell name={r.employeeName || 'Employee'} sub={r.employeeCode} />
                    {r.status === 'pending_head' && <span className="mt-1 inline-block"><StatusChip tone="warn">Waiting for team head</StatusChip></span>}
                  </td>
                  <td className={hrTd}>{dayLabel(r.date)}</td>
                  <td className={hrTd}><span className="block font-medium">{clock12(r.leaveAt)}</span><span className="text-xs text-gray-500">{earlyLabel(r.minutesEarly)}</span></td>
                  <td className={`${hrTd} max-w-xs`}><span className="line-clamp-2">{r.reason}</span></td>
                  <td className={hrTd}><DecisionCell request={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">Approved: no early mark when they clock out at that time or later. Late and half-day rules stay the same. The limits are in Work sites &amp; settings.</p>
    </section>
  );
}

function PersonRow({ r, readOnly }: { r: EarlyLeaveRequest; readOnly: boolean }) {
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const m = useMutation({
    mutationFn: (reason: string) => hrApi.cancelEarlyLeaveAsHr(r.id, reason),
    onSuccess: () => { setCancelling(false); refresh(qc); },
  });
  const live = r.status === 'approved' || r.status === 'pending_head' || r.status === 'pending_hr';
  const status = LEAVE_STATUS[r.status];
  return (
    <tr>
      <td className={hrTd}>{dayLabel(r.date)}</td>
      <td className={hrTd}>{clock12(r.leaveAt)} ({earlyLabel(r.minutesEarly)})</td>
      <td className={`${hrTd} max-w-xs`}>{r.reason}</td>
      <td className={hrTd}><StatusChip tone={status.tone}>{status.label}</StatusChip></td>
      <td className={hrTd}>
        {live && !readOnly && (cancelling
          ? <ReasonForm label="Reason for cancelling" action="Cancel request" busyText="Cancelling…" busy={m.isPending} onSubmit={(v) => m.mutate(v)} onBack={() => setCancelling(false)} />
          : <button type="button" className={hrBtnGhost} aria-label={`Cancel leave early on ${dayLabel(r.date)}`} onClick={() => setCancelling(true)}><X className="h-4 w-4" aria-hidden="true" /> Cancel</button>)}
        {m.isError && <p role="alert" className="mt-1 text-sm text-red-700">{describeHrError(m.error).message}</p>}
      </td>
    </tr>
  );
}

/** One employee's requests, newest first. HR can cancel one; the early mark then counts again. */
export function EmployeeEarlyLeave({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const list = useHrList<EarlyLeaveRequest>(hrKeys.employeeEarlyLeave(employeeId), (cursor) => hrApi.employeeEarlyLeave(employeeId, cursor));
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-emp-early">
      <h2 id="hr-emp-early" className="mb-2 font-bold text-gray-900">Leave early</h2>
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <p className="text-sm text-gray-500">None yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${hrTable} min-w-[640px]`}>
            <thead><tr><th className={hrTh}>Day</th><th className={hrTh}>Leaves at</th><th className={hrTh}>Reason</th><th className={hrTh}>Status</th><th className={hrTh}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.rows.map((r) => <PersonRow key={`${r.id}:${r.rev}`} r={r} readOnly={readOnly} />)}</tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
    </section>
  );
}
