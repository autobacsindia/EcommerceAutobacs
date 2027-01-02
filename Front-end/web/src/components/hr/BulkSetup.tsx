'use client';

/** One attendance setting for several people at once: shift, work sites, or how they clock in. */
import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { hrErrorText } from '@/lib/hr/errors';
import { todayIST } from '@/lib/hr/format';
import type { AttendanceSetup, AttendanceSetupResult } from '@/lib/hr/types';
import { CLOCK_LABEL, type ClockMode, useAttendanceChoices } from './EmployeeForm';
import { hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';

type What = 'shift' | 'sites' | 'clock';
const MAX_PEOPLE = 100;

export default function BulkSetup({ ids, onDone, onCancel }: { ids: string[]; onDone: (failedIds: string[]) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const choices = useAttendanceChoices();
  const [what, setWhat] = useState<What>('shift');
  const [shift, setShift] = useState('');
  const [from, setFrom] = useState(() => todayIST());
  const [sites, setSites] = useState<string[]>([]);
  const [clock, setClock] = useState<ClockMode>('sites');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AttendanceSetupResult | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const set: AttendanceSetup = what === 'shift' ? { shift: shift || null, shiftFrom: from }
        : what === 'sites' ? { workSites: sites } : { manualAttendance: clock === 'hr', anywhereAllowed: clock === 'anywhere' };
      return hrApi.setupMany(ids, set, reason.trim());
    },
    onSuccess: (out) => {
      setResult(out);
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      onDone(out.failed.map((f) => f.id));
    },
    onError: (err) => setError(hrErrorText(err)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ids.length) { setError('Tick the people first.'); return; }
    if (ids.length > MAX_PEOPLE) { setError(`At most ${MAX_PEOPLE} people at a time.`); return; }
    if (what === 'shift' && !from) { setError('Pick the first day.'); return; }
    setError(null);
    setResult(null);
    save.mutate();
  };
  const busy = save.isPending;
  return (
    <form onSubmit={submit} noValidate aria-label="Set up several people" className={`${hrCard} mb-3 space-y-3 p-4`}>
      <p className="text-sm text-gray-700">Tick people in the list, then choose one setting for all of them. <b>{ids.length}</b> ticked.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm"><span className="mb-1 block font-medium text-gray-700">Setting</span>
          <select className={hrInput} value={what} disabled={busy} onChange={(e) => setWhat(e.target.value as What)}>
            <option value="shift">Shift</option><option value="sites">Work sites</option><option value="clock">How they clock in</option>
          </select>
        </label>
        {what === 'shift' && <>
          <label className="text-sm"><span className="mb-1 block font-medium text-gray-700">Shift</span>
            <select className={hrInput} value={shift} disabled={busy} onChange={(e) => setShift(e.target.value)}>
              <option value="">The usual shift</option>
              {choices.shifts.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start}–{s.end})</option>)}
            </select>
          </label>
          <label className="text-sm"><span className="mb-1 block font-medium text-gray-700">First day</span>
            <input type="date" className={hrInput} value={from} disabled={busy} onChange={(e) => setFrom(e.target.value)} />
          </label>
        </>}
        {what === 'clock' && (
          <label className="text-sm sm:col-span-2"><span className="mb-1 block font-medium text-gray-700">How they clock in</span>
            <select className={hrInput} value={clock} disabled={busy} onChange={(e) => setClock(e.target.value as ClockMode)}>
              {Object.entries(CLOCK_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
        )}
        {what === 'sites' && (
          <div role="group" aria-label="Work sites" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm sm:col-span-2">
            {choices.sites.filter((s) => s.active).map((s) => (
              <label key={s.id} className="inline-flex items-center gap-2">
                <input type="checkbox" checked={sites.includes(s.id)} disabled={busy} onChange={(e) => setSites(e.target.checked ? [...sites, s.id] : sites.filter((x) => x !== s.id))} /> {s.name}
              </label>
            ))}
            <span className="text-xs text-gray-500">None ticked = any active site.</span>
          </div>
        )}
      </div>
      {choices.failed && <p className="text-sm text-red-700">Could not load the shifts and sites. Close this and try again.</p>}
      {what === 'shift' && from < todayIST() && <p className="text-sm text-amber-800">The first day is in the past: late marks since then are worked out again with the new times.</p>}
      <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Why (optional)</span>
        <input className={hrInput} value={reason} maxLength={400} disabled={busy} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {result && (
        <div role="status" className="text-sm">
          <p className="text-emerald-800">{result.saved.length} saved.</p>
          {result.failed.length > 0 && <ul className="mt-1 text-red-700">{result.failed.map((f) => <li key={f.id}>{f.name || 'Someone'}: {f.message}</li>)}</ul>}
        </div>
      )}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy || choices.failed}>{busy ? 'Saving…' : `Save for ${ids.length}`}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onCancel}>Close</button>
      </div>
    </form>
  );
}
