'use client';

import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { CalendarCheck2, CalendarRange, ChevronLeft, ChevronRight, CircleCheck, Hourglass, Layers, RefreshCw, TriangleAlert } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { taskKeys } from '@/hooks/queries/keys';
import { formatDateIST } from '@/lib/datetime';
import { StatTile } from './StatTile';
import { Chip, PriorityFlag, SkeletonRows, StatusPill } from './ui';
import {
  FIRST_MONTH, TASK_PRIORITIES, formatDue, monthLabel, shiftMonth, todayIST,
  type MonthGroup, type MonthPage, type MonthSort, type MonthTask, type MonthTiming, type MonthWho,
} from './types';

const SORTS: { value: MonthSort; label: string }[] = [
  { value: 'due', label: 'Due date' },
  { value: 'completed', label: 'Completed date' },
  { value: 'priority', label: 'Priority' },
  { value: 'title', label: 'Title (A–Z)' },
  { value: 'number', label: 'Task number' },
];

type Filters = { group: MonthGroup; who: MonthWho; status: string; priority: string; place: string; timing: MonthTiming; sort: MonthSort };
const NO_FILTERS: Omit<Filters, 'sort' | 'who'> = { group: 'all', status: '', priority: '', place: '', timing: '' };

/** The month's line about one task: what happened to it, in plain words. */
function outcome(t: MonthTask): { text: string; tone: string } {
  const done = t.completedAt ? formatDateIST(t.completedAt) : '';
  if (t.month.completed && t.month.late) return { text: `Done late · ${done}`, tone: 'bg-red-50 text-red-700' };
  if (t.month.completed) return { text: `Done on time · ${done}`, tone: 'bg-emerald-50 text-emerald-700' };
  if (t.month.overdue && t.bucket === 'done') return { text: `Done late · ${done}`, tone: 'bg-red-50 text-red-700' };
  if (t.month.overdue) return { text: 'Late · still open', tone: 'bg-red-50 text-red-700' };
  return { text: 'Pending', tone: 'bg-amber-50 text-amber-800' };
}

/**
 * "My month": everything of yours due or finished in one month — what you
 * completed, what went late (finished late counts as late too) and what is still
 * pending. Counts at the top, filters and sort below, each row opens the task.
 */
