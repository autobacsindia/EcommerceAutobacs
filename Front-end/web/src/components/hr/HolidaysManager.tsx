'use client';

import { useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel, todayIST } from '@/lib/hr/format';
import type { Holiday, WorkSite } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh,
} from './HrStates';

const thisYear = () => Number(todayIST().slice(0, 4));

function AddHoliday({ year, sites, onDone }: { year: number; sites: WorkSite[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [optional, setOptional] = useState(false);
  const [only, setOnly] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => hrApi.createHoliday({ date, name: name.trim(), optional, sites: only }),
    onSuccess: (out) => {
      qc.invalidateQueries({ queryKey: hrKeys.holidays(Number(out.holiday.date.slice(0, 4))) });
      // Day statuses (holiday vs absent) are recomputed from this list.
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError('Pick the day.'); return; }
    if (!name.trim()) { setError('Give the holiday a name (for example "Christmas").'); return; }
    setError(null);
    m.mutate();
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} className={`${hrCard} mb-4 grid gap-3 p-4 sm:grid-cols-2`} aria-label="Add a holiday">
      <label className="text-sm text-gray-700">Day
        <input type="date" value={date} min={`${year - 1}-01-01`} onChange={(e) => setDate(e.target.value)} className={hrInput} disabled={busy} />
      </label>
      <label className="text-sm text-gray-700">Name
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Christmas" className={hrInput} disabled={busy} />
      </label>
      <label className="flex items-center gap-2 text-sm text-gray-700 sm:col-span-2">
        <input type="checkbox" checked={optional} onChange={(e) => setOptional(e.target.checked)} disabled={busy} />
        Optional (restricted) holiday — staff may take it, the office stays open
      </label>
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
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Add holiday'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function HolidayRow({ h, siteName, year }: { h: Holiday; siteName: (id: string) => string; year: number }) {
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
      <td className={hrTd}>{h.name} {h.optional && <StatusChip tone="info">Optional</StatusChip>}</td>
      <td className={hrTd}>{h.sites.length ? h.sites.map(siteName).join(', ') : 'Whole company'}</td>
      <td className={hrTd}>
        {confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-gray-700">{past ? 'This day is past: removing it can turn it into absent days. Remove?' : 'Remove this holiday?'}</span>
            <button type="button" className={hrBtnDanger} disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? 'Removing…' : 'Yes, remove'}</button>
            <button type="button" className={hrBtnGhost} disabled={m.isPending} onClick={() => setConfirm(false)}>No</button>
          </div>
        ) : (
          <button type="button" className={hrBtnGhost} aria-label={`Remove ${h.name}`} onClick={() => setConfirm(true)}><Trash2 className="h-4 w-4" aria-hidden="true" /> Remove</button>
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
  const list = useHrList<Holiday>(hrKeys.holidays(year), (cursor) => hrApi.listHolidays(year, cursor));
  const sitesQ = useQuery({ queryKey: hrKeys.sites(), queryFn: () => hrApi.listSites(), retry: false });
  const sites = (sitesQ.data?.items ?? []).filter((s) => s.active);
  const allSites = sitesQ.data?.items ?? [];
  const siteName = (id: string) => allSites.find((s) => s.id === id)?.name ?? 'A work site';
  return (
    <div className="max-w-5xl">
      <HrPageHeader
        title={`Holidays · ${year}`}
        sub="A holiday is a paid day off. Someone who works on it is marked 'worked a holiday'."
        actions={(
          <>
            <button type="button" className={hrBtnGhost} aria-label="Previous year" onClick={() => setYear((y) => y - 1)}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" className={hrBtnGhost} aria-label="Next year" disabled={year > thisYear()} onClick={() => setYear((y) => y + 1)}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            {!adding && <button type="button" className={hrBtnPrimary} onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Add holiday</button>}
          </>
        )}
      />
      {adding && <AddHoliday year={year} sites={sites} onDone={() => setAdding(false)} />}
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title={`No holidays for ${year} yet`}>Add the year&rsquo;s holidays so they are not counted as absent days.</HrEmpty>
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={hrTable}>
            <thead><tr><th className={hrTh}>Day</th><th className={hrTh}>Holiday</th><th className={hrTh}>Applies to</th><th className={hrTh}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.rows.map((h) => <HolidayRow key={h.id} h={h} year={year} siteName={siteName} />)}</tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
    </div>
  );
}
