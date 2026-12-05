'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery, keepPreviousData } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { errorMessage } from '@/components/staff/sales/types';
import SoupCard from './SoupCard';
import { soupKeys } from './keys';
import {
  HEATS, HEAT_STYLE, SOURCES, TEAMS, heldFor,
  type Board, type Heat, type HeatCounts, type SoupItem, type Trend,
} from './types';

/*
  The heat board: every team's soup as a column of cards coloured by heat, the
  counts per heat, the hottest holders, and how many items went late per day.
  Admin: every team (filter by one). Team head: their own team only — the
  server decides the scope, this page only shows what it was given.
  Counts come from the server; cards are keyset pages, hottest first.
*/

const select = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm';
const teamOf = (i: SoupItem) => (!i.owner.id && i.owner.source !== 'team' && i.owner.source !== 'admin_to_act' ? 'unassigned' : i.owner.team || i.team || 'unassigned');
const total = (c: HeatCounts) => c.cool + c.warm + c.hot + c.burning;

function HeatBar({ counts }: { counts: HeatCounts }) {
  const t = total(counts) || 1;
  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-gray-100" aria-hidden>
      {HEATS.map((h) => <div key={h} className={HEAT_STYLE[h].bar} style={{ width: `${(counts[h] / t) * 100}%` }} />)}
    </div>
  );
}

