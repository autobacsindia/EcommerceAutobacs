'use client';

import { clock, hoursOn, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import DateField from '@/components/ui/DateField';
import { errorMessage } from '@/components/staff/sales/types';
import { newClientId, timeIST, todayIST } from '@/components/tasks/types';
import { conflictOf, createEvent, updateEvent } from './api';
import LeadPicker from './LeadPicker';
import { FIELD, LABEL, PLAIN, PRIMARY, Problem } from './Popup';
import {
  CATEGORIES, COLOURS, COLOUR_KEYS, EVENT_CATEGORIES, REMINDERS,
  type CalendarMonth, type CalendarPerson, type Colour, type EventCategory, type EventDetail, type EventWrite, type LeadPick,
} from './types';

const TITLE_MAX = 120;
const DETAILS_MAX = 2000;
const HINTS: Partial<Record<EventCategory, string>> = {
  due: 'A note to remind you to collect. It does not change any order or payment.',
};

/** Opening time (`open`), or the next full hour when the day is today and that has gone. */
export function firstTime(day: string, now = new Date(), open = '10:00'): string {
  if (day !== todayIST(now)) return open;
  const next = Number(timeIST(now).slice(0, 2)) + 1;
  return next <= Number(open.slice(0, 2)) ? open : `${String(Math.min(next, 23)).padStart(2, '0')}:00`;
}

/**
 * Create or change one event. `existing` = editing; `moveOnly` = someone else made it, so
 * only its date, time and reminder can change. Nothing is shown as saved until the server says so.
 */
export default function EventForm({ day, you, people, existing, moveOnly = false, onSaved, onDirty, onCancel }: {
  day: string;
  you: CalendarMonth['you'];
  people: CalendarPerson[];
  existing?: EventDetail;
  moveOnly?: boolean;
  onSaved: (res: EventWrite) => void;
  onDirty: () => void;
  onCancel: () => void;
}) {
  // One id per form: a double tap, or a retry after a lost answer, makes one event.
  const [clientId] = useState(newClientId);
  const [rev, setRev] = useState(existing?.rev ?? 0);
  const [theirs, setTheirs] = useState<EventDetail | null>(null);
  const [f, setF] = useState(() => ({
    title: existing?.title ?? '',
    category: existing?.category ?? ('follow_up' as EventCategory),
    colour: existing?.colour ?? null as Colour | null,
    day: existing?.day ?? day,
    allDay: existing ? !existing.time : false,
    startTime: existing?.time ?? null as string | null, // null = not touched: the suggestion below
    endTime: existing?.endTime ?? '',
    wholeTeam: existing?.wholeTeam ?? false,
    assigneeIds: existing ? existing.people.map((p) => p.id) : you.role === 'head' || you.role === 'member' ? [you.id] : [],
    customerName: existing?.customer?.name ?? '',
    customerPhone: existing?.customer?.phone ?? '',
    reminderMin: existing ? existing.reminderMin : 10,
    description: existing?.description ?? '',
  }));
  const hours = hoursOn(useOfficeHours(), f.day);
  const open = hours?.start ?? '10:00';
  const startTime = f.startTime ?? firstTime(f.day, new Date(), open);
  const [lead, setLead] = useState<LeadPick | null>(null);
  const set = (change: Partial<typeof f>) => { setF((was) => ({ ...was, ...change })); onDirty(); };

  // Everyone it can go to, plus whoever is already on it (they may have left).
  const choices = [
    { id: you.id, name: 'Me' },
    ...people.filter((p) => p.id !== you.id && !p.left),
    ...(existing?.people ?? []).filter((p) => p.id !== you.id && !people.some((x) => x.id === p.id && !x.left)).map((p) => ({ ...p, left: true })),
  ];

  // A second tap in the same instant comes before `isPending` is drawn: stop it here.
  const sending = useRef(false);
  const save = useMutation({
    onMutate: () => { sending.current = true; },
    onSettled: () => { sending.current = false; },
    mutationFn: (useRev: number) => {
      const time = { day: f.day, startTime: f.allDay ? '' : startTime, endTime: f.allDay ? '' : f.endTime };
      if (lead) return createEvent({ clientId, title: f.title.trim() || `Follow up with ${lead.name}`, category: f.category, ...time, lead: { kind: lead.kind, id: lead.id } });
      if (moveOnly && existing) return updateEvent(existing.id, { rev: useRev, ...time, reminderMin: f.reminderMin });
      const body = {
        ...time, title: f.title, category: f.category, colour: f.colour ?? '', description: f.description, reminderMin: f.reminderMin,
        customer: { name: f.customerName, phone: f.customerPhone },
        ...(you.canAssign && (f.wholeTeam ? { wholeTeam: true } : { wholeTeam: false, assigneeIds: f.assigneeIds })),
      };
      return existing ? updateEvent(existing.id, { rev: useRev, ...body }) : createEvent({ clientId, ...body });
    },
    onSuccess: onSaved,
    onError: (e) => { const now = conflictOf(e); if (now) { setTheirs(now); setRev(now.rev); } },
  });

  const problem = !f.day ? 'Pick a date.'
    : !f.allDay && !startTime ? 'Pick a time, or tick All day.'
    : lead && f.allDay ? 'A lead follow-up needs a time.'
    : !lead && !moveOnly && !f.title.trim() ? 'Add a title.'
    : !lead && you.canAssign && !moveOnly && !f.wholeTeam && f.assigneeIds.length === 0 ? 'Pick who it is for.'
    : !f.allDay && f.endTime && f.endTime <= startTime ? 'The end time must be after the start time.' : '';
  const [tried, setTried] = useState(false);
  const picksLead = !existing && (f.category === 'follow_up' || f.category === 'lead') && you.role !== 'marketing';

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!problem && !sending.current) { sending.current = true; save.mutate(rev); }
    }}>
      {theirs && (
        <div role="alert" className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p>Someone else changed this while you had it open. It is now “{theirs.title}”. Your changes are not saved yet.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PLAIN} disabled={!!problem || save.isPending} onClick={() => { setTheirs(null); save.mutate(rev); }}>Save mine</button>
            <button type="button" className={PLAIN} onClick={onCancel}>Keep theirs</button>
          </div>
        </div>
      )}
      {!moveOnly && (
        <>
          <div>
            <label htmlFor="cal-title" className={LABEL}>Title</label>
            <input id="cal-title" data-autofocus value={f.title} maxLength={TITLE_MAX} onChange={(e) => set({ title: e.target.value })}
              placeholder={lead ? `Follow up with ${lead.name}` : 'e.g. Call about the body kit'} className={FIELD} />
          </div>
          <fieldset>
            <legend className={LABEL}>Type</legend>
            <div role="radiogroup" aria-label="Type" className="mt-1.5 flex flex-wrap gap-2">
              {EVENT_CATEGORIES.map((c) => {
                const look = COLOURS[CATEGORIES[c].colour];
                const on = f.category === c;
                return (
                  <button key={c} type="button" role="radio" aria-checked={on} onClick={() => { set({ category: c, colour: null }); if (c !== 'follow_up' && c !== 'lead') setLead(null); }}
                    style={on ? { background: look.soft, color: look.ink, borderColor: look.main } : undefined}
                    className="rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700">{CATEGORIES[c].one}</button>
                );
              })}
            </div>
            {HINTS[f.category] && <p className="mt-1 text-xs text-gray-600">{HINTS[f.category]}</p>}
          </fieldset>
        </>
      )}
      {picksLead && (lead ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
          <p className="text-gray-800"><b>{lead.name}</b>{lead.about && ` · ${lead.about}`}<br />
            <span className="text-xs text-gray-600">Saving moves the next follow-up on this lead{lead.holder && !lead.holder.mine ? `, for ${lead.holder.name}` : ''}. The lead page shows the same date. {hours && `Follow-up times are ${clock(hours.start)} to ${clock(hours.end)}, Monday to Saturday.`}</span></p>
          <button type="button" className="shrink-0 text-sm font-medium text-blue-700 hover:underline" onClick={() => setLead(null)}>Remove</button>
        </div>
      ) : <LeadPicker onPick={(l) => { setLead(l); set({ allDay: false }); }} />)}

      <fieldset className="space-y-2">
        <legend className={LABEL}>When</legend>
        <div className="flex flex-wrap items-start gap-3">
          <DateField value={f.day} onChange={(v) => set({ day: v })} aria-label="Date" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          {!f.allDay && (
            <div className="flex items-center gap-2">
              <input type="time" aria-label="Start time" value={startTime} onChange={(e) => set({ startTime: e.target.value })} className="rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm" />
              {!lead && <><span className="text-sm text-gray-600">to</span>
                <input type="time" aria-label="End time (optional)" value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} className="rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm" /></>}
            </div>
          )}
        </div>
        {!lead && <label className="inline-flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" checked={f.allDay} onChange={(e) => set({ allDay: e.target.checked })} className="h-4 w-4" /> All day</label>}
      </fieldset>

      {!lead && !moveOnly && you.canAssign && (
        <fieldset>
          <legend className={LABEL}>Assigned to</legend>
          <div className="mt-1.5 flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
            <label className="inline-flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" className="h-4 w-4" checked={f.wholeTeam} onChange={(e) => set({ wholeTeam: e.target.checked })} /> Whole sales team</label>
            {!f.wholeTeam && choices.map((p) => (
              <label key={p.id} className="inline-flex items-center gap-2 text-sm text-gray-800">
                <input type="checkbox" className="h-4 w-4" checked={f.assigneeIds.includes(p.id)}
                  onChange={(e) => set({ assigneeIds: e.target.checked ? [...f.assigneeIds, p.id] : f.assigneeIds.filter((x) => x !== p.id) })} />
                {p.name}{'left' in p && p.left ? ' (has left)' : ''}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!lead && !moveOnly && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="cal-cname" className={LABEL}>Customer name (optional)</label>
            <input id="cal-cname" value={f.customerName} maxLength={120} onChange={(e) => set({ customerName: e.target.value })} className={FIELD} /></div>
          <div><label htmlFor="cal-cphone" className={LABEL}>Customer phone (optional)</label>
            <input id="cal-cphone" type="tel" value={f.customerPhone} maxLength={20} onChange={(e) => set({ customerPhone: e.target.value })} className={FIELD} /></div>
        </div>
      )}
      {!lead && (
        <div><label htmlFor="cal-remind" className={LABEL}>Remind</label>
          <select id="cal-remind" value={String(f.reminderMin)} onChange={(e) => set({ reminderMin: e.target.value === 'null' ? null : Number(e.target.value) })} className={`${FIELD} sm:w-56`}>
            {REMINDERS.map((r) => <option key={String(r.value)} value={String(r.value)}>{r.label}</option>)}
          </select>
          {f.allDay && f.reminderMin !== null && <p className="mt-1 text-xs text-gray-600">An all-day event counts from {clock(open)}.</p>}
        </div>
      )}
      {!lead && !moveOnly && (
        <>
          <fieldset>
            <legend className={LABEL}>Colour</legend>
            <div role="radiogroup" aria-label="Colour" className="mt-1.5 flex gap-2">
              {COLOUR_KEYS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={(f.colour ?? CATEGORIES[f.category].colour) === c} aria-label={COLOURS[c].name}
                  onClick={() => set({ colour: c === CATEGORIES[f.category].colour ? null : c })} style={{ background: COLOURS[c].main }}
                  className="h-8 w-8 rounded-full ring-offset-2 aria-checked:ring-2 aria-checked:ring-gray-700" />
              ))}
            </div>
          </fieldset>
          <div><label htmlFor="cal-details" className={LABEL}>Details (optional)</label>
            <textarea id="cal-details" rows={3} maxLength={DETAILS_MAX} value={f.description} onChange={(e) => set({ description: e.target.value })} className={FIELD} /></div>
        </>
      )}
      <Problem>{(tried && problem) || (save.isError && !conflictOf(save.error) && errorMessage(save.error, 'Could not save. Check your internet and press Save again.'))}</Problem>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={save.isPending || !!theirs} className={PRIMARY}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save</button>
        <button type="button" onClick={onCancel} className={PLAIN}>Cancel</button>
      </div>
    </form>
  );
}
