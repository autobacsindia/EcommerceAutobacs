'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Phone, PhoneMissed, Play } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { noteCallTap } from '@/components/staff/salesActivity/salesActivity';
import AvailabilityPanel from './AvailabilityPanel';
import {
  STATUS_TEXT, STATUS_TONE, callbackDoneLine, recordingHref, talkTime, urgencyLine, whoLine,
  type CallPage, type CallRow, type CallSummary,
} from './callTypes';

const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium ${on ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`;
const REFRESH_MS = 60_000;

type View = 'callback' | 'calls';
type StatusFilter = '' | 'answered' | 'missed';

/** Plays a recording from our server (which fetches it from Exotel with the API key). */
function Recording({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  if (broken) return <p className="text-xs text-gray-600">The recording could not be loaded. Try again later.</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50">
        <Play className="h-3.5 w-3.5" /> Play recording
      </button>
    );
  }
  return <audio controls autoPlay preload="none" src={recordingHref(id)} onError={() => setBroken(true)} className="h-9 w-72 max-w-full" />;
}

/** One call: who, when, how it went, and what to do next. */
export function CallItem({ c, inAdmin, showUsual }: { c: CallRow; inAdmin: boolean; showUsual: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const done = useMutation({
    mutationFn: (result: 'answered' | 'no_answer') => apiClient.post<{ call: CallRow }>(`/staff/calls/${encodeURIComponent(c.id)}/called-back`, { result }),
    onSuccess: () => {
      setError('');
      queryClient.invalidateQueries({ queryKey: staffKeys.calls() });
      queryClient.invalidateQueries({ queryKey: staffKeys.leads() });
    },
    onError: (e: unknown) => setError(errorMessage(e, 'Could not mark this call.')),
  });
  const leadLink = c.leadId
    ? (inAdmin ? `/admin/leads/${encodeURIComponent(c.leadId)}` : `/team/leads?${new URLSearchParams({ q: c.phone.replace(/^\+91/, ''), status: 'all' })}`)
    : null;
  const who = whoLine(c);
  const closed = callbackDoneLine(c);
  return (
    <li className="rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">
            {c.customerName || 'Unknown caller'}
            <span className="ml-2 text-sm font-normal text-gray-600">{c.phone}</span>
          </p>
          <p className="text-xs text-gray-500">
            {formatDateTimeIST(c.startedAt)}
            {talkTime(c.durationSec) && ` · talked ${talkTime(c.durationSec)}`}
          </p>
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[c.status]}`}>{STATUS_TEXT[c.status]}</span>
      </div>
      <div className="mt-1 space-y-0.5 text-sm text-gray-700">
        {who && <p>{who}</p>}
        {showUsual && c.usualAgent && <p className="text-xs text-gray-500">Usual salesperson: {c.usualAgent.name}</p>}
        {c.callback.needed && (
          <p className="text-xs font-medium text-red-700">
            To call back{c.callback.owner ? ` — ${c.callback.owner.name}` : ' — anyone in sales'}
          </p>
        )}
        {urgencyLine(c) && <p className="text-xs font-semibold text-red-800">{urgencyLine(c)}</p>}
        {c.customerOwner && <p className="text-xs text-gray-600">Followed up by {c.customerOwner.name}</p>}
        {closed && <p className="text-xs text-gray-500">{closed}</p>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {c.phone && (
          <a
            href={`tel:${c.phone}`}
            onClick={() => { if (c.leadId) noteCallTap('lead', c.leadId, () => queryClient.invalidateQueries({ queryKey: staffKeys.salesActivity() })); }}
            className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50"
          >
            <Phone className="h-3.5 w-3.5 text-emerald-700" /> Call {c.phone}
          </a>
        )}
        {c.canMarkCalledBack && (
          <button
            type="button"
            disabled={done.isPending}
            onClick={() => done.mutate('answered')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {done.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Called back, we spoke
          </button>
        )}
        {c.canMarkCalledBack && (
          <button type="button" disabled={done.isPending} onClick={() => done.mutate('no_answer')} className="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60">
            Called, no answer
          </button>
        )}
        {c.canPlay && <Recording id={c.id} />}
        {leadLink && <Link href={leadLink} className="text-xs font-medium text-emerald-700 underline">Open lead</Link>}
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </li>
  );
}

/**
 * The Calls page — the sales panel (/team/calls) and the admin panel (/admin/calls).
 * A salesperson sees their own calls and the missed calls waiting on them; the GTM
 * head and the admin see everyone's, with a salesperson filter.
 */
export default function CallsPage() {
  const inAdmin = usePathname()?.startsWith('/admin') ?? false;
  const [view, setView] = useState<View>('callback');
  const [status, setStatus] = useState<StatusFilter>('');
  const [agent, setAgent] = useState('');

  const summary = useQuery({
    queryKey: staffKeys.callSummary(),
    queryFn: () => apiClient.get<CallSummary>('/staff/calls/summary'),
    refetchInterval: REFRESH_MS,
  });
  const seesAll = !!summary.data?.seesAll;
  const people = useQuery({
    queryKey: staffKeys.callPeople(),
    queryFn: () => apiClient.get<{ people: { userId: string; name: string; head: boolean }[] }>('/staff/calls/people'),
    enabled: seesAll,
    staleTime: 5 * 60_000,
  });

  const params: Record<string, string> = {
    view, ...(view === 'calls' && status ? { status } : {}), ...(seesAll && agent ? { agent } : {}),
  };
  const list = useInfiniteQuery({
    queryKey: staffKeys.callList(params),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ ...params, ...(pageParam ? { cursor: pageParam } : {}) });
      return apiClient.get<CallPage>(`/staff/calls?${qs}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
  });
  const rows = list.data?.pages.flatMap((p) => p.calls) ?? [];
  const s = summary.data;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Calls</h1>
        <p className="text-sm text-gray-600">
          Customers&apos; calls to the business number, from Exotel. {seesAll ? 'You see everyone’s calls.' : 'You see your own calls and missed calls waiting on you.'}
        </p>
      </div>

      <AvailabilityPanel />

      {s && (
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="text-2xl font-bold text-red-800">{s.toCallBack}</p>
            <p className="text-xs text-red-800">To call back</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-white p-3">
            <p className="text-2xl font-bold text-gray-900">{s.missedToday}</p>
            <p className="text-xs text-gray-600">Missed today</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-white p-3">
            <p className="text-2xl font-bold text-gray-900">{s.answeredToday}</p>
            <p className="text-xs text-gray-600">Answered today</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={pill(view === 'callback')} onClick={() => setView('callback')}>
          <PhoneMissed className="mr-1 inline h-4 w-4" />To call back
        </button>
        <button type="button" className={pill(view === 'calls')} onClick={() => setView('calls')}>All calls</button>
        {view === 'calls' && (
          <>
            <label htmlFor="calls-status" className="sr-only">Answered or missed</label>
            <select id="calls-status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
              <option value="">Answered and missed</option>
              <option value="answered">Answered only</option>
              <option value="missed">Missed only</option>
            </select>
          </>
        )}
        {seesAll && !!people.data?.people.length && (
          <>
            <label htmlFor="calls-agent" className="sr-only">Salesperson</label>
            <select id="calls-agent" value={agent} onChange={(e) => setAgent(e.target.value)} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
              <option value="">Everyone</option>
              {people.data.people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          </>
        )}
      </div>

      {list.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(list.error, 'Could not load calls.')}</p>}
      {list.isPending && <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading calls…</p>}
      {!list.isPending && !list.isError && rows.length === 0 && (
        <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-600">
          {view === 'callback' ? 'Nobody is waiting for a call back.' : 'No calls yet.'}
        </p>
      )}
      <ul className="space-y-2">
        {rows.map((c) => <CallItem key={c.id} c={c} inAdmin={inAdmin} showUsual={seesAll} />)}
      </ul>
      {list.hasNextPage && (
        <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} className="w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60">
          {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