function TrendChart({ team }: { team?: string }) {
  const [days, setDays] = useState<'7' | '30'>('7');
  const params = { days, ...(team ? { team } : {}) };
  const q = useQuery({
    queryKey: soupKeys.trend(params),
    queryFn: () => apiClient.get<Trend>(`/staff/hot-soup/trend?${new URLSearchParams(params)}`),
    placeholderData: keepPreviousData,
  });
  const byDay = useMemo(() => {
    const m = new Map<string, { late: number; stillOpen: number }>();
    for (const r of q.data?.rows ?? []) {
      const d = m.get(r.day) ?? { late: 0, stillOpen: 0 };
      d.late += r.late; d.stillOpen += r.stillOpen;
      m.set(r.day, d);
    }
    return [...m.entries()];
  }, [q.data]);
  const max = Math.max(1, ...byDay.map(([, d]) => d.late));
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-gray-900">Went late, per day</h2>
        <select aria-label="Trend period" className={select} value={days} onChange={(e) => setDays(e.target.value as '7' | '30')}>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>
      </div>
      {q.isError && <p role="alert" className="mt-2 text-sm text-red-700">{errorMessage(q.error, 'Could not load the trend.')}</p>}
      {byDay.length === 0 && !q.isPending ? (
        <p className="mt-3 text-sm text-gray-500">Nothing went late in this period.</p>
      ) : (
        <ol className="mt-3 flex h-32 items-end gap-1" aria-label="Late items per day">
          {byDay.map(([day, d]) => (
            <li key={day} className="flex flex-1 flex-col items-center gap-1" title={`${day}: ${d.late} went late, ${d.stillOpen} still open`}>
              <div className="flex w-full flex-col justify-end" style={{ height: `${(d.late / max) * 100}px` }}>
                <div className="w-full rounded-t bg-red-500" style={{ height: `${(d.stillOpen / Math.max(1, d.late)) * 100}%` }} />
                <div className="w-full flex-1 rounded-t bg-orange-300" />
              </div>
              <span className="text-[10px] text-gray-500">{day.slice(8)}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-xs text-gray-500"><span className="inline-block h-2 w-2 rounded-sm bg-orange-300" /> moved on since · <span className="inline-block h-2 w-2 rounded-sm bg-red-500" /> still open</p>
    </section>
  );
}

export default function HeatBoard({ admin }: { admin: boolean }) {
  const [team, setTeam] = useState('');
  const [subject, setSubject] = useState('');
  const [heat, setHeat] = useState<'' | Heat>('');
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const params: Record<string, string> = {
    ...(team ? { team } : {}), ...(subject ? { subject } : {}), ...(heat ? { heat } : {}),
    ...(person && !['unassigned', 'admin_to_act'].includes(person.id) && !person.id.startsWith('team:') ? { person: person.id } : {}),
  };
  const q = useInfiniteQuery({
    queryKey: soupKeys.board(params),
    queryFn: ({ pageParam }) => apiClient.get<Board>(`/staff/hot-soup/board?${new URLSearchParams({ ...params, limit: '60', ...(pageParam ? { cursor: pageParam } : {}) })}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });
  const first = q.data?.pages[0];
  const items = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  const columns = useMemo(() => {
    const by = new Map<string, SoupItem[]>();
    for (const i of items) {
      const t = teamOf(i);
      by.set(t, [...(by.get(t) ?? []), i]);
    }
    return Object.keys(first?.byTeam ?? {}).sort((a, b) => (first!.byTeam[b].burning - first!.byTeam[a].burning) || (total(first!.byTeam[b]) - total(first!.byTeam[a])))
      .map((t) => ({ team: t, items: by.get(t) ?? [], counts: first!.byTeam[t] }));
  }, [items, first]);

  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading the board…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the board.')}</p>;
  const board = first!;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {HEATS.map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={heat === h}
            onClick={() => setHeat(heat === h ? '' : h)}
            className={`rounded-xl border p-3 text-left ${HEAT_STYLE[h].card} ${heat === h ? 'ring-2 ring-gray-900' : ''}`}
          >
            <p className="text-2xl font-bold text-gray-900">{board.totals[h]}</p>
            <p className="text-sm font-medium text-gray-700">{HEAT_STYLE[h].label}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {admin && (
          <select aria-label="Team" className={select} value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {Object.entries(TEAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        )}
        <select aria-label="Source" className={select} value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">Everything</option>
          {Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}{board.bySource[k] ? ` (${total(board.bySource[k])})` : ''}</option>)}
        </select>
        {person && (
          <button type="button" onClick={() => setPerson(null)} className="inline-flex items-center gap-1 rounded-full bg-gray-900 px-3 py-1 text-sm font-semibold text-white">
            {person.name} <X aria-label="Clear person" className="h-3.5 w-3.5" />
          </button>
        )}
        {!admin && <span className="text-sm text-gray-500">Your team: {TEAMS[board.scope.team || ''] || board.scope.team}</span>}
      </div>
      {(board.truncated.length > 0 || board.failed.length > 0) && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          Partial view: {[...board.truncated.map((s) => `${SOURCES[s] || s} (too many to read at once)`), ...board.failed.map((s) => `${SOURCES[s] || s} (could not load)`)].join(', ')}.
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <section aria-label="By team" className="flex gap-3 overflow-x-auto pb-2">
          {columns.length === 0 && <p className="text-sm text-gray-500">Nothing waiting. Every pot is cool.</p>}
          {columns.map((c) => (
            <div key={c.team} className="w-72 shrink-0 space-y-2">
              <div className="rounded-lg bg-gray-100 p-2">
                <p className="text-sm font-bold text-gray-900">{TEAMS[c.team] || c.team} <span className="font-normal text-gray-500">· {total(c.counts)}</span></p>
                <HeatBar counts={c.counts} />
              </div>
              {c.items.map((i) => <SoupCard key={i.key} item={i} admin={admin} showOwner />)}
            </div>
          ))}
        </section>

        <aside className="space-y-5">
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="text-sm font-bold text-gray-900">Hottest holders</h2>
            <ol className="mt-2 divide-y divide-gray-100">
              {board.hottestHolders.map((h) => (
                <li key={h.id}>
                  <button type="button" onClick={() => setPerson({ id: h.id, name: h.name })} className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-gray-50">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-gray-900">{h.name}</span>
                      <span className="block text-xs text-gray-500">{TEAMS[h.team] || h.team || 'Unassigned'} · longest {heldFor(h.longestMin)}</span>
                    </span>
                    <span className="flex shrink-0 gap-1 text-xs font-bold">
                      {h.counts.burning > 0 && <span className={`rounded-full px-2 py-0.5 ${HEAT_STYLE.burning.chip}`}>{h.counts.burning}</span>}
                      {h.counts.hot > 0 && <span className={`rounded-full px-2 py-0.5 ${HEAT_STYLE.hot.chip}`}>{h.counts.hot}</span>}
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">{h.total}</span>
                    </span>
                  </button>
                </li>
              ))}
              {board.hottestHolders.length === 0 && <li className="py-2 text-sm text-gray-500">Nobody is holding anything.</li>}
            </ol>
          </section>
          <TrendChart team={admin ? team || undefined : undefined} />
        </aside>
      </div>

      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more cards'}
        </button>
      )}
    </div>
  );
}
