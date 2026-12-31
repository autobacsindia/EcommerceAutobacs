'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { staffKeys } from '@/hooks/queries/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel, todayIST } from '@/lib/hr/format';
import type { HrSettings, OfficeHoursLine } from '@/lib/hr/types';
import { hoursText, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { settingsMessage } from './hrMessages';
import StatusChip from './StatusChip';
import { hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';

/**
 * The company's office hours by date. HR plans a change by its first day; days before it keep
 * the hours they had, so nothing already counted moves. The server checks and has the last word.
 */
export default function OfficeHoursPlan({ settings }: { settings: HrSettings }) {
  const qc = useQueryClient();
  const lines = useOfficeHours();
  const today = todayIST();
  const planned = settings.officeHours ?? [];
  const [f, setF] = useState<OfficeHoursLine>({ from: '', start: '', end: '' });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (next: OfficeHoursLine[]) => hrApi.updateSettings(settings.rev, { officeHours: next }),
    onSuccess: (res) => {
      qc.setQueryData(hrKeys.settings(), res);
      void qc.invalidateQueries({ queryKey: staffKeys.officeHours() });
      setF({ from: '', start: '', end: '' });
      setError('');
      const last = (res.settings.officeHours ?? []).map((l) => `From ${dayLabel(l.from)}: ${hoursText([l], l.from)}`);
      showActionMessage(settingsMessage('general', 'Office hours saved', last.length ? last : ['No planned changes']));
    },
    onError: (err) => {
      const v = describeHrError(err);
      setError(v.message);
      if (v.kind === 'conflict') void qc.invalidateQueries({ queryKey: hrKeys.settings() });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    if (!f.from || !f.start || !f.end) { setError('Pick the first day, the opening time and the closing time.'); return; }
    if (f.from <= today) { setError('New hours can start tomorrow at the earliest, so days already worked keep their hours.'); return; }
    if (f.end <= f.start) { setError('Closing time must be after opening time.'); return; }
    save.mutate([...planned, f]);
  };
  // The line in force today, and the ones still to come.
  const inForce = lines.filter((l) => l.from <= today).pop();
  const shown = lines.filter((l) => l === inForce || l.from > today);

  return (
    <section aria-labelledby="hr-office-hours" className="mb-8">
      <h2 id="hr-office-hours" className="mb-2 text-lg font-bold text-gray-900">Office hours</h2>
      <div className={`${hrCard} p-4 text-sm`}>
        <ul className="space-y-2">
          {shown.map((l) => (
            <li key={l.from} className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-gray-900">{hoursText([l], l.from)}</span>
              {l === inForce ? <StatusChip tone="ok">Now</StatusChip> : <span className="text-gray-600">from {dayLabel(l.from)}</span>}
              {l.from > today && planned.some((p) => p.from === l.from) && (
                <button type="button" className={hrBtnGhost} disabled={save.isPending} aria-label={`Remove the hours from ${dayLabel(l.from)}`}
                  onClick={() => save.mutate(planned.filter((p) => p.from !== l.from))}>Remove</button>
              )}
            </li>
          ))}
        </ul>
        <form noValidate onSubmit={submit} className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-4 sm:items-end">
          <label className="block"><span className="mb-1 block font-medium text-gray-700">New hours from</span>
            <input type="date" min={today} value={f.from} className={hrInput} onChange={(e) => setF((p) => ({ ...p, from: e.target.value }))} /></label>
          <label className="block"><span className="mb-1 block font-medium text-gray-700">Opens</span>
            <input type="time" value={f.start} className={hrInput} onChange={(e) => setF((p) => ({ ...p, start: e.target.value }))} /></label>
          <label className="block"><span className="mb-1 block font-medium text-gray-700">Closes</span>
            <input type="time" value={f.end} className={hrInput} onChange={(e) => setF((p) => ({ ...p, end: e.target.value }))} /></label>
          <button type="submit" className={hrBtnPrimary} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Plan new hours'}</button>
        </form>
        {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      </div>
      <p className="mt-2 text-xs text-gray-500">Late marks, alarms, reminders and deadlines follow these hours from that day. Earlier days keep the hours they had. A shift with its own times keeps them, and the hours customers see are not changed.</p>
    </section>
  );
}
