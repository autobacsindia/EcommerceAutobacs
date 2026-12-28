'use client';

import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import DateField from '@/components/ui/DateField';
import { HolidayForm, onLeaveText } from '@/components/hr/HolidaysManager';
import { errorMessage } from '@/components/staff/sales/types';
import { FIELD, LABEL, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { newClientId } from '@/components/tasks/types';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import type { EmployeeListRow, Holiday, HolidayKind, HomeDaysResult } from '@/lib/hr/types';

type Common = { onSaved: (text: string) => void; onDirty: () => void; onClose: () => void };

/** HR's own holiday form, with the work sites loaded. */
export function HolidayPanel({ day, existing, startAs, onSaved, onDirty, onClose }: Common & { day: string; existing?: Holiday; startAs?: HolidayKind }) {
  const sites = useQuery({ queryKey: hrKeys.sites(), queryFn: () => hrApi.listSites(), retry: false });
  // Without the sites, changing a one-site holiday would look company-wide.
  if (sites.isPending) return <p className="flex items-center gap-2 py-4 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (sites.isError) return <Problem>Could not load the work sites. <button type="button" className="font-semibold underline" onClick={() => sites.refetch()}>Try again</button></Problem>;
  return (
    <HolidayForm year={Number((existing?.date ?? day).slice(0, 4))} sites={(sites.data?.items ?? []).filter((s) => s.active || existing?.sites.includes(s.id))} existing={existing} day={day} startAs={startAs} onDirty={onDirty}
      onDone={(out) => (out ? onSaved(['Saved.', onLeaveText(out)].filter(Boolean).join(' ')) : onClose())} />
  );
}

const MAX_PAGES = 12;
async function everyone(): Promise<EmployeeListRow[]> {
  const out: EmployeeListRow[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const page = await hrApi.listEmployees({ status: 'current', cursor });
    out.push(...page.items);
    if (!page.nextCursor) return out;
    cursor = page.nextCursor;
  }
  // Never let "Tick everyone" quietly mean "some of them".
  throw new Error('There are too many people to list here.');
}
const names = (list: { name: string }[]) => list.map((p) => p.name).join(', ');

/** A home day: for everyone (one entry HR can move or remove, new joiners included) or for some people. */
export function HomeDayTab(props: Common & { day: string }) {
  const [who, setWho] = useState<'all' | 'some'>('all');
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Who works from home" className="flex flex-wrap gap-4 text-sm text-gray-800">
        {([['all', 'Whole company'], ['some', 'Only some people']] as const).map(([key, label]) => (
          <label key={key} className="inline-flex items-center gap-2"><input type="radio" name="home-who" checked={who === key} onChange={() => setWho(key)} />{label}</label>
        ))}
      </div>
      {who === 'all' ? <HolidayPanel {...props} startAs="work_from_home" /> : <HomeDaysForm {...props} />}
    </div>
  );
}

/** A home day for the ticked people. HR adding it is the approval; nobody needs to ask. */
export function HomeDaysForm({ day, onSaved, onDirty, onClose }: Common & { day: string }) {
  const [batchId, setBatchId] = useState(newClientId);
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState('');
  const [tried, setTried] = useState(false);
  const staff = useQuery({ queryKey: [...hrKeys.employees(), 'pick-all'], queryFn: everyone, staleTime: 5 * 60_000, retry: false });
  const people = useMemo(() => staff.data ?? [], [staff.data]);
  const shown = people.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase()));
  const [result, setResult] = useState<HomeDaysResult | null>(null);
  const sending = useRef(false);
  const save = useMutation({
    mutationFn: () => hrApi.homeDays({ batchId, employeeIds: [...picked], from, to, reason: reason.trim() }),
    onSettled: () => { sending.current = false; },
    onSuccess: (res) => {
      if (res.skipped.length || res.waiting.length) setResult(res);
      else onSaved(`Saved for ${res.added.length} ${res.added.length === 1 ? 'person' : 'people'}.`);
    },
  });
  // Another day or reason is another request; the same one again is a retry.
  const edit = (fn: () => void) => { fn(); setBatchId(newClientId()); onDirty(); };
  const problem = !from || !to || to < from ? 'Pick the days.' : !reason.trim() ? 'Write a short reason.' : !picked.size ? 'Tick at least one person.' : '';

  if (result) {
    return (
      <div className="space-y-3 text-sm text-gray-900">
        {result.added.length > 0 && <p>Saved for {result.added.length} {result.added.length === 1 ? 'person' : 'people'}.</p>}
        {result.waiting.length > 0 && <p>Waiting for another HR person to approve: {names(result.waiting)}.</p>}
        {result.skipped.length > 0 && <div className="rounded-lg bg-amber-50 p-3 text-amber-900"><p className="font-semibold">Not added:</p><ul className="list-disc pl-5">{result.skipped.map((p) => <li key={p.id}>{p.name}: {p.why}</li>)}</ul></div>}
        <button type="button" className={PRIMARY} onClick={() => onSaved(result.added.length ? 'Saved.' : '')}>Done</button>
      </div>
    );
  }
  return (
    <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); setTried(true); if (!problem && !sending.current) { sending.current = true; save.mutate(); } }}>
      <div><span className={LABEL}>Days</span>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <DateField value={from} onChange={(v) => edit(() => { setFrom(v); if (to < v) setTo(v); })} aria-label="First day" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          <span className="text-sm text-gray-600">to</span>
          <DateField value={to} min={from} onChange={(v) => edit(() => setTo(v))} aria-label="Last day" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </div>
        <p className="mt-1 text-xs text-gray-600">Sundays and holidays in between are left out.</p></div>
      <div><label htmlFor="cc-home-reason" className={LABEL}>Reason</label>
        <input id="cc-home-reason" value={reason} maxLength={300} onChange={(e) => edit(() => setReason(e.target.value))} placeholder="e.g. Office painting" className={FIELD} /></div>
      <fieldset>
        <legend className={LABEL}>Who ({picked.size} ticked)</legend>
        {staff.isError ? <Problem>{errorMessage(staff.error, 'Could not load the staff list.')} <button type="button" className="font-semibold underline" onClick={() => staff.refetch()}>Try again</button></Problem> : (
          <>
            <div className="mb-2 mt-1 flex flex-wrap items-center gap-2">
              <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name" aria-label="Find a name" className={`${FIELD} sm:w-56`} />
              <button type="button" className={PLAIN} disabled={!people.length} onClick={() => { setPicked(new Set(picked.size === people.length ? [] : people.map((p) => p.id))); onDirty(); }}>{people.length > 0 && picked.size === people.length ? 'Untick everyone' : 'Tick everyone'}</button>
            </div>
            <div className="flex max-h-44 flex-wrap gap-x-4 gap-y-2 overflow-y-auto text-sm text-gray-800">
              {staff.isPending && <span>Loading names…</span>}
              {shown.map((p) => <label key={p.id} className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={picked.has(p.id)} onChange={(e) => { const next = new Set(picked); if (e.target.checked) next.add(p.id); else next.delete(p.id); setPicked(next); onDirty(); }} />{p.name}</label>)}
              {!staff.isPending && !shown.length && <span className="text-gray-600">No one by that name.</span>}
            </div>
          </>
        )}
      </fieldset>
      <Problem>{(tried && problem) || (save.isError && errorMessage(save.error, 'Could not save. Check your internet and press Save again.'))}</Problem>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={save.isPending} className={PRIMARY}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save</button>
        <button type="button" onClick={onClose} className={PLAIN}>Back</button>
      </div>
    </form>
  );
}
