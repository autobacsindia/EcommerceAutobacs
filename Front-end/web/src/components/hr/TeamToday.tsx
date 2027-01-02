'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { timeLabel } from '@/lib/hr/format';
import type { TeamTodayGroup, TeamTodayPerson } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { PersonCell } from './Initials';
import { useHrList } from './useHrList';
import { HrErrorState, HrLoadMore, HrLoading, hrCard } from './HrStates';

export const TEAM_TODAY_GROUPS: { key: TeamTodayGroup; label: string; cls: string }[] = [
  { key: 'present', label: 'At work', cls: 'text-emerald-700' },
  { key: 'late', label: 'Late', cls: 'text-amber-700' },
  { key: 'on_leave', label: 'On leave', cls: 'text-sky-700' },
  { key: 'not_in', label: 'Not in yet', cls: 'text-red-700' },
  { key: 'clocked_out', label: 'Clocked out', cls: 'text-gray-700' },
  { key: 'off', label: 'Day off', cls: 'text-gray-500' },
];

/**
 * Today at a glance: counts per group, computed by the SERVER over everyone in
 * the caller's scope (GET /hr/team/today) — not over the rows loaded below.
 * Click a group to list its people (cursor-paginated).
 */
export default function TeamToday({ team }: { team?: string }) {
  const [open, setOpen] = useState<TeamTodayGroup | null>(null);
  const q = useQuery({
    queryKey: hrKeys.teamToday({ team }),
    queryFn: () => hrApi.teamToday({ team }),
    refetchInterval: 60_000,
    retry: false,
  });
  if (q.isError) return <HrErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <section aria-label="Today at a glance" className="mb-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {TEAM_TODAY_GROUPS.map((g) => (
          <button
            key={g.key}
            type="button"
            aria-pressed={open === g.key}
            onClick={() => setOpen(open === g.key ? null : g.key)}
            className={`${hrCard} p-4 text-left ${open === g.key ? 'ring-2 ring-emerald-600' : 'hover:bg-gray-50'}`}
          >
            <span className={`block text-2xl font-bold ${g.cls}`}>{q.data ? q.data.counts[g.key] : '…'}</span>
            <span className="block text-xs font-medium text-gray-500">{g.label}</span>
          </button>
        ))}
      </div>
      {q.data?.truncated && <p className="mt-2 text-xs text-gray-500">Counted over the first 2000 people only.</p>}
      {open && <GroupPeople group={open} team={team} />}
    </section>
  );
}

function GroupPeople({ group, team }: { group: TeamTodayGroup; team?: string }) {
  const list = useHrList<TeamTodayPerson>(
    hrKeys.teamTodayPeople({ group, team }),
    (cursor) => hrApi.teamTodayPeople({ group, team, cursor }),
  );
  const label = TEAM_TODAY_GROUPS.find((g) => g.key === group)?.label ?? group;
  if (list.isError) return <HrErrorState error={list.error} onRetry={() => list.refetch()} />;
  return (
    <div className={`${hrCard} mt-3 p-3`}>
      <h3 className="mb-2 text-sm font-bold text-gray-900">{label}</h3>
      {list.isPending ? <HrLoading /> : !list.rows.length ? (
        <p className="text-sm text-gray-500">Nobody here.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {list.rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2">
              <PersonCell name={p.name} sub={[p.designation || p.team, p.employeeCode].filter(Boolean).join(' · ')} />
              <span className="flex items-center gap-2 text-sm text-gray-600">
                {p.firstIn ? `In ${timeLabel(p.firstIn)}` : p.off === 'no_clock' ? 'Need not clock in' : `Shift ${p.shift.start}`}
                {p.workFromHome && <StatusChip tone="info">From home</StatusChip>}
                {p.late && <StatusChip tone="warn">{`Late ${p.lateMinutes}m`}</StatusChip>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
    </div>
  );
}
