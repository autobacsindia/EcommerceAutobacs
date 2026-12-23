'use client';

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { leaveWhen } from '@/lib/hr/format';
import type { LeaveDecision, OnDutyRequest } from '@/lib/hr/types';
import { AWAY_LABEL, awayKind } from './EmployeeAway';
import StatusChip from './StatusChip';
import { PersonCell } from './Initials';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh,
} from './HrStates';

const MIN_REASON = 3;

type Decided = { decision: LeaveDecision; request: OnDutyRequest };

const daysLabel = (n: number) => (n === 0.5 ? '½ day' : `${n} ${n === 1 ? 'day' : 'days'}`);

/** A server refusal that carries its own reason (e.g. "overlap approved leave …"). */
const serverReason = (err: unknown): string | null => {
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === 'string' && /overlap|decide your own/i.test(m) ? m : null;
};

/** One request's decision. Never optimistic: the row says Approved/Rejected only after the server answered. */
export function OnDutyDecisionCell({ request, decided, onDecided }: {
  request: OnDutyRequest;
  decided?: Decided;
  onDecided: (d: Decided) => void;
}) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: ({ decision, note }: { decision: LeaveDecision; note: string }) => hrApi.decideOnDuty(request.id, decision, request.rev, note),
    onSuccess: (res, vars) => {
      setError(null);
      onDecided({ decision: vars.decision, request: res.request });
      // The attendance days moved on the server.
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
    },
    onError: (err) => {
      const view = describeHrError(err);
      setError(serverReason(err) ?? view.message);
      if (view.kind === 'conflict' || view.kind === 'notFound') qc.invalidateQueries({ queryKey: hrKeys.onDutyInbox() });
    },
  });

  if (decided) {
    const s = decided.request.status;
    const label = decided.decision === 'rejected' ? 'Rejected' : s === 'approved' ? 'Approved' : 'Approved · next step';
    return <StatusChip tone={decided.decision === 'rejected' ? 'bad' : 'ok'}>{label}</StatusChip>;
  }

  const busy = decide.isPending;
  return (
    <div className="min-w-[13rem] space-y-2">
      {rejecting ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < MIN_REASON) { setError('Please write why, so the employee knows.'); return; }
            decide.mutate({ decision: 'rejected', note: reason.trim() });
          }}
          className="space-y-2"
        >
          <label className="sr-only" htmlFor={`od-reason-${request.id}`}>Reason for rejecting</label>
          <input
            id={`od-reason-${request.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500}
            placeholder="Reason (the employee sees this)" className={hrInput} disabled={busy} autoFocus
          />
          <div className="flex gap-2">
            <button type="submit" className={hrBtnDanger} disabled={busy}>{busy ? 'Rejecting…' : 'Reject request'}</button>
            <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => { setRejecting(false); setError(null); }}>Back</button>
          </div>
        </form>
      ) : (
        <div className="flex gap-2">
          <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => setRejecting(true)}>
            <X className="h-4 w-4" aria-hidden="true" /> Reject
          </button>
          <button type="button" className={hrBtnPrimary} disabled={busy} onClick={() => decide.mutate({ decision: 'approved', note: '' })}>
            <Check className="h-4 w-4" aria-hidden="true" /> {busy ? 'Approving…' : 'Approve'}
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}

/**
 * Requests to work away from the office, waiting for HR. Same approvers and steps as
 * leave. On-duty (customer site, supplier): approving makes the days count as present.
 * Work from home: approving lets them clock in and out from home; the clock still counts.
 */
export default function OnDutyInbox() {
  const list = useHrList<OnDutyRequest>(hrKeys.onDutyInbox(), (cursor) => hrApi.onDutyInbox(cursor));
  const [decided, setDecided] = useState<Record<string, Decided>>({});

  return (
    <section className="mt-8 max-w-6xl" aria-labelledby="on-duty-heading">
      <h2 id="on-duty-heading" className="text-lg font-semibold text-gray-900">Work from home and on-duty requests</h2>
      <p className="mb-3 text-sm text-gray-500">Waiting for HR, newest first. Someone working from home today cannot clock in until this is approved.</p>
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title="Nothing waiting">Requests from the RV Team app arrive here.</HrEmpty>
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={hrTable}>
            <thead>
              <tr>
                <th className={hrTh}>Employee</th><th className={hrTh}>Type</th><th className={hrTh}>When</th><th className={hrTh}>Days</th>
                <th className={hrTh}>Where / what</th><th className={hrTh}>Decision</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.id}>
                  <td className={hrTd}>
                    <PersonCell name={r.employeeName || 'Employee'} sub={r.employeeCode} />
                    {r.status === 'pending_head' && <span className="mt-1 inline-block"><StatusChip tone="warn">Team head has not decided</StatusChip></span>}
                  </td>
                  <td className={hrTd}><StatusChip tone="info">{AWAY_LABEL[awayKind(r)]}</StatusChip></td>
                  <td className={hrTd}>{leaveWhen({ from: r.from, to: r.to, firstHalfOnly: r.session === 'first_half', secondHalfOnly: r.session === 'second_half' })}</td>
                  <td className={hrTd}>{daysLabel(r.dayCount)}</td>
                  <td className={`${hrTd} max-w-xs`}>
                    {r.place && <span className="block font-medium">{r.place}</span>}
                    <span className="line-clamp-2">{r.reason || '—'}</span>
                  </td>
                  <td className={hrTd}>
                    <OnDutyDecisionCell request={r} decided={decided[r.id]} onDecided={(d) => setDecided((p) => ({ ...p, [r.id]: d }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">Work from home: they clock in and out from home, with the usual late and half-day rules. On-duty: the days count as present, with no late mark for the half spent away. Neither uses leave. Rejecting needs a reason, which the employee sees in the app. HR cannot decide their own request.</p>
    </section>
  );
}
