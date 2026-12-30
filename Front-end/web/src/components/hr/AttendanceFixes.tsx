'use client';

import { useState, type FormEvent } from 'react';
import { Camera, Check, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel, timeLabel } from '@/lib/hr/format';
import type { AttendanceFix, FixDecision, HeldPunch, HeldPunchDecision } from '@/lib/hr/types';
import { PersonCell } from './Initials';
import { teamLabel } from './EmployeesList';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrField, hrTable, hrTd, hrTh,
} from './HrStates';

export const PUNCH_LABEL: Record<string, string> = {
  in: 'Clock in', out: 'Clock out', break_start: 'Break start', break_end: 'Break end',
};
const HOLD_REASON: Record<string, string> = {
  face: 'Face did not match',
  offline_late: 'Sent late from offline',
  impossible_jump: 'Location jumped too far',
  other_face: 'Looks like a different staff member',
};

/** Why a punch was held, in plain words. Unknown codes read "Needs a look". */
export function holdReasonText(reasons: string[]): string {
  const words = [...new Set(reasons.map((r) => HOLD_REASON[r] ?? 'Needs a look'))];
  return words.length ? words.join(' · ') : 'Needs a look';
}

const who = (r: { employeeName: string; employeeCode: string; employeeTeam: string }) => ({
  name: r.employeeName || 'Employee',
  sub: [r.employeeCode, r.employeeTeam ? teamLabel(r.employeeTeam) : ''].filter(Boolean).join(' · '),
});

/**
 * Shared decide flow for both queues. Nothing changes on screen until the
 * server answers; on a conflict (someone else decided, or the request changed)
 * the list is re-read so HR sees the current state.
 */
function useDecide<V>(listKey: QueryKey, run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: run,
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: listKey }); qc.invalidateQueries({ queryKey: hrKeys.employees() }); },
    onError: (err) => {
      const v = describeHrError(err);
      setError(v.message);
      if (v.kind === 'conflict' || v.kind === 'notFound') qc.invalidateQueries({ queryKey: listKey });
    },
  });
  return { m, error, setError };
}

function RejectForm({ id, busy, onSubmit, onBack, label }: {
  id: string; busy: boolean; label: string; onSubmit: (note: string) => void; onBack: () => void;
}) {
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (note.trim().length < 3) { setErr('Say why (the employee sees this).'); return; }
    setErr(null);
    onSubmit(note.trim());
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`why-${id}`}>Reason for rejecting</label>
      <input id={`why-${id}`} value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why? (employee sees this)" className={`${hrField} w-56`} disabled={busy} />
      <button type="submit" className={hrBtnDanger} disabled={busy}>{busy ? 'Saving…' : label}</button>
      <button type="button" className={hrBtnGhost} disabled={busy} onClick={onBack}>Back</button>
      {err && <p role="alert" className="w-full text-sm text-red-700">{err}</p>}
    </form>
  );
}

function FixRow({ item }: { item: AttendanceFix }) {
  const [rejecting, setRejecting] = useState(false);
  const { m, error } = useDecide(hrKeys.fixes(), (v: { decision: FixDecision; note?: string }) => hrApi.decideFix(item.id, v.decision, item.rev, v.note));
  const busy = m.isPending;
  const p = who(item);
  return (
    <tr>
      <td className={hrTd}><PersonCell name={p.name} sub={p.sub} /></td>
      <td className={hrTd}>{dayLabel(item.date)}</td>
      <td className={`${hrTd} whitespace-nowrap`}>{PUNCH_LABEL[item.punchType] ?? item.punchType} at <span className="font-semibold">{timeLabel(item.at)}</span></td>
      <td className={`${hrTd} max-w-xs break-words`}>{item.reason || '—'}</td>
      <td className={hrTd}>
        {rejecting ? (
          <RejectForm id={item.id} busy={busy} label="Reject request" onBack={() => setRejecting(false)} onSubmit={(note) => m.mutate({ decision: 'reject', note })} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={hrBtnPrimary} disabled={busy} onClick={() => m.mutate({ decision: 'approve' })}>
              <Check className="h-4 w-4" aria-hidden="true" /> {busy ? 'Approving…' : 'Approve'}
            </button>
            <button type="button" className={hrBtnDanger} disabled={busy} onClick={() => setRejecting(true)}><X className="h-4 w-4" aria-hidden="true" /> Reject</button>
          </div>
        )}
        {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
      </td>
    </tr>
  );
}

function HeldPhoto({ id }: { id: string }) {
  const q = useQuery({ queryKey: hrKeys.heldPhoto(id), queryFn: () => hrApi.heldPunchPhoto(id), retry: false, staleTime: 60_000 });
  if (q.isPending) return <p className="text-xs text-gray-500">Loading photo…</p>;
  if (q.isError) return <p className="text-xs text-gray-500">{describeHrError(q.error).kind === 'notFound' ? 'No photo was kept for this one.' : describeHrError(q.error).message}</p>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a short-lived private link; next/image needs a known host
    <img src={q.data.url} alt="Photo taken at the face check" className="mt-2 h-40 w-40 rounded-lg border border-gray-200 object-cover" />
  );
}

