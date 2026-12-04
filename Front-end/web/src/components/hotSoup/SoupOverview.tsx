'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Flame, Loader2, UserPlus, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { soupKeys } from './keys';
import {
  HEATS, HEAT_STYLE, TEAMS, heldFor, holderLabel,
  type Board, type Heat, type HeatCounts, type Holder, type Reason, type SoupItem, type StaffOption,
} from './types';

/*
  Admin oversight of hot soup (owner rule 2026-12-03: admin is supreme and never
  a holder). Admin only WATCHES: who holds what, how hot, how late, and why.

    Unassigned   items nobody can hold (no named person, head or team member
                 left) — first, each with "Assign to…" (audited server-side)
    Who holds    every holder grouped by team; click one to filter
    Items        one row per item: holder, what, heat, how late, the reason
                 they gave (or "No reason yet"), and a link to the record

  Every list is a server keyset page (≤ 60 rows, "Show more"); counts come from
  the server. There is no "mine" view: an admin holds nothing.
*/

const select = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm';
const PAGE = '60';
const total = (c: HeatCounts) => c.cool + c.warm + c.hot + c.burning;

/** "3h late" / "2 days late" / "due 4 Dec, 2:00 pm". */
function lateness(i: SoupItem): string {
  if (!i.late) return `due ${formatDateTimeIST(i.dueAt)}`;
  return i.lateMin ? `${heldFor(i.lateMin)} late` : 'just late';
}

function HeatChip({ heat }: { heat: Heat }) {
  const s = HEAT_STYLE[heat];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${s.chip}`}>
      {heat === 'burning' || heat === 'hot' ? <Flame aria-hidden className="h-3 w-3" /> : null}{s.label}
    </span>
  );
}

function ReasonText({ item, reasons }: { item: SoupItem; reasons: Reason[] }) {
  const r = item.lastReason;
  if (!r) return <span className={item.late ? 'font-medium text-red-700' : 'text-gray-400'}>{item.late ? 'No reason yet' : '—'}</span>;
  const label = reasons.find((x) => x.code === r.code)?.label || r.code;
  return (
    <span className="text-gray-700">
      {label}{r.note ? ` — ${r.note}` : ''}
      {r.nextAt ? <span className="text-gray-500"> · next {formatDateTimeIST(r.nextAt)}</span> : null}
      {r.by ? <span className="text-gray-500"> · {r.by}</span> : null}
    </span>
  );
}

/** "Assign to…": an active staff member (the server refuses admins and anyone inactive). */
export function AssignControl({ item, staff }: { item: SoupItem; staff: StaffOption[] }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState('');
  const byTeam = useMemo(() => {
    const m = new Map<string, StaffOption[]>();
    for (const s of staff) m.set(s.team, [...(m.get(s.team) ?? []), s]);
    return [...m.entries()].sort(([a], [b]) => (TEAMS[a] || a).localeCompare(TEAMS[b] || b));
  }, [staff]);
  const assign = useMutation({
    mutationFn: () => apiClient.post('/staff/hot-soup/assign', { key: item.key, user }),
    onSuccess: () => { setUser(''); queryClient.invalidateQueries({ queryKey: soupKeys.all }); },
  });
  const name = item.ref || item.stageLabel;
  return (
    <form
      aria-label={`Assign ${name}`}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => { e.preventDefault(); if (user) assign.mutate(); }}
    >
      <select aria-label={`Assign ${name} to`} className={select} value={user} onChange={(e) => setUser(e.target.value)}>
        <option value="">Assign to…</option>
        {byTeam.map(([team, people]) => (
          <optgroup key={team} label={TEAMS[team] || team}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </optgroup>
        ))}
      </select>
      <button type="submit" disabled={!user || assign.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-800 disabled:opacity-50">
        {assign.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus aria-hidden className="h-3.5 w-3.5" />} Assign
      </button>
      {assign.isError && <p role="alert" className="text-xs text-red-700">{errorMessage(assign.error, 'Could not assign it.')}</p>}
    </form>
  );
}

function ItemRow({ item, reasons, staff }: { item: SoupItem; reasons: Reason[]; staff?: StaffOption[] }) {
  return (
    <li className="grid gap-2 py-3 sm:grid-cols-[10rem_1fr_7rem_8rem] sm:items-start">
      <div className="min-w-0 text-sm">
        <p className="truncate font-semibold text-gray-900">{holderLabel(item.owner)}</p>
        <p className="truncate text-xs text-gray-500">{TEAMS[item.owner.team || item.team] || item.owner.team || item.team}</p>
      </div>
      <div className="min-w-0 text-sm">
        <p className="truncate font-medium text-gray-900">{item.ref ? `${item.ref} · ` : ''}{item.stageLabel}</p>
        {item.title && <p className="truncate text-gray-700">{item.title}</p>}
        <p className="mt-0.5 text-xs"><span className="text-gray-500">{item.sourceLabel} · Why: </span><ReasonText item={item} reasons={reasons} /></p>
        {staff && <div className="mt-2"><AssignControl item={item} staff={staff} /></div>}
      </div>
      <div className="flex flex-col items-start gap-1 text-xs text-gray-600">
        <HeatChip heat={item.heat} />
        <span>{lateness(item)}</span>
        <span>held {heldFor(item.heldMin)}</span>
      </div>
      <div className="sm:text-right">
        {item.hrefAdmin && (
          <Link href={item.hrefAdmin} aria-label={`Open ${item.ref || item.stageLabel}`} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-800 hover:bg-gray-50">
            Open <ExternalLink aria-hidden className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </li>
  );
}

function usePages(params: Record<string, string>) {
  return useInfiniteQuery({
    queryKey: soupKeys.board(params),
    queryFn: ({ pageParam }) => apiClient.get<Board>(`/staff/hot-soup/board?${new URLSearchParams({ ...params, limit: PAGE, ...(pageParam ? { cursor: pageParam } : {}) })}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });
}

