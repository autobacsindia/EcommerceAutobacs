'use client';

import { useState } from 'react';
import { useIncentiveEntries, useIncentiveEntriesTotals } from '@/hooks/queries/useIncentives';
import {
  currentMonthIST, todayIST, monthLabel, rupees, describeRow, entryQuery,
  type EntryFilters, type IncentiveEntry,
} from '@/lib/incentives';
import EntityLink from '@/components/ui/EntityLink';

/**
 * Every Roav Points entry, for everyone: who, how many points, the order (or
 * Google review) it came from, when, and whether it was earned or reversed.
 * Filters: person, date range, status. Read-only — used by the admin page and
 * the Accounts team's page.
 *
 * The totals come from the server over the WHOLE filter (every page), never
 * added up here from the page on screen.
 */
const errorText = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || fallback;

const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const pts2 = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

const MONTH_STATUS: Record<IncentiveEntry['monthStatus'], { text: string; cls: string }> = {
  open: { text: 'estimate', cls: 'text-blue-700' },
  locked: { text: 'locked', cls: 'text-amber-700' },
  approved: { text: 'approved', cls: 'text-green-700' },
};

export const defaultEntryFilters = (now = new Date()): EntryFilters => ({
  from: `${currentMonthIST(now)}-01`, to: todayIST(now), person: '', status: '',
});

export default function RoavPointsEntries() {
  const [filters, setFilters] = useState<EntryFilters>(() => defaultEntryFilters());
  const set = (patch: Partial<EntryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const { data: totals, isLoading: totalsLoading, error: totalsError } = useIncentiveEntriesTotals(filters);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500">From</span>
          <input type="date" value={filters.from} max={filters.to} onChange={(e) => e.target.value && set({ from: e.target.value })} className="rounded-lg border border-gray-300 px-2 py-1.5" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500">To</span>
          <input type="date" value={filters.to} min={filters.from} onChange={(e) => e.target.value && set({ to: e.target.value })} className="rounded-lg border border-gray-300 px-2 py-1.5" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500">Person</span>
          <select value={filters.person} onChange={(e) => set({ person: e.target.value })} className="min-w-44 rounded-lg border border-gray-300 px-2 py-1.5">
            <option value="">Everyone</option>
            {(totals?.people || []).map((p) => <option key={p.earnerKey} value={p.earnerKey}>{p.name || p.earnerKey}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500">Status</span>
          <select value={filters.status} onChange={(e) => set({ status: e.target.value as EntryFilters['status'] })} className="rounded-lg border border-gray-300 px-2 py-1.5">
            <option value="">All</option>
            <option value="earned">Earned</option>
            <option value="reversed">Reversed</option>
          </select>
        </label>
        <button type="button" onClick={() => setFilters(defaultEntryFilters())} className="rounded-lg border border-gray-300 px-3 py-1.5 hover:bg-gray-50">This month</button>
      </div>

      {totalsError ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorText(totalsError, 'Could not load the totals.')}</p>
      ) : totalsLoading || !totals ? (
        <div aria-label="Loading totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-gray-100" />)}
        </div>
      ) : (
        <Totals totals={totals.totals} byPerson={filters.person ? [] : totals.byPerson} onPick={(earnerKey) => set({ person: earnerKey })} />
      )}

      {/* New filters → back to page one. */}
      <EntriesTable key={entryQuery(filters)} filters={filters} />
    </div>
  );
}

function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-bold text-gray-900">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

