'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, HelpCircle, X } from 'lucide-react';
import { FIELD, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { dayLabel } from '@/lib/monthGrid';
import { replyToCompanyEvent } from './api';
import type { Answer, CompanyEvent, CompanyOccurrence, Reply } from './types';

const CHOICES: { key: Answer; label: string }[] = [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }, { key: 'maybe', label: 'Maybe' }];
export const ANSWER_WORDS: Record<Answer, string> = { yes: 'Coming', maybe: 'Maybe', no: 'Not coming' };

/** Each person's answer for the date that is open: their own for that date, else the one for all dates. */
export function answersFor(replies: Reply[], on?: CompanyOccurrence): Reply[] {
  const out = new Map<string, Reply>();
  for (const r of replies) if (!r.onDay && !on?.moved) out.set(r.id, r);
  for (const r of replies) if (r.onDay && r.onDay === on?.onDay) out.set(r.id, r);
  return [...out.values()];
}

/** "Going?" under an event somebody else made. */
export function ReplyBar({ e, on, me, onSaved }: { e: CompanyEvent; on?: CompanyOccurrence; me: string; onSaved: (event: CompanyEvent) => void }) {
  const mine = answersFor(e.replies ?? [], on).find((r) => r.id === me);
  const repeats = !!e.repeat && !!on;
  const [all, setAll] = useState(false);
  const [note, setNote] = useState(mine?.note ?? '');
  const save = useMutation({
    mutationFn: (answer: Answer | '') => replyToCompanyEvent(e.id, { answer, note, ...(repeats && !all ? { onDay: on.onDay } : {}) }),
    onSuccess: (res) => onSaved(res.event),
  });
  return (
    <fieldset className="space-y-2 rounded-lg bg-gray-50 p-3">
      <legend className="sr-only">Are you coming?</legend>
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden className="mr-1 text-sm font-medium text-gray-900">Coming?</span>
        {CHOICES.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={mine?.answer === key} disabled={save.isPending} onClick={() => save.mutate(mine?.answer === key && (mine.note ?? '') === note ? '' : key)}
            className="inline-flex min-h-9 items-center gap-1 rounded-full border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-800 aria-pressed:border-[#0a6b3b] aria-pressed:bg-[#e2f3e9] aria-pressed:text-[#075030] disabled:opacity-60">
            {mine?.answer === key && (key === 'yes' ? <Check aria-hidden className="h-4 w-4" /> : key === 'no' ? <X aria-hidden className="h-4 w-4" /> : <HelpCircle aria-hidden className="h-4 w-4" />)}{label}</button>
        ))}
      </div>
      <input aria-label="Note for the organiser (optional)" value={note} maxLength={200} onChange={(ev) => setNote(ev.target.value)} placeholder="Note to the organiser (optional)" className={FIELD} />
      {repeats && <label className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" className="h-4 w-4" checked={all} onChange={(ev) => setAll(ev.target.checked)} /> For every date, not only {dayLabel(on.day)}</label>}
      <Problem>{save.isError && errorMessage(save.error, 'Could not save your answer. Try again.')}</Problem>
    </fieldset>
  );
}

/** Who has answered, and what. */
export function Answers({ e, on }: { e: CompanyEvent; on?: CompanyOccurrence }) {
  const list = answersFor(e.replies ?? [], on);
  if (!list.length) return null;
  const waiting = e.audience.people.filter((p) => !list.some((r) => r.id === p.id) && p.name !== e.createdByName);
  return (
    <div className="space-y-1 text-sm text-gray-900">
      {(['yes', 'maybe', 'no'] as Answer[]).map((a) => {
        const who = list.filter((r) => r.answer === a);
        return who.length > 0 && <p key={a}><b className="font-medium">{ANSWER_WORDS[a]} ({who.length}):</b> {who.map((r) => `${r.name}${r.note ? ` (${r.note})` : ''}`).join(', ')}</p>;
      })}
      {waiting.length > 0 && <p className="text-gray-600">No answer yet: {waiting.map((p) => p.name).join(', ')}</p>}
    </div>
  );
}
