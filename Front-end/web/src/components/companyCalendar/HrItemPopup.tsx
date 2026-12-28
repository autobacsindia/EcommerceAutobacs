'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import DateField from '@/components/ui/DateField';
import { errorMessage } from '@/components/staff/sales/types';
import { DANGER, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { hrApi } from '@/lib/hr/api';
import { longDayLabel } from '@/lib/monthGrid';
import { setSalaryDate } from './api';
import { HolidayPanel } from './HrForms';
import { LAYERS, whenText, type HrItem } from './types';

/** A holiday, an absence, a home day or the salary date. HR and admin change holidays and the salary date here. */
export default function HrItemPopup({ item, onSaved, onDirty, onClose }: { item: HrItem; onSaved: (text: string) => void; onDirty: () => void; onClose: () => void }) {
  const look = LAYERS[item.category];
  /** On HR's day list: a holiday, or a home day for everyone. */
  const listed = item.category === 'holiday' || !!item.everyone;
  const [mode, setMode] = useState<'view' | 'edit' | 'remove'>('view');
  const [date, setDate] = useState(item.day);
  const remove = useMutation({ mutationFn: () => hrApi.deleteHoliday(item.id), onSuccess: () => onSaved(item.everyone ? 'Home day removed.' : 'Holiday removed.') });
  const salary = useMutation({ mutationFn: (next: string | null) => setSalaryDate(item.id, { date: next, was: item.day }), onSuccess: () => onSaved('Salary date saved.') });

  if (mode === 'edit' && listed) {
    return <HolidayPanel day={item.day} onSaved={onSaved} onDirty={onDirty} onClose={() => setMode('view')}
      existing={{ id: item.id, date: item.day, year: Number(item.day.slice(0, 4)), name: item.title, kind: item.everyone ? 'work_from_home' : 'holiday', sites: item.sites ?? [], optional: !!item.optional, updatedAt: item.updatedAt }} />;
  }
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-gray-800"><span aria-hidden className="rounded p-1 text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-4 w-4" /></span>{look.one}</p>
      <h3 className="break-words text-base font-semibold text-gray-900">{item.title}</h3>
      <p className="text-sm text-gray-800">{item.half ? `${longDayLabel(item.day)}, half day` : whenText(item)}</p>
      {item.category === 'holiday' && item.optional && <p className="text-sm text-gray-700">Optional holiday: staff may take it, the office stays open.</p>}
      {item.everyone && <p className="text-sm text-gray-700">A normal working day for everyone, from home. Clock in from home as usual.</p>}
      {listed && !!item.sites?.length && <p className="text-sm text-gray-700">Only for some work sites.</p>}
      {(item.category === 'leave' || (item.category === 'home' && !item.everyone)) && (item.employeeId
        ? <p className="text-sm"><Link href={`/hr/employees/${item.employeeId}`} className="font-semibold text-[#0a6b3b] underline">Open {item.mine ? 'my' : `${item.person}’s`} HR page</Link> to see or cancel it.</p>
        : item.mine && <p className="text-sm text-gray-700">To cancel it, use the RV Team app or ask HR.</p>)}
      {item.category === 'salary' && item.can.edit && (item.chosen
        ? <p className="text-sm text-gray-700">Set by HR for this month. The usual date is {longDayLabel(item.usual ?? item.day)}.</p>
        : item.usual !== item.day && <p className="text-sm text-gray-700">The usual date, {longDayLabel(item.usual ?? item.day)}, is a Sunday or a holiday, so this is the working day before.</p>)}

      {item.can.edit && listed && (mode === 'remove' ? (
        <div className="space-y-2 rounded-lg bg-red-50 p-3 text-sm text-red-900">
          <p>{item.everyone ? 'Remove this home day? It becomes a normal office day' : 'Remove this holiday? The day becomes a working day again'}{!item.everyone && item.day < new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10) && ', and people who did not work may show as absent'}.</p>
          {remove.isError && <Problem>{errorMessage(remove.error, 'Could not remove it. Try again.')}</Problem>}
          <div className="flex gap-2"><button type="button" className={DANGER} disabled={remove.isPending} onClick={() => remove.mutate()}>Yes, remove</button><button type="button" className={PLAIN} onClick={() => setMode('view')}>No</button></div>
        </div>
      ) : (
        <div className="flex gap-2"><button type="button" className={PRIMARY} onClick={() => setMode('edit')}>Change</button><button type="button" className={DANGER} onClick={() => setMode('remove')}>Remove</button></div>
      ))}
      {item.can.edit && item.category === 'salary' && (mode === 'edit' ? (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (date && !salary.isPending) salary.mutate(date); }}>
          <DateField value={date} onChange={(v) => { setDate(v); onDirty(); }} aria-label="Salary date for this month" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          <p className="text-xs text-gray-600">Only this month changes.</p>
          <div className="flex flex-wrap gap-2"><button type="submit" className={PRIMARY} disabled={salary.isPending || !date}>Save</button><button type="button" className={PLAIN} onClick={() => setMode('view')}>Back</button></div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2"><button type="button" className={PRIMARY} onClick={() => setMode('edit')}>Change this month</button>
          {item.chosen && <button type="button" className={PLAIN} disabled={salary.isPending} onClick={() => salary.mutate(null)}>Use the usual date</button>}</div>
      ))}
      {salary.isError && <Problem>{errorMessage(salary.error, 'Could not save. Check your internet and try again.')}</Problem>}
      {mode === 'view' && <button type="button" className={PLAIN} onClick={onClose}>Close</button>}
    </div>
  );
}
