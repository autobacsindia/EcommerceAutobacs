'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { formatDueTime } from '@/components/tasks/types';
import { addDays, dayLabel, longDayLabel } from '@/lib/monthGrid';
import { useAvailability } from './api';
import { minutes, minutesBetween } from './timeLayout';

const FROM_HOUR = 8;
const TO_HOUR = 20;
const HOURS = Array.from({ length: TO_HOUR - FROM_HOUR }, (_, n) => FROM_HOUR + n);
const DAYS_ASKED = 14;
const USUAL_MIN = 60;
const part = (min: number) => Math.min(Math.max(((min - FROM_HOUR * 60) / ((TO_HOUR - FROM_HOUR) * 60)) * 100, 0), 100);
const block = (start: string, end: string) => ({ left: `${part(minutes(start))}%`, width: `${part(minutes(end)) - part(minutes(start))}%` });
type Time = { day: string; startTime: string; endTime: string };

/** The people on a meeting side by side, for one day, and the first times that suit all of them. */
export default function FindTime({ ask, day, today, startTime, endTime, onPick }: {
  ask: { kind: string; audience: object; ignore?: string }; day: string; today: string; startTime: string; endTime: string; onPick: (t: Time) => void;
}) {
  const [shown, setShown] = useState(day);
  // Two weeks at a time, so going from day to day asks once.
  const [from, setFrom] = useState(day);
  const length = Math.min(Math.max(minutesBetween(startTime, endTime) || USUAL_MIN, 15), 480);
  const go = (d: string) => { setShown(d); if (d < from || d > addDays(from, DAYS_ASKED - 1)) setFrom(d); };
  const [seen, setSeen] = useState(day);
  if (seen !== day) { setSeen(day); go(day); }
  const q = useAvailability({ ...ask, from, to: addDays(from, DAYS_ASKED - 1), length });
  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 aria-hidden className="h-4 w-4 animate-spin" /> Looking…</p>;
  if (!q.data) return <Problem>{errorMessage(q.error, 'Could not look up when people are free.')}</Problem>;
  const { people, suggest, closed } = q.data;
  const holiday = closed.find((h) => h.day === shown);
  const picked = shown === day && startTime && endTime && endTime > startTime;
  return (
    <div className="space-y-3 rounded-lg border border-gray-200 p-3">
      {suggest.length > 0 ? (
        <div>
          <p className="text-sm font-medium text-gray-900">Free for all of them</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {suggest.map((s) => <button key={s.day + s.start} type="button" onClick={() => onPick({ day: s.day, startTime: s.start, endTime: s.end })} className="rounded-full border border-[#0a6b3b] bg-white px-3 py-1.5 text-sm font-medium text-[#0a6b3b] hover:bg-[#e2f3e9]">{dayLabel(s.day)}, {formatDueTime(s.start)}</button>)}
          </div>
        </div>
      ) : <p className="text-sm text-gray-700">No time in office hours suits all of them in these two weeks.</p>}
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Day before" disabled={shown <= today} onClick={() => go(addDays(shown, -1))} className="rounded-lg p-1.5 text-gray-700 hover:bg-gray-100 disabled:opacity-40"><ChevronLeft aria-hidden className="h-4 w-4" /></button>
        <button type="button" aria-label="Day after" onClick={() => go(addDays(shown, 1))} className="rounded-lg p-1.5 text-gray-700 hover:bg-gray-100"><ChevronRight aria-hidden className="h-4 w-4" /></button>
        <span aria-live="polite" className="text-sm font-medium text-gray-900">{longDayLabel(shown)}{holiday && ` · ${holiday.name}`}</span>
      </div>
      <div className="max-h-64 overflow-auto">
        <div className="min-w-[30rem]">
          <div aria-hidden className="ml-28 flex text-[10px] text-gray-600">{HOURS.map((h) => <span key={h} className="flex-1">{h % 12 || 12}{h < 12 ? 'am' : 'pm'}</span>)}</div>
          <ul>
            {people.map((p) => {
              const away = p.away.find((a) => a.day === shown);
              const busy = p.busy.filter((b) => b.day === shown);
              const said = [away && (away.half ? 'away for half the day' : 'away'), ...busy.map((b) => `busy ${formatDueTime(b.start)} to ${formatDueTime(b.end)}`)].filter(Boolean).join(', ') || 'free';
              return (
                <li key={p.id} className="flex items-center">
                  <span className="w-28 shrink-0 truncate pr-2 text-xs text-gray-900">{p.name}<span className="sr-only">: {said}</span></span>
                  <div aria-hidden title={said} className="relative h-7 flex-1 border-b border-gray-200" style={{ backgroundImage: `repeating-linear-gradient(to right, var(--color-gray-200) 0 1px, transparent 1px ${100 / HOURS.length}%)` }}>
                    {away && <span className="absolute inset-y-1 left-0 right-0 rounded bg-[#fdeeda] px-1.5 text-[10px] leading-5 text-[#8a3c05]">{away.half ? 'Away half the day' : 'Away'}</span>}
                    {busy.map((b) => <span key={b.start} className="absolute inset-y-1 overflow-hidden rounded bg-[#4b5563] px-1 text-[10px] leading-5 text-[#ffffff]" style={block(b.start, b.end)}>{minutesBetween(b.start, b.end) >= 60 && "Busy"}</span>)}
                    {picked && <span className="absolute inset-y-0 border-x-2 border-[#0a6b3b] bg-[#0a6b3b]/15" style={block(startTime, endTime)} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <p className="text-xs text-gray-600">It shows only that someone is busy or away, not why.</p>
    </div>
  );
}
