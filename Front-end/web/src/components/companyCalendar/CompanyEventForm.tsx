'use client';

import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import DateField from '@/components/ui/DateField';
import { errorMessage } from '@/components/staff/sales/types';
import { firstTime } from '@/components/staff/calendar/EventForm';
import { FIELD, LABEL, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { REMINDERS } from '@/components/staff/calendar/types';
import { newClientId } from '@/components/tasks/types';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';
import { conflictOf, createCompanyEvent, updateCompanyEvent, useClashes, usePickList } from './api';
import { KIND_HINTS, LAYERS, REPEATS, type AudienceMode, type CompanyEvent, type CompanyFeed, type CompanyKind, type CompanyOccurrence, type EventWrite, type Repeat } from './types';

const DATE = 'w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm';
const TIME = 'rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm';

/**
 * Add or change a company event. `only` = just that date of a repeating one: day and time.
 * Nothing is shown as saved until the server says so.
 */
export default function CompanyEventForm({ day, time, you, existing, only, onSaved, onDirty, onCancel }: {
  day: string; time?: string; you: CompanyFeed['you']; existing?: CompanyEvent; only?: CompanyOccurrence;
  onSaved: (res: EventWrite) => void; onDirty: () => void; onCancel: () => void;
}) {
  // One id per form: a double tap, or a retry after a lost answer, makes one event.
  const [clientId] = useState(newClientId);
  const [rev, setRev] = useState(existing?.rev ?? 0);
  const [theirs, setTheirs] = useState<CompanyEvent | null>(null);
  const picks = usePickList();
  const everyone = you.role === 'admin' || you.role === 'hr';
  const from = only ?? existing;
  const [f, setF] = useState(() => ({
    kind: existing?.category ?? you.canAdd[0],
    title: existing?.title ?? '',
    day: from?.day ?? day,
    endDay: from?.endDay ?? day,
    several: !!from && from.day !== from.endDay,
    allDay: from ? !from.time : false,
    startTime: from?.time ?? time ?? firstTime(day),
    endTime: from?.endTime ?? '',
    repeat: existing?.repeat ?? ('' as Repeat),
    repeatUntil: existing?.repeatUntil ?? '',
    mode: existing?.audience.mode ?? ((you.role === 'admin' || you.canAdd.every((k) => k === 'hr_event') ? 'all' : 'teams') as AudienceMode),
    teams: existing?.audience.teams ?? (you.role === 'admin' ? [] : [you.team]),
    people: existing?.audience.people.map((p) => p.id) ?? ([] as string[]),
    reminderMin: existing ? existing.reminderMin : 30,
    description: existing?.description ?? '',
  }));
  const set = (change: Partial<typeof f>) => { setF((was) => ({ ...was, ...change })); onDirty(); };
  const [find, setFind] = useState('');
  // Only an admin, or HR for an HR event, reaches past their own team.
  const wide = you.role === 'admin' || (everyone && f.kind === 'hr_event');

  const choices = useMemo(() => {
    const list = (picks.data?.people ?? []).filter((p) => wide || p.team === you.team);
    const known = new Set(list.map((p) => p.id));
    return [...list, ...(existing?.audience.people ?? []).filter((p) => !known.has(p.id)).map((p) => ({ ...p, team: '' }))];
  }, [picks.data, existing, wide, you.team]);
  const teams = (picks.data?.teams ?? []).filter((t) => wide || t.key === you.team);
  const shown = choices.filter((p) => f.people.includes(p.id) || p.name.toLowerCase().includes(find.trim().toLowerCase()));
  const pickKind = (kind: CompanyKind) => {
    const reach = you.role === 'admin' || (everyone && kind === 'hr_event');
    set({ kind, ...(!reach && f.mode === 'all' ? { mode: 'teams', teams: [you.team] } : {}), ...(!reach && f.mode === 'teams' ? { teams: [you.team] } : {}) });
  };

  // A second tap in the same instant comes before `isPending` is drawn: stop it here.
  const sending = useRef(false);
  const save = useMutation({
    onSettled: () => { sending.current = false; },
    mutationFn: (useRev: number) => {
      const times = { day: f.day, startTime: f.allDay ? '' : f.startTime, endTime: f.allDay ? '' : f.endTime };
      if (only && existing) return updateCompanyEvent(existing.id, { rev: useRev, onDay: only.onDay, ...times });
      const body = {
        ...times, kind: f.kind, title: f.title, description: f.description, reminderMin: f.reminderMin,
        endDay: f.several && !f.repeat ? f.endDay : f.day, repeat: f.repeat, repeatUntil: f.repeat ? f.repeatUntil : '',
        audience: { mode: f.mode, teams: f.mode === 'teams' ? f.teams : [], people: f.mode === 'people' ? f.people : [] },
      };
      return existing ? updateCompanyEvent(existing.id, { rev: useRev, ...body }) : createCompanyEvent({ clientId, ...body });
    },
    onSuccess: onSaved,
    onError: (e) => { const now = conflictOf(e); if (now) { setTheirs(now); setRev(now.rev); } },
  });
  const send = (useRev: number) => { if (!sending.current) { sending.current = true; save.mutate(useRev); } };

  const several = f.several && !f.repeat && !only;
  const problem = !only && !f.title.trim() ? 'Add a title.'
    : !f.day ? 'Pick a date.'
    : several && (!f.endDay || f.endDay < f.day) ? 'The last day must be on or after the first day.'
    : !f.allDay && !f.startTime ? 'Pick a time, or tick All day.'
    : !f.allDay && several && !f.endTime ? 'Pick an end time for the last day, or tick All day.'
    : !f.allDay && !several && f.endTime && f.endTime <= f.startTime ? 'The end time must be after the start time.'
    : !only && f.mode === 'teams' && !f.teams.length ? 'Pick at least one team.'
    : !only && f.mode === 'people' && !f.people.length ? 'Pick at least one person.' : '';
  // A changed form over an old event keeps people who have since left, which the check would refuse: it then says nothing.
  const audience = { mode: f.mode, teams: f.mode === 'teams' ? f.teams : [], people: f.mode === 'people' ? [...f.people].sort() : [] };
  const lastDay = several ? f.endDay : f.day;
  const clash = useClashes(!f.day || lastDay < f.day || (f.mode === 'teams' && !f.teams.length) || (f.mode === 'people' && !f.people.length) ? null : { kind: f.kind, day: f.day, endDay: lastDay, audience }).data;
  const [tried, setTried] = useState(false);
  const flip = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!problem) send(rev); }}>
      {theirs && (
        <div role="alert" className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p>{theirs.cancelled ? 'Someone cancelled this event while you had it open.' : <>Someone else changed this while you had it open. It is now “{theirs.title}”. Your changes are not saved yet.</>}</p>
          <div className="flex flex-wrap gap-2">
            {!theirs.cancelled && <button type="button" className={PLAIN} disabled={!!problem || save.isPending} onClick={() => { setTheirs(null); send(rev); }}>Save mine</button>}
            <button type="button" className={PLAIN} onClick={onCancel}>{theirs.cancelled ? 'Close' : 'Keep theirs'}</button>
          </div>
        </div>
      )}
      {only ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-800">You are changing {longDayLabel(only.day)} only. The other dates stay as they are.</p> : (
        <>
          <div><label htmlFor="cc-title" className={LABEL}>Title</label>
            <input id="cc-title" data-autofocus value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Monthly review" className={FIELD} /></div>
          {you.canAdd.length > 1 && (
            <fieldset>
              <legend className={LABEL}>Type</legend>
              <div role="radiogroup" aria-label="Type" className="mt-1.5 flex flex-wrap gap-2">
                {you.canAdd.map((k) => {
                  const look = LAYERS[k];
                  const on = f.kind === k;
                  return (
                    <button key={k} type="button" role="radio" aria-checked={on} onClick={() => pickKind(k)} style={on ? { background: look.soft, color: look.ink, borderColor: look.main } : undefined}
                      className="inline-flex items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700"><look.icon aria-hidden className="h-3.5 w-3.5" />{look.one}</button>
                  );
                })}
              </div>
            </fieldset>
          )}
          {KIND_HINTS[f.kind] && <p className="text-xs text-gray-600">{KIND_HINTS[f.kind]}</p>}
        </>
      )}

      <fieldset className="space-y-2">
        <legend className={LABEL}>When</legend>
        <div className="flex flex-wrap items-start gap-3">
          <DateField value={f.day} onChange={(v) => set({ day: v, ...(f.endDay < v ? { endDay: v } : {}) })} aria-label={several ? 'First day' : 'Date'} className={DATE} />
          {several && <DateField value={f.endDay} min={f.day} onChange={(v) => set({ endDay: v })} aria-label="Last day" className={DATE} />}
          {!f.allDay && (
            <div className="flex items-center gap-2">
              <input type="time" aria-label="Start time" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} className={TIME} />
              <span className="text-sm text-gray-600">to</span>
              <input type="time" aria-label={several ? 'End time' : 'End time (optional)'} value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} className={TIME} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-800">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={f.allDay} onChange={(e) => set({ allDay: e.target.checked })} className="h-4 w-4" /> All day</label>
          {!only && !f.repeat && <label className="inline-flex items-center gap-2"><input type="checkbox" checked={f.several} onChange={(e) => set({ several: e.target.checked })} className="h-4 w-4" /> Runs over several days</label>}
        </div>
      </fieldset>

      {!only && (
        <>
          {!f.several && (
            <div className="flex flex-wrap items-end gap-3">
              <div><label htmlFor="cc-repeat" className={LABEL}>Repeat</label>
                <select id="cc-repeat" value={f.repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })} className={`${FIELD} sm:w-64`}>{REPEATS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></div>
              {f.repeat && <div><span className={LABEL}>Until (optional)</span><DateField value={f.repeatUntil} min={f.day} onChange={(v) => set({ repeatUntil: v })} aria-label="Repeat until (optional)" className={`mt-1 ${DATE}`} /></div>}
            </div>
          )}
          <fieldset>
            <legend className={LABEL}>Who is it for?</legend>
            <div role="radiogroup" aria-label="Who is it for?" className="mt-1.5 flex flex-wrap gap-2">
              {([['all', 'Everyone'], ['teams', wide ? 'Teams' : 'My team'], ['people', 'Chosen people']] as [AudienceMode, string][]).filter(([m]) => wide || m !== 'all').map(([m, label]) => (
                <button key={m} type="button" role="radio" aria-checked={f.mode === m} onClick={() => set({ mode: m, ...(m === 'teams' && !wide ? { teams: [you.team] } : {}) })}
                  className="rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 aria-checked:border-[#0a6b3b] aria-checked:bg-[#e2f3e9] aria-checked:text-[#075030]">{label}</button>
              ))}
            </div>
            {f.mode !== 'all' && picks.isError && <div className="mt-2"><Problem>Could not load the staff list. <button type="button" className="font-semibold underline" onClick={() => picks.refetch()}>Try again</button></Problem></div>}
            {f.mode === 'teams' && wide && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm text-gray-800">
                {teams.map((t) => <label key={t.key} className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={f.teams.includes(t.key)} onChange={(e) => set({ teams: flip(f.teams, t.key, e.target.checked) })} />{t.label}</label>)}
              </div>
            )}
            {f.mode === 'people' && (
              <div className="mt-2 space-y-2">
                {choices.length > 8 && <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name" aria-label="Find a name" className={FIELD} />}
                <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto text-sm text-gray-800">
                  {picks.isPending && <span>Loading names…</span>}
                  {shown.map((p) => <label key={p.id} className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={f.people.includes(p.id)} onChange={(e) => set({ people: flip(f.people, p.id, e.target.checked) })} />{p.name}{p.id === you.id && ' (me)'}</label>)}
                  {!picks.isPending && !shown.length && <span className="text-gray-600">No one by that name.</span>}
                </div>
              </div>
            )}
          </fieldset>
          <div><label htmlFor="cc-remind" className={LABEL}>Reminder</label>
            <select id="cc-remind" value={String(f.reminderMin)} onChange={(e) => set({ reminderMin: e.target.value === 'null' ? null : Number(e.target.value) })} className={`${FIELD} sm:w-56`}>{REMINDERS.map((r) => <option key={String(r.value)} value={String(r.value)}>{r.label}</option>)}</select>
            {f.allDay && f.reminderMin !== null && <p className="mt-1 text-xs text-gray-600">An all-day event counts from 10 am.</p>}</div>
          <div><label htmlFor="cc-details" className={LABEL}>Details (optional)</label>
            <textarea id="cc-details" rows={3} maxLength={2000} value={f.description} onChange={(e) => set({ description: e.target.value })} className={FIELD} /></div>
        </>
      )}
      {!!clash && (clash.holidays.length > 0 || clash.away.length > 0) && (
        <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {clash.holidays.map((h) => <p key={h.day + h.name}>{dayLabel(h.day)} is a holiday: {h.name}.</p>)}
          {clash.away.length > 0 && <p>Away then: {clash.away.slice(0, 6).join(', ')}{clash.away.length > 6 && ` and ${clash.away.length - 6} more`}.</p>}
          <p>You can still save.</p>
        </div>
      )}
      <Problem>{(tried && problem) || (save.isError && !conflictOf(save.error) && errorMessage(save.error, 'Could not save. Check your internet and press Save again.'))}</Problem>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={save.isPending || !!theirs} className={PRIMARY}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save</button>
        <button type="button" onClick={onCancel} className={PLAIN}>Back</button>
      </div>
    </form>
  );
}
