'use client';

import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FIELD, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { newClientId } from '@/components/tasks/types';
import { createCompanyEvent } from './api';
import { USUAL_REMINDER_MIN, usualAudience } from './CompanyEventForm';
import { addMinutes } from './timeLayout';
import { LAYERS, whenText, type CompanyFeed, type CompanyKind, type EventWrite } from './types';

export type Draft = { title: string; kind: CompanyKind; day: string; time?: string; endTime?: string };
const LENGTH_MIN = 60;

/** A title and Save, for the day or hour that was clicked. It starts as a personal event, so nobody is told by accident. */
export default function QuickAdd({ day, time, endTime, you, onSaved, onMore, onDirty }: {
  day: string; time?: string; endTime?: string; you: CompanyFeed['you']; onSaved: (res: EventWrite) => void; onMore: (d: Draft) => void; onDirty: (dirty: boolean) => void;
}) {
  const [clientId] = useState(newClientId);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<CompanyKind>(you.canAdd.includes('personal') ? 'personal' : you.canAdd[0]);
  const [tried, setTried] = useState(false);
  const end = time ? endTime ?? addMinutes(time, LENGTH_MIN) : '';
  const audience = usualAudience(you, kind);
  const sending = useRef(false);
  const save = useMutation({
    mutationFn: () => createCompanyEvent({ clientId, kind, title, day, endDay: day, startTime: time ?? '', endTime: end, repeat: '', repeatUntil: '', reminders: [USUAL_REMINDER_MIN], ...(kind === 'personal' ? {} : { audience }) }),
    onSuccess: onSaved,
    onSettled: () => { sending.current = false; },
  });
  const who = kind === 'personal' ? 'Only you see it.' : audience.mode === 'all' ? 'Everyone in the company sees it and gets a message.' : 'Your whole team sees it and gets a message.';
  return (
    <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); setTried(true); if (title.trim() && !sending.current) { sending.current = true; save.mutate(); } }}>
      <input data-autofocus aria-label="Title" value={title} maxLength={120} placeholder="Add a title" onChange={(e) => { setTitle(e.target.value); onDirty(!!e.target.value); }} className={`${FIELD} text-base`} />
      {you.canAdd.length > 1 && (
        <div role="radiogroup" aria-label="Type" className="flex flex-wrap gap-1.5">
          {[...you.canAdd].sort((a, b) => Number(b === 'personal') - Number(a === 'personal')).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} style={kind === k ? { background: LAYERS[k].soft, color: LAYERS[k].ink, borderColor: LAYERS[k].main } : undefined}
              className="rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700">{LAYERS[k].one}</button>
          ))}
        </div>
      )}
      <p className="text-sm text-gray-800">{whenText({ day, endDay: day, time: time ?? null, endTime: end || null })}</p>
      <p className="text-xs text-gray-600">{who}</p>
      <Problem>{(tried && !title.trim() && 'Add a title.') || (save.isError && errorMessage(save.error, 'Could not save. Check your internet and press Save again.'))}</Problem>
      <div className="flex justify-end gap-2">
        <button type="button" className={PLAIN} onClick={() => onMore({ title, kind, day, time, endTime: end || undefined })}>More options</button>
        <button type="submit" className={PRIMARY} disabled={save.isPending}>Save</button>
      </div>
    </form>
  );
}