function MoreButton({ q, label }: { q: ReturnType<typeof usePages>; label: string }) {
  if (!q.hasNextPage) return null;
  return (
    <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="mt-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
      {q.isFetchingNextPage ? 'Loading…' : label}
    </button>
  );
}

function HolderGroups({ holders, onPick }: { holders: Holder[]; onPick: (h: Holder) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, Holder[]>();
    for (const h of holders) {
      if (h.id === 'unassigned') continue; // shown on its own, first
      const t = h.team || 'unassigned';
      m.set(t, [...(m.get(t) ?? []), h]);
    }
    return [...m.entries()].sort(([, a], [, b]) => b.reduce((s, h) => s + h.counts.burning, 0) - a.reduce((s, h) => s + h.counts.burning, 0));
  }, [holders]);
  if (!groups.length) return <p className="text-sm text-gray-500">Nobody is holding anything.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {groups.map(([team, people]) => (
        <section key={team} aria-label={`${TEAMS[team] || team} holders`} className="rounded-xl border border-gray-200 bg-white p-3">
          <h3 className="text-sm font-bold text-gray-900">{TEAMS[team] || team}</h3>
          <ol className="mt-1 divide-y divide-gray-100">
            {people.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => onPick(h)} className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-gray-50">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-gray-900">{h.name}</span>
                    <span className="block text-xs text-gray-500">{h.longestLateMin ? `${heldFor(h.longestLateMin)} late at worst` : `longest held ${heldFor(h.longestMin)}`}</span>
                  </span>
                  <span className="flex shrink-0 gap-1 text-xs font-bold">
                    {HEATS.filter((x) => h.counts[x] > 0 && x !== 'cool').map((x) => <span key={x} className={`rounded-full px-2 py-0.5 ${HEAT_STYLE[x].chip}`} title={HEAT_STYLE[x].label}>{h.counts[x]}</span>)}
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">{h.total}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

export default function SoupOverview() {
  const [team, setTeam] = useState('');
  const [heat, setHeat] = useState<'' | Heat>('');
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const filters: Record<string, string> = { ...(team ? { team } : {}), ...(heat ? { heat } : {}) };
  // A team-held group ("team:sales") filters by team; a person by their id.
  const personParam: Record<string, string> = person && /^[a-f0-9]{24}$/.test(person.id) ? { person: person.id } : {};
  const main = usePages({ ...filters, ...personParam });
  const unassigned = usePages({ ...filters, holder: 'unassigned' });

  const first = main.data?.pages[0];
  const items = useMemo(() => (main.data?.pages ?? []).flatMap((p) => p.items), [main.data]);
  const loose = useMemo(() => (unassigned.data?.pages ?? []).flatMap((p) => p.items), [unassigned.data]);

  if (main.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading the hot soup…</p>;
  if (main.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(main.error, 'Could not load the hot soup.')}</p>;
  const board = first!;
  const reasons = board.reasons ?? [];
  const staff = board.assignable ?? [];
  const pickHolder = (h: Holder) => {
    if (h.id.startsWith('team:')) { setTeam(h.team); setPerson(null); return; }
    setPerson({ id: h.id, name: h.name });
  };
  const showUnassigned = !person && (unassigned.data?.pages[0]?.items.length ?? 0) > 0;

  return (
    <div className="space-y-6">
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
        <select aria-label="Team" className={select} value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">All teams</option>
          {Object.entries(TEAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select
          aria-label="Person"
          className={select}
          value={person?.id ?? ''}
          onChange={(e) => {
            const h = board.hottestHolders.find((x) => x.id === e.target.value);
            if (!h) setPerson(null); else pickHolder(h);
          }}
        >
          <option value="">Everyone</option>
          {board.hottestHolders.filter((h) => /^[a-f0-9]{24}$/.test(h.id)).map((h) => <option key={h.id} value={h.id}>{h.name} ({h.total})</option>)}
        </select>
        <select aria-label="Heat" className={select} value={heat} onChange={(e) => setHeat(e.target.value as '' | Heat)}>
          <option value="">Any heat</option>
          {HEATS.map((h) => <option key={h} value={h}>{HEAT_STYLE[h].label}</option>)}
        </select>
        {person && (
          <button type="button" onClick={() => setPerson(null)} className="inline-flex items-center gap-1 rounded-full bg-gray-900 px-3 py-1 text-sm font-semibold text-white">
            {person.name} <X aria-label="Clear person" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {(board.truncated.length > 0 || board.failed.length > 0) && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          Partial view: some sources were too big to read at once or could not load ({[...board.truncated, ...board.failed].join(', ')}).
        </p>
      )}

      {showUnassigned && (
        <section aria-label="Unassigned" className="rounded-xl border-2 border-red-200 bg-red-50/40 p-4">
          <h2 className="text-sm font-bold text-gray-900">Unassigned · {board.unassigned ?? loose.length}</h2>
          <p className="text-xs text-gray-600">Nobody can hold these: no named person, team head or team member is left. Give each one to someone.</p>
          <ul className="mt-2 divide-y divide-red-100">
            {loose.map((i) => <ItemRow key={i.key} item={i} reasons={reasons} staff={staff} />)}
          </ul>
          <MoreButton q={unassigned} label="Show more unassigned" />
        </section>
      )}

      <section aria-label="Who holds what" className="space-y-2">
        <h2 className="text-sm font-bold text-gray-900">Who holds what</h2>
        <HolderGroups holders={board.hottestHolders} onPick={pickHolder} />
      </section>

      <section aria-label="Every item" className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-bold text-gray-900">{person ? `${person.name}'s soup` : 'Every item'}, hottest first</h2>
        {items.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">Nothing waiting. Every pot is cool.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {items.map((i) => <ItemRow key={i.key} item={i} reasons={reasons} />)}
          </ul>
        )}
        <MoreButton q={main} label="Show more" />
      </section>
    </div>
  );
}
