'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { useFeature } from '@/lib/features/useFeature';
import { errorMessage } from '@/components/staff/sales/types';
import EntityLink from '@/components/ui/EntityLink';
import { orderInstallerApi, readablePhone, type InstallerRequestRow, type InstallerStatus } from './api';
import InstallerMark from './InstallerMark';
import OrderInstallerCard from './OrderInstallerCard';
import { teamName } from './messages';
import { input } from './styles';

type Tab = InstallerStatus | 'all' | 'mine' | 'open' | 'finished';
/** With the installer journey on: three teams work from this page, each on its own steps. */
const JOURNEY_TABS: { value: Tab; label: string; empty: string }[] = [
  { value: 'mine', label: 'Waiting for my team', empty: 'Nothing is waiting for your team.' },
  { value: 'open', label: 'All in progress', empty: 'No order is being fitted right now.' },
  { value: 'finished', label: 'Finished', empty: 'No vehicle has gone back to its customer yet.' },
];
const DOT = { done: 'bg-green-600', now: 'bg-yellow-500', problem: 'bg-red-600', later: 'bg-gray-300' };
const TABS: { value: Tab; label: string; empty: string }[] = [
  { value: 'needed', label: 'To find', empty: 'No order is waiting for an installer.' },
  { value: 'found', label: 'Found', empty: 'No fitting is waiting to be done.' },
  { value: 'done', label: 'Done', empty: 'No fitting has been marked done yet.' },
  { value: 'all', label: 'All', empty: 'Nobody has marked an order yet.' },
];

function Row({ row }: { row: InstallerRequestRow }) {
  const [open, setOpen] = useState(false);
  const r = row.request;
  return (
    <li className="rounded-xl border border-gray-200 bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 p-4 text-left">
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-gray-900">{row.customer.name || 'Customer'} <span className="font-normal text-gray-500">· {row.orderNumber}</span></span>
            <InstallerMark status={r.status} />
          </span>
          {row.city && <span className="block text-sm text-gray-800">{row.city}</span>}
          <span className="block break-words text-xs text-gray-600">{row.items.join(', ')}</span>
          {r.installer
            ? <span className="block break-words text-xs text-gray-800">{[r.installer.name, r.installer.phone && readablePhone(r.installer.phone), r.installer.date && formatDateIST(`${r.installer.date}T12:00:00+05:30`)].filter(Boolean).join(' · ')}</span>
            : r.note && <span className="block break-words text-xs text-gray-800">“{r.note}”</span>}
          {row.journey && (
            <span className="flex items-center gap-1.5 text-xs font-medium text-gray-900"><span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[row.journey.stage.state]}`} />{row.journey.stage.label}{row.journey.stage.state === 'problem' && ': problem'}</span>
          )}
          {row.journey?.waiting.map((w) => <span key={w.key} className="block text-xs text-gray-700">{teamName(w.team)}: {w.text}</span>)}
          <span className="block text-xs text-gray-500">Marked by {r.neededBy} · {formatDateTimeIST(r.neededAt)}</span>
        </span>
        <ChevronDown aria-hidden className={`mt-1 h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-gray-100 p-4 text-sm">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-gray-700">
            <span className="inline-flex items-center gap-1">Order <EntityLink type="order" id={row.id} value={row.orderNumber} label="Order number" linkClassName="font-mono font-medium" /></span>
            {row.customer.phone && <a href={`tel:${row.customer.phone}`} className="font-medium text-blue-700 hover:underline">Call customer: {readablePhone(row.customer.phone)}</a>}
            <span>Sold by {row.soldBy}</span>
          </p>
          <OrderInstallerCard orderId={row.id} />
        </div>
      )}
    </li>
  );
}

/** Every order somebody marked "customer needs an installer": Operations' list, and GTM's and Procurement's too once the journey is on. */
export default function InstallerRequestsList() {
  const journey = useFeature('team-panel', 'installer-journey', false);
  const tabs = journey ? JOURNEY_TABS : TABS;
  const [picked, setTab] = useState<Tab | null>(null);
  const tab = tabs.find((t) => t.value === picked)?.value ?? tabs[0].value;
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const params = { ...(journey ? { tab } : tab !== 'all' && { status: tab }), ...(q ? { q } : {}) };
  const list = useInfiniteQuery({
    queryKey: staffKeys.installerRequests(params),
    queryFn: ({ pageParam }) => orderInstallerApi.list({ ...params, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const rows = list.data?.pages.flatMap((p) => p.requests) ?? [];
  const now = tabs.find((t) => t.value === tab)!;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
        {tabs.map((t) => (
          <button key={t.value} type="button" aria-pressed={tab === t.value} onClick={() => setTab(t.value)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${tab === t.value ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>{t.label}</button>
        ))}
        <button type="button" onClick={() => list.refetch()} disabled={list.isFetching}
          className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${list.isFetching ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      </div>
      <input type="search" aria-label="Search" className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Order number, customer, city or installer" />

      {list.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {list.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(list.error, 'Could not load the list.')}</p>}
      {list.isSuccess && rows.length === 0 && !list.hasNextPage && (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">{q ? 'No order matches. Try fewer words.' : now.empty}</p>
      )}
      {rows.length > 0 && <ul className={`space-y-3 ${list.isPlaceholderData ? 'opacity-60' : ''}`}>{rows.map((r) => <Row key={r.id} row={r} />)}</ul>}
      {list.hasNextPage && (
        <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}
          className="w-full rounded-lg border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
