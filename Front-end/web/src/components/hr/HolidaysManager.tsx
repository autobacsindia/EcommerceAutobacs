'use client';

import { useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel, todayIST } from '@/lib/hr/format';
import type { Holiday, HolidayKind, HolidaySaved, WorkSite } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh,
} from './HrStates';

const thisYear = () => Number(todayIST().slice(0, 4));

/** HR is told when a holiday lands on someone's leave; only HR can decide to give the day back. */
export const onLeaveText = (out: HolidaySaved) => (out.onLeave?.length
  ? `${out.onLeave.map((p) => p.name).join(', ')} already had approved leave on this day. Their leave count has not changed. To give the day back, open their page under Employees.` : '');

/** Add a holiday or a home day for everyone, or change `existing`. Also used by the company calendar. */
export function HolidayForm({ year, sites, existing, day, startAs = 'holiday', onDone, onDirty }: {
  year: number; sites: WorkSite[]; existing?: Holiday; day?: string; startAs?: HolidayKind; onDone: (saved?: HolidaySaved) => void; onDirty?: () => void;
}) {
  const qc = useQueryClient();
  const [date, setDate] = useState(existing?.date ?? day ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [kind, setKind] = useState<HolidayKind>(existing?.kind ?? startAs);
  const home = kind === 'work_from_home';
  const [optional, setOptional] = useState(existing?.optional ?? false);
  const [only, setOnly] = useState<string[]>(existing?.sites ?? []);
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => {
      const input = { date, name: name.trim(), kind, optional: !home && optional, sites: only };
      return existing ? hrApi.updateHoliday(existing.id, existing.updatedAt ?? '', input) : hrApi.createHoliday(input);
    },
    onSuccess: (out) => {
      qc.invalidateQueries({ queryKey: hrKeys.holidays(Number(out.holiday.date.slice(0, 4))) });
      // Day statuses (holiday vs absent) are recomputed from this list.
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      if (existing) qc.invalidateQueries({ queryKey: hrKeys.holidays(existing.year) });
      onDone(out);
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError('Pick the day.'); return; }
    if (!name.trim()) { setError(home ? 'Say what the day is (for example "First Onam").' : 'Give the holiday a name (for example "Christmas").'); return; }
    setError(null);
    m.mutate();
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} onChange={onDirty} className={`${hrCard} mb-4 grid gap-3 p-4 sm:grid-cols-2`} aria-label={existing ? 'Change the day' : 'Add a day'}>
      <fieldset className="text-sm text-gray-700 sm:col-span-2">
        <legend className="mb-1">What kind of day</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {([['holiday', 'Holiday'], ['work_from_home', 'Everyone works from home']] as const).map(([value, label]) => (
            <label key={value} className="flex items-center gap-1.5"><input type="radio" name="day-kind" checked={kind === value} disabled={busy} onChange={() => setKind(value)} />{label}</label>
          ))}
        </div>
        {home && <p className="mt-1 text-gray-600">A normal working day. Everyone clocks in from home and nobody needs to ask.</p>}
      </fieldset>
      <label className="text-sm text-gray-700">Day
        <input type="date" value={date} min={`${year - 1}-01-01`} onChange={(e) => setDate(e.target.value)} className={hrInput} disabled={busy} />
      </label>
      <label className="text-sm text-gray-700">Name
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={home ? 'First Onam' : 'Christmas'} className={hrInput} disabled={busy} />
      </label>
      {!home && <label className="flex items-center gap-2 text-sm text-gray-700 sm:col-span-2">
        <input type="checkbox" checked={optional} onChange={(e) => setOptional(e.target.checked)} disabled={busy} />
        Optional (restricted) holiday — staff may take it, the office stays open
      </label>}
      {sites.length > 1 && (
        <fieldset className="text-sm text-gray-700 sm:col-span-2">
          <legend className="mb-1">Only for these work sites <span className="text-gray-500">(leave all unticked for the whole company)</span></legend>
          <div className="flex flex-wrap gap-3">
            {sites.map((s) => (
              <label key={s.id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={only.includes(s.id)} disabled={busy}
                  onChange={(e) => setOnly((cur) => (e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id)))} />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : existing ? 'Save' : home ? 'Add home day' : 'Add holiday'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => onDone()}>Cancel</button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function HolidayRow({ h, siteName, year, onEdit }: { h: Holiday; siteName: (id: string) => string; year: number; onEdit: () => void }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const m = useMutation({
    mutationFn: () => hrApi.deleteHoliday(h.id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: hrKeys.holidays(year) }); qc.invalidateQueries({ queryKey: hrKeys.employees() }); },
    onError: (err) => { if (describeHrError(err).kind === 'notFound') qc.invalidateQueries({ queryKey: hrKeys.holidays(year) }); },
  });
  const past = h.date < todayIST();
  return (
    <tr>
      <td className={`${hrTd} whitespace-nowrap`}>{dayLabel(h.date)}</td>
      <td className={hrTd}>{h.name} {h.optional && <StatusChip tone="info">Optional</StatusChip>}{h.kind === 'work_from_home' && <StatusChip tone="info">Work from home</StatusChip>}</td>
      <td className={hrTd}>{h.sites.length ? h.sites.map(siteName).join(', ') : 'Whole company'}</td>
      <td className={hrTd}>
        {confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-gray-700">{h.kind === 'work_from_home' ? 'Remove this home day? It becomes a normal office day.' : past ? 'This day is past: removing it can turn it into absent days. Remove?' : 'Remove this holiday?'}</span>
            <button type="button" className={hrBtnDanger} disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? 'Removing…' : 'Yes, remove'}</button>
            <button type="button" className={hrBtnGhost} disabled={m.isPending} onClick={() => setConfirm(false)}>No</button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={hrBtnGhost} aria-label={`Change ${h.name}`} onClick={onEdit}><Pencil className="h-4 w-4" aria-hidden="true" /> Change</button>
            <button type="button" className={hrBtnGhost} aria-label={`Remove ${h.name}`} onClick={() => setConfirm(true)}><Trash2 className="h-4 w-4" aria-hidden="true" /> Remove</button>
          </div>
        )}
        {m.isError && <p role="alert" className="mt-1 text-sm text-red-700">{describeHrError(m.error).message}</p>}
      </td>
    </tr>
  );
}

/** The year's holiday list (company-wide or per work site), the same list the RV Team app shows. */
export default function HolidaysManager() {
  const [year, setYear] = useState(thisYear);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Holiday | null>(null);
  const [note, setNote] = useState('');
  const done = (out?: HolidaySaved) => { setAdding(false); setEditing(null); setNote(out ? onLeaveText(out) : ''); };
  const list = useHrList<Holiday>(hrKeys.holidays(year), (cursor) => hrApi.listHolidays(year, cursor));
  const sitesQ = useQuery({ queryKey: hrKeys.sites(), queryFn: () => hrApi.listSites(), retry: false });
  const sites = (sitesQ.data?.items ?? []).filter((s) => s.active);
  const allSites = sitesQ.data?.items ?? [];
  const siteName = (id: string) => allSites.find((s) => s.id === id)?.name ?? 'A work site';
  return (
    <div className="max-w-5xl">
      <HrPageHeader
        title={`Holidays · ${year}`}
        sub="A holiday is a paid day off. Someone who works on it is marked 'worked a holiday'. Sundays are always off. You can also add a day when everyone works from home."
        actions={(
          <>
            <button type="button" className={hrBtnGhost} aria-label="Previous year" onClick={() => setYear((y) => y - 1)}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" className={hrBtnGhost} aria-label="Next year" disabled={year > thisYear()} onClick={() => setYear((y) => y + 1)}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            {!adding && <button type="button" className={hrBtnPrimary} onClick={() => { setEditing(null); setAdding(true); }}><Plus className="h-4 w-4" aria-hidden="true" /> Add holiday</button>}
          </>
        )}
      />
      {note && <p role="status" className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>}
      {adding && <HolidayForm year={year} sites={sites} onDone={done} />}
      {editing && <HolidayForm key={editing.id} year={year} sites={sites} existing={editing} onDone={done} />}
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title={`No holidays for ${year} yet`}>Add the year&rsquo;s holidays so they are not counted as absent days.</HrEmpty>
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={hrTable}>
            <thead><tr><th className={hrTh}>Day</th><th className={hrTh}>Holiday</th><th className={hrTh}>Applies to</th><th className={hrTh}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.rows.map((h) => <HolidayRow key={h.id} h={h} year={year} siteName={siteName} onEdit={() => { setAdding(false); setNote(''); setEditing(h); }} />)}</tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
    </div>
  );
}