function Totals({ totals, byPerson, onPick }: {
  totals: { entries: number; points: number; earnedPoints: number; reversedPoints: number; orders: number; orderValue: number };
  byPerson: { earnerKey: string; name: string; points: number; orders: number; entries: number }[];
  onPick: (earnerKey: string) => void;
}) {
  return (
    <section aria-label="Totals" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card label="Total points" value={pts2(totals.points)} sub={`+${pts2(totals.earnedPoints)} earned · ${pts2(totals.reversedPoints)} reversed`} />
        <Card label="Orders" value={totals.orders.toLocaleString('en-IN')} sub="Orders that earned points in this range" />
        <Card label="Order value ex-GST" value={rupees(totals.orderValue)} sub="Each order counted once" />
        <Card label="Entries" value={totals.entries.toLocaleString('en-IN')} />
      </div>
      <p className="text-xs text-gray-500">
        Points are before each month&apos;s return and rating multipliers. The rupee incentive is worked out per month from the slab — see Month &amp; statements.
      </p>
      {byPerson.length > 1 && (
        <ul className="flex flex-wrap gap-2 text-xs" aria-label="Totals by person">
          {byPerson.map((p) => (
            <li key={p.earnerKey}>
              <button type="button" onClick={() => onPick(p.earnerKey)} className="rounded-full border border-gray-300 bg-white px-3 py-1 hover:bg-gray-50">
                <b>{p.name || p.earnerKey}</b> · {pts2(p.points)} pts · {p.orders} order{p.orders === 1 ? '' : 's'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StatusPill({ e }: { e: IncentiveEntry }) {
  const reversed = e.status === 'reversed';
  return (
    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${reversed ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
      {reversed ? 'Reversed' : 'Earned'}
    </span>
  );
}

function OrderCell({ e }: { e: IncentiveEntry }) {
  if (e.order && e.orderNumber) return <EntityLink type="order" id={e.order} value={e.orderNumber} label="Order number" />;
  if (e.component === 'review') return <span className="text-gray-600">Google review{e.inputs?.customerName ? ` · ${e.inputs.customerName}` : ''}</span>;
  return <span className="text-gray-400">—</span>;
}

function MonthCell({ e }: { e: IncentiveEntry }) {
  const s = MONTH_STATUS[e.monthStatus] || MONTH_STATUS.open;
  return <span className="whitespace-nowrap text-xs text-gray-600">{monthLabel(e.month)} · <span className={s.cls}>{s.text}</span></span>;
}

function EntriesTable({ filters }: { filters: EntryFilters }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1];
  const { data, isLoading, error } = useIncentiveEntries(filters, cursor);

  return (
    <section className="space-y-2" aria-labelledby="all-entries">
      <h2 id="all-entries" className="text-lg font-semibold text-gray-900">Entries</h2>
      {error ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-6 text-center text-sm text-red-600">{errorText(error, 'Could not load the entries.')}</p>
      ) : isLoading || !data ? (
        <p className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-400">Loading entries…</p>
      ) : data.entries.length === 0 ? (
        <p className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-400">No entries for these filters.</p>
      ) : (
        <>
          {/* Phones: one card per entry. */}
          <ul className="space-y-2 md:hidden" aria-label="Entries">
            {data.entries.map((e) => (
              <li key={e._id} className="rounded-xl border border-gray-200 bg-white p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium text-gray-900">{e.person.name || e.person.earnerKey}</span>
                  <span className={`font-semibold ${e.points < 0 ? 'text-red-600' : 'text-gray-900'}`}>{e.points > 0 ? '+' : ''}{pts2(e.points)} pts</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-600">
                  <OrderCell e={e} /><span>{fmtDate(e.eventAt)}</span><StatusPill e={e} />
                </div>
                <p className="mt-1 text-xs text-gray-600">
                  {describeRow(e)}{e.inputs?.valueExGst != null ? ` · ${rupees(e.inputs.valueExGst)} ex-GST` : ''}
                </p>
                <div className="mt-1"><MonthCell e={e} /></div>
              </li>
            ))}
          </ul>
          {/* Wider screens: the table. */}
          <div className="hidden overflow-x-auto rounded-xl border border-gray-200 bg-white md:block">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Person</th>
                  <th className="px-3 py-3">Order</th>
                  <th className="px-3 py-3">What</th>
                  <th className="px-3 py-3 text-right">Order value ex-GST</th>
                  <th className="px-3 py-3 text-right">Points</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Month</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.entries.map((e) => (
                  <tr key={e._id}>
                    <td className="whitespace-nowrap px-3 py-2 text-gray-700">{fmtDate(e.eventAt)}</td>
                    <td className="px-3 py-2 font-medium text-gray-900">{e.person.name || e.person.earnerKey}</td>
                    <td className="px-3 py-2 font-mono"><OrderCell e={e} /></td>
                    <td className="px-3 py-2 text-gray-700">{describeRow(e)}</td>
                    <td className="px-3 py-2 text-right">{e.inputs?.valueExGst != null ? rupees(e.inputs.valueExGst) : '—'}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${e.points < 0 ? 'text-red-600' : 'text-gray-900'}`}>{e.points > 0 ? '+' : ''}{pts2(e.points)}</td>
                    <td className="px-3 py-2"><StatusPill e={e} /></td>
                    <td className="px-3 py-2"><MonthCell e={e} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {(cursors.length > 1 || data?.nextCursor) && (
        <div className="flex gap-2">
          {cursors.length > 1 && <button type="button" onClick={() => setCursors(cursors.slice(0, -1))} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50">Newer</button>}
          {data?.nextCursor && <button type="button" onClick={() => setCursors([...cursors, data.nextCursor])} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50">Older</button>}
        </div>
      )}
      <p className="text-xs text-gray-500">An order&apos;s value shows on each of its lines; the totals above count it once.</p>
    </section>
  );
}
