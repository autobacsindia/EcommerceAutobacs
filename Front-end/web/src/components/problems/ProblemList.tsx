'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CheckCircle2, Lightbulb, Plus } from 'lucide-react';
import { ListClear, ListDateRange, ListSearch, ListSelect } from '@/components/panel/ListControls';
import { formatDateIST } from '@/lib/datetime';
import { useProblemMeta, useProblemPages } from './hooks';
import { STATUS_STYLE, durationLabel, type ProblemFilters, type ProblemRow, type ProblemSort, type ProblemTab } from './types';

const SORTS: { value: ProblemSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'updated', label: 'Recently updated' },
];

export function StatusPill({ status, label }: { status: ProblemRow['status']; label: string }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_STYLE[status]}`}>{label}</span>;
}

function ProblemCard({ p, base }: { p: ProblemRow; base: string }) {
  return (
    <Link href={`${base}/${p.id}`} className="block rounded-xl border border-gray-200 bg-white p-4 transition hover:border-blue-400">
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 break-words font-semibold text-gray-900">{p.title}</h2>
        <StatusPill status={p.status} label={p.statusLabel} />
      </div>
      <p className="mt-1 text-sm text-gray-600">
        {p.mine ? 'You' : p.by} · {p.teamLabel} · {formatDateIST(p.createdAt)}
        {p.attemptCount > 0 && ` · ${p.attemptCount} ${p.attemptCount === 1 ? 'try' : 'tries'}`}
      </p>
      {p.status === 'resolved' && (
        <div className="mt-2 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900">
          <p className="flex items-center gap-1 text-xs font-medium text-emerald-700">
            <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
            Solved {formatDateIST(p.resolvedAt)}{p.timeToResolveMs != null && ` · took ${durationLabel(p.timeToResolveMs)}`}
          </p>
          {p.resolutionPreview && <p className="mt-1 line-clamp-2 whitespace-pre-line">{p.resolutionPreview}</p>}
        </div>
      )}
    </Link>
  );
}

const EMPTY: Omit<ProblemFilters, 'tab'> = { status: '', team: '', from: '', to: '', q: '', sort: 'newest' };

/**
 * Problems staff ran into, what they tried and how they solved them.
 * "My problems" is what this person reported; "Solved by the team" is every
 * resolved problem — the shared know-how. `base` is /team/problems or /admin/problems.
 */
export default function ProblemList({ base }: { base: string }) {
  const meta = useProblemMeta();
  const [tab, setTab] = useState<ProblemTab>('mine');
  const [f, setF] = useState(EMPTY);
  const set = (patch: Partial<typeof EMPTY>) => setF((cur) => ({ ...cur, ...patch }));
  const filters: ProblemFilters = { tab, ...f };
  const pages = useProblemPages(filters);
  const problems = pages.data?.pages.flatMap((p) => p.problems) ?? [];
  const canSeeMore = !!meta.data?.isAdmin || !!meta.data?.headOf;
  const tabs: { value: ProblemTab; label: string }[] = [
    { value: 'mine', label: 'My problems' },
    { value: 'solved', label: 'Solved by the team' },
    ...(canSeeMore ? [{ value: 'all' as const, label: meta.data?.isAdmin ? 'Everyone' : 'My team' }] : []),
  ];
  const filtered = Object.entries(f).some(([k, v]) => k !== 'sort' && v);

  return (
    <div className="max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">Problems</h1>
          <p className="mt-1 text-sm text-gray-600">Note a problem, what you tried, and how you fixed it — so the next person fixes it faster.</p>
        </div>
        <Link href={`${base}/new`} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">
          <Plus aria-hidden className="h-4 w-4" />Report a problem
        </Link>
      </div>

      <div role="tablist" aria-label="Which problems" className="mb-3 flex gap-1 overflow-x-auto border-b border-gray-200">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => { setTab(t.value); if (t.value === 'solved') set({ status: '' }); }}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === t.value ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ListSearch value={f.q} onChange={(q) => set({ q })} placeholder="Search problems and fixes" label="Search problems" />
        {tab !== 'solved' && (
          <ListSelect label="Status" value={f.status} onChange={(status) => set({ status })} allLabel="Any status" options={meta.data?.statuses ?? []} />
        )}
        <ListSelect label="Department" value={f.team} onChange={(team) => set({ team })} allLabel="All departments" options={meta.data?.teams ?? []} />
        <ListDateRange label="Reported" from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
        <ListSelect label="Sort" value={f.sort} onChange={(sort) => set({ sort: sort as ProblemSort })} options={SORTS} />
        {filtered && <ListClear onClear={() => setF({ ...EMPTY, sort: f.sort })} />}
      </div>

      {pages.isLoading && <p className="text-sm text-gray-500">Loading problems…</p>}
      {pages.isError && (
        <p className="text-sm text-red-700">
          Problems could not be loaded. <button type="button" className="underline" onClick={() => pages.refetch()}>Try again</button>
        </p>
      )}
      {pages.isSuccess && !problems.length && (
        <div className="rounded-xl border border-dashed border-gray-300 p-10 text-center">
          <Lightbulb aria-hidden className="mx-auto h-8 w-8 text-gray-400" />
          <p className="mt-2 text-sm text-gray-600">
            {filtered ? 'No problems match.' : tab === 'solved' ? 'No solved problems yet.' : tab === 'mine' ? 'You have not reported any problems.' : 'No problems yet.'}
          </p>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {problems.map((p) => <ProblemCard key={p.id} p={p} base={base} />)}
      </div>
      {pages.hasNextPage && (
        <div className="mt-4 text-center">
          <button type="button" disabled={pages.isFetchingNextPage} onClick={() => pages.fetchNextPage()} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-800 disabled:opacity-50">
            {pages.isFetchingNextPage ? 'Loading…' : 'Show more'}
          </button>
        </div>
      )}
    </div>
  );
}