export function MonthView({ onOpen }: { onOpen: (id: string) => void }) {
  const thisMonth = todayIST().slice(0, 7);
  const lastMonth = shiftMonth(thisMonth, 12);
  const [month, setMonthState] = useState(thisMonth);
  // Another month has other lists and projects: the place filter starts over.
  const setMonth = (m: string) => { setMonthState(m); setF((cur) => ({ ...cur, place: '' })); };
  const [f, setF] = useState<Filters>({ ...NO_FILTERS, who: 'me', sort: 'due' });
  const set = (patch: Partial<Filters>) => setF((cur) => ({ ...cur, ...patch }));

  const params = { month, ...f };
  const pages = useInfiniteQuery({
    queryKey: taskKeys.month(params),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ month, sort: f.sort, who: f.who });
      if (f.group !== 'all') qs.set('group', f.group);
      for (const k of ['status', 'priority', 'place', 'timing'] as const) if (f[k]) qs.set(k, f[k]);
      if (pageParam) qs.set('cursor', pageParam);
      return apiClient.get<MonthPage>(`/staff/tasks/month?${qs}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    // The numbers stay on screen while another month or filter loads.
    placeholderData: keepPreviousData,
  });
  const first = pages.data?.pages[0];
  const counts = first?.counts;
  const places = first?.places;
  const rows = pages.data?.pages.flatMap((p) => p.tasks) ?? [];
  const narrowed = f.group !== 'all' || !!(f.status || f.priority || f.place || f.timing);
  const finishedLatePressed = f.group === 'completed' && f.timing === 'late';
  const pick = (group: MonthGroup) => set({ group: f.group === group && !f.timing ? 'all' : group, timing: '' });

  const control = 'h-8 min-w-0 truncate rounded-full border border-gray-200 bg-white pl-3 pr-7 text-[13px] font-medium text-gray-700 hover:border-gray-300 hover:bg-gray-50';
  const arrow = 'flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <section aria-label="My month" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Month">
          <button type="button" aria-label="Previous month" className={arrow} disabled={month <= FIRST_MONTH} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft aria-hidden className="h-4 w-4" />
          </button>
          <h2 aria-live="polite" className="min-w-[9.5rem] text-center text-base font-semibold text-gray-900">{monthLabel(month)}</h2>
          <button type="button" aria-label="Next month" className={arrow} disabled={month >= lastMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight aria-hidden className="h-4 w-4" />
          </button>
        </div>
        {month !== thisMonth && (
          <button type="button" onClick={() => setMonth(thisMonth)} className="rounded-full border border-gray-200 bg-white px-3 py-1 text-[13px] font-medium text-gray-700 hover:bg-gray-50">
            This month
          </button>
        )}
        <div className="ml-auto flex rounded-full border border-gray-200 bg-white p-0.5" role="tablist" aria-label="Whose tasks">
          {([['me', 'Assigned to me'], ['byMe', 'Assigned by me']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={f.who === value}
              onClick={() => set({ who: value, place: '' })}
              className={`rounded-full px-3 py-1 text-[13px] font-medium ${f.who === value ? 'bg-blue-600 text-white' : 'text-gray-600 hover:text-gray-900'}`}
            >{label}</button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap" role="group" aria-label="This month's numbers">
        <StatTile compact icon={Layers} label="All" value={counts?.all ?? 0} onClick={() => set({ group: 'all', timing: '' })} pressed={f.group === 'all' && !f.timing} />
        <StatTile compact icon={CircleCheck} label="Completed" value={counts?.completed ?? 0} tone="green" onClick={() => pick('completed')} pressed={f.group === 'completed' && !f.timing} />
        <StatTile compact icon={TriangleAlert} label="Overdue" value={counts?.overdue ?? 0} tone="red" onClick={() => pick('overdue')} pressed={f.group === 'overdue' && !f.timing} />
        <StatTile compact icon={Hourglass} label="Pending" value={counts?.pending ?? 0} tone="amber" onClick={() => pick('pending')} pressed={f.group === 'pending' && !f.timing} />
        <StatTile
          compact icon={CalendarCheck2} label="Finished late" value={counts?.finishedLate ?? 0} tone="neutral"
          onClick={() => set(finishedLatePressed ? { group: 'all', timing: '' } : { group: 'completed', timing: 'late' })}
          pressed={finishedLatePressed}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <select aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })} className={control}>
          <option value="">Any status</option>
          <option value="todo">To do</option>
          <option value="in_progress">In progress</option>
          <option value="done">Complete</option>
        </select>
        <select aria-label="Priority" value={f.priority} onChange={(e) => set({ priority: e.target.value })} className={control}>
          <option value="">Any priority</option>
          {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <select aria-label="List or project" value={f.place} onChange={(e) => set({ place: e.target.value })} className={`${control} max-w-[14rem]`}>
          <option value="">Any list or project</option>
          {(places?.lists ?? []).map((l) => (
            <option key={l.id} value={`list:${l.id}`}>{l.folder ? `${l.folder.name} › ${l.name}` : l.name}</option>
          ))}
          {[...new Map((places?.lists ?? []).filter((l) => l.folder).map((l) => [l.folder!.id, l.folder!])).values()].map((fo) => (
            <option key={fo.id} value={`folder:${fo.id}`}>Folder: {fo.name}</option>
          ))}
          {(places?.projects ?? []).map((p) => <option key={p.id} value={`project:${p.id}`}>Project: {p.name}</option>)}
          {places?.hasNone && <option value="none">Not in a list or project</option>}
        </select>
        <select aria-label="Late or on time" value={f.timing} onChange={(e) => set({ timing: e.target.value as MonthTiming })} className={control}>
          <option value="">Late or on time</option>
          <option value="late">Late only</option>
          <option value="onTime">On time only</option>
        </select>
        <label className="flex items-center gap-1.5 text-[13px] text-gray-600 sm:ml-auto">
          Sort
          <select aria-label="Sort" value={f.sort} onChange={(e) => set({ sort: e.target.value as MonthSort })} className={control}>
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        {narrowed && (
          <button type="button" onClick={() => set(NO_FILTERS)} className="text-[13px] font-medium text-blue-700 hover:underline">Clear filters</button>
        )}
      </div>

      {pages.isPending ? (
        <div role="status" aria-label="Loading"><SkeletonRows rows={6} /></div>
      ) : pages.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Could not load this month.
          <button type="button" onClick={() => pages.refetch()} className="ml-2 inline-flex items-center gap-1 font-medium underline"><RefreshCw aria-hidden className="h-3.5 w-3.5" />Try again</button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
          <CalendarRange aria-hidden className="mx-auto h-6 w-6 text-gray-400" />
          <p className="mt-2 text-sm font-medium text-gray-800">{narrowed ? 'No tasks match these filters' : `No tasks in ${monthLabel(month)}`}</p>
          <p className="mt-0.5 text-[13px] text-gray-500">
            {narrowed ? 'Try another filter, or clear them.' : f.who === 'me' ? 'Tasks given to you that are due or finished this month show up here.' : 'Tasks you gave others that are due or finished this month show up here.'}
          </p>
        </div>
      ) : (
        <ul className={`divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white ${pages.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={pages.isFetching}>
          {rows.map((t) => {
            const o = outcome(t);
            return (
              <li key={t.id}>
                <button type="button" onClick={() => onOpen(t.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-gray-50">
                  <span className="flex min-w-0 flex-1 basis-60 items-center gap-2">
                    <span className="shrink-0 text-xs tabular-nums text-gray-500">{t.code}</span>
                    <span className={`truncate text-sm font-medium ${t.status === 'done' ? 'text-gray-600' : 'text-gray-900'}`}>{t.title}</span>
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-2">
                    <PriorityFlag priority={t.priority} />
                    <StatusPill status={t.status}>{t.statusLabel}</StatusPill>
                    <span className="text-xs text-gray-600">{t.dueOn ? `Due ${formatDue(t.dueOn, t.dueTime)}` : 'No due date'}</span>
                    <Chip tone={o.tone}>{o.text}</Chip>
                    {f.who === 'byMe' && t.assignees[0] && <span className="text-xs text-gray-500">for {t.assignees.map((p) => p.name).join(', ')}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {pages.hasNextPage && (
        <button type="button" disabled={pages.isFetchingNextPage} onClick={() => pages.fetchNextPage()} className="w-full rounded-md border border-gray-200 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {pages.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </section>
  );
}