function HeldRow({ item }: { item: HeldPunch }) {
  const [rejecting, setRejecting] = useState(false);
  const [showPhoto, setShowPhoto] = useState(false);
  const { m, error } = useDecide(hrKeys.heldPunches(), (v: { decision: HeldPunchDecision; note?: string }) => hrApi.decideHeldPunch(item.id, v.decision, v.note));
  const busy = m.isPending;
  const p = who(item);
  return (
    <tr>
      <td className={hrTd}><PersonCell name={p.name} sub={p.sub} /></td>
      <td className={`${hrTd} whitespace-nowrap`}>{PUNCH_LABEL[item.type] ?? item.type} · {dayLabel(item.date)} {timeLabel(item.at)}</td>
      <td className={hrTd}>
        {holdReasonText(item.reasons)}
        {item.geo.distanceM !== null && <span className="block text-xs text-gray-500">{Math.round(item.geo.distanceM)} m from the work site</span>}
        {item.reasons.includes('face') && (
          showPhoto ? <HeldPhoto id={item.id} /> : (
            <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 underline" onClick={() => setShowPhoto(true)}>
              <Camera className="h-3.5 w-3.5" aria-hidden="true" /> See photo
            </button>
          )
        )}
      </td>
      <td className={hrTd}>
        {rejecting ? (
          <RejectForm id={item.id} busy={busy} label="Reject punch" onBack={() => setRejecting(false)} onSubmit={(note) => m.mutate({ decision: 'reject', note })} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={hrBtnPrimary} disabled={busy} onClick={() => m.mutate({ decision: 'accept' })}>
              <Check className="h-4 w-4" aria-hidden="true" /> {busy ? 'Accepting…' : 'Accept'}
            </button>
            <button type="button" className={hrBtnDanger} disabled={busy} onClick={() => setRejecting(true)}><X className="h-4 w-4" aria-hidden="true" /> Reject</button>
          </div>
        )}
        {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
      </td>
    </tr>
  );
}

export default function AttendanceFixes() {
  const fixes = useHrList<AttendanceFix>(hrKeys.fixes(), (cursor) => hrApi.pendingFixes(cursor));
  const held = useHrList<HeldPunch>(hrKeys.heldPunches(), (cursor) => hrApi.heldPunches(cursor));
  return (
    <div className="max-w-6xl space-y-8">
      <section aria-labelledby="hr-fixes">
        <HrPageHeader title="Attendance fixes" sub="Staff ask from the app to add a missed clock-in or clock-out. Approving adds it and recalculates that day." />
        <h3 id="hr-fixes" className="sr-only">Fix-a-day requests</h3>
        {fixes.isError ? <HrErrorState error={fixes.error} onRetry={() => fixes.refetch()} /> : fixes.isPending ? <HrLoading /> : !fixes.rows.length ? (
          <HrEmpty title="No fix-a-day requests waiting">New requests from the RV Team app show here.</HrEmpty>
        ) : (
          <div className={`${hrCard} overflow-x-auto`}>
            <table className={`${hrTable} min-w-[860px]`}>
              <thead><tr><th className={hrTh}>Employee</th><th className={hrTh}>Day</th><th className={hrTh}>Asks to add</th><th className={hrTh}>Reason</th><th className={hrTh}>Decision</th></tr></thead>
              <tbody>{fixes.rows.map((f) => <FixRow key={`${f.id}:${f.rev}`} item={f} />)}</tbody>
            </table>
            <HrLoadMore hasMore={!!fixes.hasNextPage} loading={fixes.isFetchingNextPage} onClick={() => fixes.fetchNextPage()} />
          </div>
        )}
      </section>

      <section aria-labelledby="hr-held">
        <h3 id="hr-held" className="mb-1 text-base font-semibold text-gray-900">Held clock-ins</h3>
        <p className="mb-3 text-sm text-gray-500">Punches the app could not confirm on its own: the face did not match, it was sent late from offline, or the location jumped. They do not count until accepted.</p>
        {held.isError ? <HrErrorState error={held.error} onRetry={() => held.refetch()} /> : held.isPending ? <HrLoading /> : !held.rows.length ? (
          <HrEmpty title="No held clock-ins">Nothing is waiting for a check.</HrEmpty>
        ) : (
          <div className={`${hrCard} overflow-x-auto`}>
            <table className={`${hrTable} min-w-[760px]`}>
              <thead><tr><th className={hrTh}>Employee</th><th className={hrTh}>Punch</th><th className={hrTh}>Why held</th><th className={hrTh}>Decision</th></tr></thead>
              <tbody>{held.rows.map((h) => <HeldRow key={h.id} item={h} />)}</tbody>
            </table>
            <HrLoadMore hasMore={!!held.hasNextPage} loading={held.isFetchingNextPage} onClick={() => held.fetchNextPage()} />
          </div>
        )}
      </section>
      <p className="text-xs text-gray-500">You can&rsquo;t decide your own requests; another HR person or an admin does. A month that is locked for payroll can&rsquo;t be changed here.</p>
    </div>
  );
}
