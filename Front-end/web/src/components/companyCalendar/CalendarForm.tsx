'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FIELD, LABEL, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { newClientId } from '@/components/tasks/types';
import { closeSharedCalendar, createSharedCalendar, reopenSharedCalendar, updateSharedCalendar, usePickList } from './api';
import type { Undo } from './CompanyEventPopup';
import { EVENT_COLOURS, type AudienceMode, type ColourName, type CompanyFeed, type SharedCalendar } from './types';

const PILL = 'rounded-full border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 aria-checked:border-[#0a6b3b] aria-checked:bg-[#e2f3e9] aria-checked:text-[#075030]';
const flip = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));

function Names({ label, list, picked, me, onPick }: { label: string; list: { id: string; name: string }[]; picked: string[]; me: string; onPick: (ids: string[]) => void }) {
  const [find, setFind] = useState('');
  const shown = list.filter((p) => picked.includes(p.id) || p.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="mt-2 space-y-2">
      {list.length > 8 && <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name" aria-label={`${label}: find a name`} className={FIELD} />}
      <div role="group" aria-label={label} className="flex max-h-36 flex-wrap gap-x-4 gap-y-2 overflow-y-auto text-sm text-gray-800">
        {shown.map((p) => <label key={p.id} className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={picked.includes(p.id)} onChange={(e) => onPick(flip(picked, p.id, e.target.checked))} />{p.name}{p.id === me && ' (me)'}</label>)}
        {!shown.length && <span className="text-gray-600">No one by that name.</span>}
      </div>
    </div>
  );
}

/** Make a shared calendar, or change its name, colour and sharing. */
export default function CalendarForm({ you, existing, onSaved, onDirty, onCancel }: {
  you: CompanyFeed['you']; existing?: SharedCalendar; onSaved: (text: string, undo?: Undo) => void; onDirty: () => void; onCancel: () => void;
}) {
  const [clientId] = useState(newClientId);
  const wide = you.role === 'admin' || you.role === 'hr';
  const [f, setF] = useState(() => ({
    name: existing?.name ?? '', colour: existing?.colour ?? ('teal' as ColourName),
    mode: existing?.audience?.mode ?? ((wide ? 'all' : 'teams') as AudienceMode), teams: existing?.audience?.teams ?? (wide ? [] : [you.team]),
    people: existing?.audience?.people.map((p) => p.id) ?? ([] as string[]), editors: existing?.editors?.map((p) => p.id) ?? ([] as string[]),
  }));
  const set = (c: Partial<typeof f>) => { setF((was) => ({ ...was, ...c })); onDirty(); };
  const picks = usePickList();
  const known = new Map([...(existing?.audience?.people ?? []), ...(existing?.editors ?? []), ...(picks.data?.people ?? []).filter((p) => wide || p.team === you.team)].map((p) => [p.id, p]));
  const list = [...known.values()];
  const [tried, setTried] = useState(false);
  const [closing, setClosing] = useState(false);
  const problem = !f.name.trim() ? 'Give the calendar a name.' : f.mode === 'teams' && !f.teams.length ? 'Pick at least one team.' : f.mode === 'people' && !f.people.length ? 'Pick at least one person.' : '';
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name, colour: f.colour, editors: f.editors, audience: { mode: f.mode, teams: f.mode === 'teams' ? f.teams : [], people: f.mode === 'people' ? f.people : [] } };
      return existing ? updateSharedCalendar(existing.id, { rev: existing.rev, ...body }) : createSharedCalendar({ clientId, ...body });
    },
    onSuccess: ({ calendar }) => onSaved(`Calendar “${calendar.name}” saved.`),
  });
  const close = useMutation({
    mutationFn: () => closeSharedCalendar(existing!.id, existing!.rev),
    onSuccess: ({ calendar }) => onSaved(`Calendar “${calendar.name}” closed.`, async () => { await reopenSharedCalendar(calendar.id, calendar.rev); return { outcome: 'saved' }; }),
  });
  const busy = save.isPending || close.isPending;
  const failed = save.error ?? close.error;
  return (
    <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); setTried(true); if (!problem && !busy) save.mutate(); }}>
      <div><label htmlFor="sc-name" className={LABEL}>Name</label>
        <input id="sc-name" data-autofocus value={f.name} maxLength={60} placeholder="e.g. Training" onChange={(e) => set({ name: e.target.value })} className={FIELD} /></div>
      <fieldset>
        <legend className={LABEL}>Colour</legend>
        <div role="radiogroup" aria-label="Colour" className="mt-1.5 flex flex-wrap items-center gap-2">
          {(Object.keys(EVENT_COLOURS) as ColourName[]).map((c) => <button key={c} type="button" role="radio" aria-checked={f.colour === c} aria-label={EVENT_COLOURS[c].name} title={EVENT_COLOURS[c].name} onClick={() => set({ colour: c })}
            className="grid h-7 w-7 place-items-center rounded-full border-2 border-transparent aria-checked:border-gray-900"><span aria-hidden className="h-5 w-5 rounded-full" style={{ background: EVENT_COLOURS[c].main }} /></button>)}
        </div>
      </fieldset>
      <fieldset>
        <legend className={LABEL}>Who sees it?</legend>
        <div role="radiogroup" aria-label="Who sees it?" className="mt-1.5 flex flex-wrap gap-2">
          {([['all', 'Everyone'], ['teams', wide ? 'Teams' : 'My team'], ['people', 'Chosen people']] as [AudienceMode, string][]).filter(([m]) => wide || m !== 'all').map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={f.mode === m} onClick={() => set({ mode: m, ...(m === 'teams' && !wide ? { teams: [you.team] } : {}) })} className={PILL}>{label}</button>
          ))}
        </div>
        {f.mode === 'teams' && wide && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm text-gray-800">
          {(picks.data?.teams ?? []).map((t) => <label key={t.key} className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={f.teams.includes(t.key)} onChange={(e) => set({ teams: flip(f.teams, t.key, e.target.checked) })} />{t.label}</label>)}</div>}
        {f.mode === 'people' && <Names label="Who sees it" list={list} picked={f.people} me={you.id} onPick={(people) => set({ people })} />}
      </fieldset>
      <fieldset>
        <legend className={LABEL}>Who else may add to it? (optional)</legend>
        <p className="text-xs text-gray-600">They add and change its events, for the people it is shared with. They cannot change the sharing.</p>
        <Names label="Who may add to it" list={list.filter((p) => p.id !== you.id)} picked={f.editors} me={you.id} onPick={(editors) => set({ editors })} />
      </fieldset>
      <Problem>{(tried && problem) || (picks.isError && 'Could not load the staff list. Close this and try again.') || (failed && errorMessage(failed, 'Could not save. Check your internet and try again.'))}</Problem>
      {closing ? (
        <div role="alert" className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p>Close “{existing!.name}”? Its events leave everyone’s calendar. Nothing is deleted.</p>
          <div className="flex gap-2"><button type="button" className={PLAIN} disabled={busy} onClick={() => close.mutate()}>Yes, close it</button><button type="button" className={PLAIN} onClick={() => setClosing(false)}>No</button></div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={PRIMARY}>Save</button><button type="button" onClick={onCancel} className={PLAIN}>Back</button>
          {existing && <button type="button" onClick={() => setClosing(true)} className={`${PLAIN} ml-auto`}>Close calendar</button>}
        </div>
      )}
    </form>
  );
}
