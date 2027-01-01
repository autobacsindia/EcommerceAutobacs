'use client';

import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2, Plus, X } from 'lucide-react';
import DateField from '@/components/ui/DateField';
import { errorMessage } from '@/components/staff/sales/types';
import { firstTime } from '@/components/staff/calendar/EventForm';
import { clock, hoursOn, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { FIELD, LABEL, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { newClientId, todayIST } from '@/components/tasks/types';
import { addDays, dayLabel, longDayLabel } from '@/lib/monthGrid';
import { conflictOf, createCompanyEvent, updateCompanyEvent, useClashes, usePickList } from './api';
import FindTime from './FindTime';
import { repeatBody, repeatForDay, repeatForm, repeatProblem } from './recurrence';
import type { Draft } from './QuickAdd';
import RepeatFields from './RepeatFields';
import { addMinutes, minutesBetween } from './timeLayout';
import {
  EVENT_COLOURS, KIND_HINTS, kindsOf, LAYERS, picksAnyone, reachOf, REMINDERS_MAX, REMINDER_CHOICES, remindersOf,
  type AudienceMode, type ColourName, type CompanyEvent, type CompanyFeed, type CompanyKind, type CompanyOccurrence, type EventWrite, type SharedCalendar,
} from './types';

const DATE = 'w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm';
const TIME = 'rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm';

/** Which dates of a repeating event a change is for. */
export type Scope = 'one' | 'following' | 'all';
const NEW_EVENT_MIN = 60;
export const USUAL_REMINDER_MIN = 30;
/** Who a new event is for until something else is picked. */
export function usualAudience(you: CompanyFeed['you'], kind: CompanyKind): { mode: AudienceMode; teams: string[]; people: string[] } {
  const reach = reachOf(you, kind);
  return reach === 'all' ? { mode: 'all', teams: [], people: [] } : reach === 'team' ? { mode: 'teams', teams: [you.team], people: [] } : { mode: 'people', teams: [], people: [you.id] };
}
const MODES: Record<ReturnType<typeof reachOf>, AudienceMode[]> = { all: ['all', 'teams', 'people'], team: ['teams', 'people'], named: ['people'] };

/**
 * Add or change a company event. `on` with `scope` = that date of a repeating one, or that date
 * and all later ones. `copyOf` fills in a new event. Nothing is shown as saved until the server says so.
 */
export default function CompanyEventForm({ day, time, draft, you, calendars = [], existing, copyOf, on, scope = 'all', onSaved, onDirty, onCancel }: {
  day: string; time?: string; /** Typed in the quick box before. */ draft?: Draft; you: CompanyFeed['you']; calendars?: SharedCalendar[]; existing?: CompanyEvent; copyOf?: CompanyEvent; on?: CompanyOccurrence; scope?: Scope;
  onSaved: (res: EventWrite) => void; onDirty: () => void; onCancel: () => void;
}) {
  // One id per form: a double tap, or a retry after a lost answer, makes one event.
  const [clientId] = useState(newClientId);
  const [rev, setRev] = useState(existing?.rev ?? 0);
  const [theirs, setTheirs] = useState<CompanyEvent | null>(null);
  const picks = usePickList();
  const hours = useOfficeHours();
  const mayAdd = kindsOf(you);
  const only = scope === 'one' ? on : undefined;
  const base = existing ?? copyOf;
  const [openedAt] = useState(() => new Date());
  // From this date on: the series as it stands, starting here.
  const [startDay] = useState(copyOf ? day : scope === 'following' && on ? on.onDay : (only ?? base)?.day ?? day);
  const usual = firstTime(startDay, openedAt, hoursOn(hours, startDay)?.start);
  const [offered, setOffered] = useState(usual);
  const [f, setF] = useState(() => {
    const from = only ?? base;
    const own = only && existing?.exceptions.find((x) => x.day === only.onDay);
    const kind = base && (existing || mayAdd.includes(base.category)) ? base.category : draft?.kind ?? mayAdd[0];
    // A copy of somebody else's event can be for more people than this person may invite.
    const to = base && kind !== 'personal' && (existing || MODES[reachOf(you, kind)].includes(base.audience.mode)) ? { ...base.audience, people: base.audience.people.map((p) => p.id) } : usualAudience(you, kind);
    const startTime = from?.time ?? time ?? usual;
    const span = from && from.day !== from.endDay ? Math.round((Date.parse(from.endDay) - Date.parse(from.day)) / 86_400_000) : 0;
    return {
      kind,
      calendar: base?.calendar && calendars.some((c) => c.id === base.calendar && (existing || c.can.add)) ? base.calendar : '',
      title: only?.title ?? base?.title ?? draft?.title ?? '',
      day: startDay,
      endDay: addDays(startDay, span),
      several: span > 0,
      allDay: from ? !from.time : !!draft && !draft.time,
      startTime,
      endTime: from ? from.endTime ?? '' : draft?.endTime ?? addMinutes(startTime, NEW_EVENT_MIN),
      repeat: repeatForm(startDay, base),
      mode: to.mode,
      teams: to.teams,
      people: to.people,
      reminders: base ? remindersOf(base) : [USUAL_REMINDER_MIN],
      location: only?.location ?? base?.location ?? '',
      colour: base?.colour ?? ('' as ColourName | ''),
      free: base?.free ?? false,
      description: own?.description ?? base?.description ?? '',
    };
  });
  const [first] = useState(f);
  const set = (change: Partial<typeof f>) => { setF((was) => ({ ...was, ...change })); onDirty(); };
  // The end keeps its distance when the start moves, as people expect of a one-hour meeting.
  const opens = hoursOn(hours, f.day)?.start;
  // The office hours can arrive after the form: a time nobody has touched follows them.
  if (offered !== usual) {
    setOffered(usual);
    if (!base && !time && f.startTime === offered) setF({ ...f, startTime: usual, endTime: f.endTime === addMinutes(offered, NEW_EVENT_MIN) ? addMinutes(usual, NEW_EVENT_MIN) : f.endTime });
  }
  const length = useRef(minutesBetween(f.startTime, f.endTime));
  const setStart = (startTime: string) => set({ startTime, ...(startTime && length.current > 0 && !f.several ? { endTime: addMinutes(startTime, length.current) } : {}) });
  const setEnd = (endTime: string) => { length.current = minutesBetween(f.startTime, endTime); set({ endTime }); };
  const setDay = (v: string) => set({ day: v, repeat: repeatForDay(f.repeat, f.day, v), ...(f.endDay < v ? { endDay: v } : {}) });
  const personal = f.kind === 'personal';
  // In a shared calendar, who it is for is the calendar's; an event stays in the one it was made in.
  const shared = existing ? !!existing.calendar : !!f.calendar;
  const cal = calendars.find((c) => c.id === (existing ? existing.calendar : f.calendar));
  const addTo = existing ? [] : calendars.filter((c) => c.can.add);
  /** Who it is for, kept as far as the new type reaches. */
  const audienceFor = (kind: CompanyKind) => {
    const to = reachOf(you, kind);
    if (!MODES[to].includes(f.mode) || (f.mode === 'teams' && to === 'team')) return usualAudience(you, kind);
    if (f.mode !== 'people' || picksAnyone(you, kind) || !picks.data) return {};
    const own = new Set(picks.data.people.filter((p) => p.team === you.team).map((p) => p.id));
    return { people: f.people.filter((id) => own.has(id)) };
  };
  const pickCalendar = (id: string) => {
    const next = calendars.find((c) => c.id === id);
    const allowed = next?.kinds ?? mayAdd;
    const kind = allowed.includes(f.kind) && (next || f.kind !== 'personal') ? f.kind : allowed.includes('event') ? 'event' : allowed[0];
    set({ calendar: id, kind, ...(next ? {} : audienceFor(kind)) });
  };
  const [find, setFind] = useState('');
  const reach = reachOf(you, f.kind);
  const wide = reach === 'all';
  const anyone = picksAnyone(you, f.kind);
  const modes = MODES[reach];

  const choices = useMemo(() => {
    const list = (picks.data?.people ?? []).filter((p) => anyone || p.team === you.team);
    const known = new Set(list.map((p) => p.id));
    return [...list, ...(base?.audience.people ?? []).filter((p) => !known.has(p.id)).map((p) => ({ ...p, team: '' }))];
  }, [picks.data, base, anyone, you.team]);
  const teams = (picks.data?.teams ?? []).filter((t) => wide || t.key === you.team);
  const shown = choices.filter((p) => f.people.includes(p.id) || p.name.toLowerCase().includes(find.trim().toLowerCase()));
  const pickKind = (kind: CompanyKind) => set({ kind, ...audienceFor(kind) });

  const several = f.several && !f.repeat.key && !only;
  // A second tap in the same instant comes before `isPending` is drawn: stop it here.
  const sending = useRef(false);
  const save = useMutation({
    onSettled: () => { sending.current = false; },
    mutationFn: (useRev: number) => {
      const times = { day: f.day, startTime: f.allDay ? '' : f.startTime, endTime: f.allDay ? '' : f.endTime };
      if (only && existing) {
        const words = (['title', 'description', 'location'] as const).filter((k) => f[k] !== first[k]);
        return updateCompanyEvent(existing.id, { rev: useRev, onDay: only.onDay, ...times, ...Object.fromEntries(words.map((k) => [k, f[k]])) });
      }
      const body = {
        ...times, kind: f.kind, title: f.title, description: f.description, location: f.location, colour: f.colour, free: f.free, reminders: f.reminders,
        endDay: several ? f.endDay : f.day, ...repeatBody(several ? { ...f.repeat, key: '' } : f.repeat, f.day),
        // A personal event is always for its maker alone; the server sets that.
        ...(shared ? (existing ? {} : { calendar: f.calendar }) : personal ? {} : { audience: { mode: f.mode, teams: f.mode === 'teams' ? f.teams : [], people: f.mode === 'people' ? f.people : [] } }),
        ...(existing && on && scope === 'following' ? { onDay: on.onDay, following: true } : {}),
      };
      return existing ? updateCompanyEvent(existing.id, { rev: useRev, ...body }) : createCompanyEvent({ clientId, ...body });
    },
    onSuccess: onSaved,
    onError: (e) => { const now = conflictOf(e); if (now) { setTheirs(now); setRev(now.rev); } },
  });
  const send = (useRev: number) => { if (!sending.current) { sending.current = true; save.mutate(useRev); } };

  const problem = !f.title.trim() ? 'Add a title.'
    : !f.day ? 'Pick a date.'
    : several && (!f.endDay || f.endDay < f.day) ? 'The last day must be on or after the first day.'
    : !f.allDay && !f.startTime ? 'Pick a time, or tick All day.'
    : !f.allDay && several && !f.endTime ? 'Pick an end time for the last day, or tick All day.'
    : !f.allDay && !several && f.endTime && f.endTime <= f.startTime ? 'The end time must be after the start time.'
    : !only && !several && repeatProblem(f.repeat, f.day) ? repeatProblem(f.repeat, f.day)
    : !only && !personal && !shared && f.mode === 'teams' && !f.teams.length ? 'Pick at least one team.'
    : !only && !personal && !shared && f.mode === 'people' && !f.people.length ? 'Pick at least one person.' : '';
  // A changed form over an old event keeps people who have since left, which the check would refuse: it then says nothing.
  const audience = { mode: f.mode, teams: f.mode === 'teams' ? f.teams : [], people: f.mode === 'people' ? [...f.people].sort() : [] };
  const lastDay = several ? f.endDay : f.day;
  const clash = useClashes(personal || shared || !f.day || lastDay < f.day || (f.mode === 'teams' && !f.teams.length) || (f.mode === 'people' && !f.people.length) ? null : { kind: f.kind, day: f.day, endDay: lastDay, audience }).data;
  // Private and shared do not turn into each other.
  const kinds = shared ? cal?.kinds ?? [] : existing ? (personal ? [] : mayAdd.filter((k) => k !== 'personal')) : mayAdd;
  const [finding, setFinding] = useState(false);
  const canFind = !personal && !shared && f.kind !== 'deadline' && f.kind !== 'announcement' && !several && !!f.day && (f.mode === 'people' ? f.people.length > 0 : f.mode === 'teams' && f.teams.length > 0);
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
      {only && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-800">You are changing {longDayLabel(only.day)} only. The other dates stay as they are.</p>}
      {existing && on && scope === 'following' && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-800">You are changing {longDayLabel(on.onDay)} and every later date. Earlier dates stay as they are.</p>}
      {existing?.repeat && scope === 'all' && on && existing.day < on.onDay && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-800">You are changing every date, also the ones that have passed.</p>}
      <div><label htmlFor="cc-title" className={LABEL}>Title</label>
        <input id="cc-title" data-autofocus value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} placeholder={personal ? 'e.g. Dentist' : 'e.g. Monthly review'} className={FIELD} /></div>
      {!only && addTo.length > 0 && (
        <div><label htmlFor="cc-calendar" className={LABEL}>Calendar</label>
          <select id="cc-calendar" value={f.calendar} onChange={(e) => pickCalendar(e.target.value)} className={FIELD}>
            <option value="">{mayAdd.length > 1 ? 'No shared calendar' : 'My own calendar'}</option>
            {addTo.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>
      )}
      {shared && cal && <p className="text-sm text-gray-700">In “{cal.name}”. Seen by: {cal.label}.</p>}
      {!only && (
        <>
          {kinds.length > 1 && (
            <fieldset>
              <legend className={LABEL}>Type</legend>
              <div role="radiogroup" aria-label="Type" className="mt-1.5 flex flex-wrap gap-2">
                {kinds.map((k) => {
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
          <DateField value={f.day} onChange={setDay} aria-label={several ? 'First day' : 'Date'} className={DATE} />
          {several && <DateField value={f.endDay} min={f.day} onChange={(v) => set({ endDay: v })} aria-label="Last day" className={DATE} />}
          {!f.allDay && (
            <div className="flex items-center gap-2">
              <input type="time" aria-label="Start time" value={f.startTime} onChange={(e) => setStart(e.target.value)} className={TIME} />
              <span className="text-sm text-gray-600">to</span>
              <input type="time" aria-label={several ? 'End time' : 'End time (optional)'} value={f.endTime} onChange={(e) => setEnd(e.target.value)} className={TIME} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-800">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={f.allDay} onChange={(e) => set({ allDay: e.target.checked })} className="h-4 w-4" /> All day</label>
          {!only && !f.repeat.key && <label className="inline-flex items-center gap-2"><input type="checkbox" checked={f.several} onChange={(e) => set({ several: e.target.checked })} className="h-4 w-4" /> Runs over several days</label>}
        </div>
      </fieldset>

      {!only && (
        <>
          {!f.several && (
            <RepeatFields day={f.day || day} value={f.repeat} onChange={(repeat) => set({ repeat })} />
          )}
          {!personal && !shared && <fieldset>
            <legend className={LABEL}>Who is it for?</legend>
            {modes.length > 1 && <div role="radiogroup" aria-label="Who is it for?" className="mt-1.5 flex flex-wrap gap-2">
              {([['all', 'Everyone'], ['teams', wide ? 'Teams' : 'My team'], ['people', 'Chosen people']] as [AudienceMode, string][]).filter(([m]) => modes.includes(m)).map(([m, label]) => (
                <button key={m} type="button" role="radio" aria-checked={f.mode === m} onClick={() => set({ mode: m, ...(m === 'teams' && !wide ? { teams: [you.team] } : {}) })}
                  className="rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 aria-checked:border-[#0a6b3b] aria-checked:bg-[#e2f3e9] aria-checked:text-[#075030]">{label}</button>
              ))}
            </div>}
            {reach === 'named' && <p className="mt-1 text-xs text-gray-600">Pick the colleagues to invite. They get a message and can answer. Admins can see it too.</p>}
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
          </fieldset>}
          {canFind && (
            <div className="space-y-2">
              <button type="button" aria-expanded={finding} onClick={() => setFinding(!finding)} className="text-sm font-semibold text-green-800 hover:underline">{finding ? 'Hide who is free' : 'Find a time that suits them'}</button>
              {finding && <FindTime ask={{ kind: f.kind, audience, ...(existing ? { ignore: existing.id } : {}) }} day={f.day} today={todayIST()} startTime={f.allDay ? '' : f.startTime} endTime={f.allDay ? '' : f.endTime}
                onPick={(t) => { length.current = minutesBetween(t.startTime, t.endTime); set({ ...t, allDay: false, repeat: repeatForDay(f.repeat, f.day, t.day), endDay: t.day }); }} />}
            </div>
          )}
        </>
      )}
      <div><label htmlFor="cc-place" className={LABEL}>Place or meeting link (optional)</label>
        <input id="cc-place" value={f.location} maxLength={200} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Meeting room, or a video call link" className={FIELD} /></div>
      {!only && (
        <fieldset>
          <legend className={LABEL}>Reminders</legend>
          <ul className="mt-1 space-y-2">
            {f.reminders.map((m, n) => (
              <li key={m} className="flex items-center gap-1">
                <select aria-label={`Reminder ${n + 1}`} value={m} onChange={(e) => set({ reminders: f.reminders.map((x) => (x === m ? Number(e.target.value) : x)) })} className="w-56 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900">
                  {REMINDER_CHOICES.filter((c) => c.value === m || !f.reminders.includes(c.value)).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
                <button type="button" aria-label={`Remove reminder ${n + 1}`} onClick={() => set({ reminders: f.reminders.filter((x) => x !== m) })} className="rounded-lg p-2 text-gray-600 hover:bg-gray-100"><X aria-hidden className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          {!f.reminders.length && <p className="text-sm text-gray-600">No reminder.</p>}
          {f.reminders.length < REMINDERS_MAX && <button type="button" onClick={() => set({ reminders: [...f.reminders, REMINDER_CHOICES.find((c) => c.value >= 10 && !f.reminders.includes(c.value))!.value] })} className="mt-1 inline-flex items-center gap-1 rounded-lg py-1.5 text-sm font-semibold text-green-800 hover:underline"><Plus aria-hidden className="h-4 w-4" /> Add a reminder</button>}
          {f.allDay && f.reminders.length > 0 && opens && <p className="mt-1 text-xs text-gray-600">An all-day event counts from {clock(opens)}.</p>}
        </fieldset>
      )}
      <div><label htmlFor="cc-details" className={LABEL}>Details (optional)</label>
        <textarea id="cc-details" rows={3} maxLength={2000} value={f.description} onChange={(e) => set({ description: e.target.value })} className={FIELD} /></div>
      {!only && (
        <>
          <fieldset>
            <legend className={LABEL}>Colour</legend>
            <div role="radiogroup" aria-label="Colour" className="mt-1.5 flex flex-wrap items-center gap-2">
              {(['', ...Object.keys(EVENT_COLOURS)] as (ColourName | '')[]).map((c) => {
                const name = c ? EVENT_COLOURS[c].name : `Usual colour for ${LAYERS[f.kind].one.toLowerCase()}`;
                return <button key={c || 'usual'} type="button" role="radio" aria-checked={f.colour === c} aria-label={name} title={name} onClick={() => set({ colour: c })}
                  className="grid h-7 w-7 place-items-center rounded-full border-2 border-transparent aria-checked:border-gray-900"><span aria-hidden className={`rounded-full ${c ? 'h-5 w-5' : 'h-4 w-4 ring-2 ring-gray-300 ring-offset-1'}`} style={{ background: c ? EVENT_COLOURS[c].main : LAYERS[f.kind].main }} /></button>;
              })}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" checked={f.free} onChange={(e) => set({ free: e.target.checked })} className="h-4 w-4" /> {personal ? 'I am still free at this time' : 'People are still free at this time'}</label>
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
      <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap gap-2 border-t border-gray-200 bg-white px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5">
        <button type="submit" disabled={save.isPending || !!theirs} className={PRIMARY}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save</button>
        <button type="button" onClick={onCancel} className={PLAIN}>Back</button>
      </div>
    </form>
  );
}
