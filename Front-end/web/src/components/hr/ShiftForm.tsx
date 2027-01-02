'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { hrErrorText } from '@/lib/hr/errors';
import type { Shift } from '@/lib/hr/types';
import { hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Add a shift, or change its name, times and weekly off. New times count from today; earlier days keep theirs. */
export default function ShiftForm({ shift, onClose }: { shift?: Shift; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: shift?.name ?? '', start: shift?.start ?? '', end: shift?.end ?? '', weeklyOff: shift?.weeklyOff ?? [0], active: shift?.active ?? true });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const { active, ...rest } = { ...f, name: f.name.trim() };
      if (shift) await hrApi.updateShift(shift.id, shift.rev, { ...rest, active });
      else await hrApi.createShift(rest);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: hrKeys.shifts() }); onClose(); },
    onError: (err) => setError(hrErrorText(err)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim() || !f.start || !f.end) { setError('Give the shift a name, a start and an end.'); return; }
    setError(null);
    save.mutate();
  };
  const busy = save.isPending;
  return (
    <form onSubmit={submit} noValidate aria-label={shift ? `Change ${shift.name}` : 'New shift'} className={`${hrCard} space-y-3 p-4 text-sm`}>
      <label className="block"><span className="mb-1 block font-medium text-gray-700">Name</span>
        <input className={hrInput} value={f.name} maxLength={60} disabled={busy} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="For example: Early shift" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label><span className="mb-1 block font-medium text-gray-700">Starts</span><input type="time" className={hrInput} value={f.start} disabled={busy} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
        <label><span className="mb-1 block font-medium text-gray-700">Ends</span><input type="time" className={hrInput} value={f.end} disabled={busy} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
      </div>
      <fieldset><legend className="mb-1 font-medium text-gray-700">Weekly off</legend>
        <div className="flex flex-wrap gap-3">
          {DAYS.map((d, i) => (
            <label key={d} className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={f.weeklyOff.includes(i)} disabled={busy} onChange={(e) => setF({ ...f, weeklyOff: e.target.checked ? [...f.weeklyOff, i].sort() : f.weeklyOff.filter((x) => x !== i) })} /> {d}
            </label>
          ))}
        </div>
      </fieldset>
      {shift && !shift.isDefault && (
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} disabled={busy} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can be given to people</label>
      )}
      {shift && <p className="text-xs text-gray-500">New times count from today for everyone on this shift. Earlier days keep the old times.</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save shift'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
