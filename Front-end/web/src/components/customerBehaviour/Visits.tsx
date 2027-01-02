'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { Sure } from './Leaving';
import { Card } from './parts';
import type { Visit } from './types';
import { AREAS, DEVICES, howLong, REASONS, SOURCES, stepName, TYPES } from './words';

const HOUR = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', hour12: true, timeZone: 'Asia/Kolkata' });
const quiet = new Set(['page', 'gap']);

/** Single visits, step by step, without saying whose. Only the admin and the marketing head get an answer from the API. */
export default function Visits({ query }: { query: string }) {
  const { data, error, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['journey-visits', query],
    queryFn: ({ pageParam }) => apiClient
      .get<{ data: { visits: Visit[]; next: string | null } }>(`/journey/visits?${query}${pageParam ? `&after=${pageParam}` : ''}`).then((r) => r.data),
    initialPageParam: '',
    getNextPageParam: (last) => last.next ?? undefined,
    staleTime: 60_000,
    retry: 1,
  });
  const visits = data?.pages.flatMap((p) => p.visits) ?? [];
  return (
    <Card title="Visits, step by step" hint="Newest first, for the dates and filters above. We do not show who it was, and the time is only to the hour.">
      {isLoading && <p role="status" className="text-sm text-gray-500">Loading…</p>}
      {error && <p role="alert" className="text-sm text-red-700">Could not load the visits.</p>}
      {data && !visits.length && <p className="py-4 text-sm text-gray-500">No visits match. Steps are kept for visits from 2 January 2027 onwards.</p>}
      <ul className="divide-y divide-gray-200">
        {visits.map((v) => (
          <li key={v.id} className="py-3.5 first:pt-0" data-testid="visit">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <strong className="font-semibold text-gray-900">{v.reason ? `Left at: ${AREAS[v.exitArea]}` : TYPES[v.type].name}</strong>
              {v.reason && <><span className="text-gray-800">{REASONS[v.reason].name === 'Not known' ? 'Reason not known' : REASONS[v.reason].name}</span>{v.reason !== 'unknown' && <Sure reason={v.reason} />}</>}
            </p>
            <p className="mt-0.5 text-[13px] text-gray-600">
              {HOUR.format(new Date(v.hour))} · {howLong(v.seconds)} · {DEVICES[v.device] ?? v.device} · {SOURCES[v.source] ?? v.source}
            </p>
            <ol className="mt-2 flex flex-wrap gap-1.5">
              {v.steps.map((s, i) => (
                <li key={i} className={`max-w-full rounded border px-2 py-1 text-[13px] [overflow-wrap:anywhere] ${quiet.has(s.k) ? 'border-gray-200 bg-white text-gray-800' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
                  {stepName(s)}{s.sec ? <span className="text-gray-500"> {howLong(s.sec)}</span> : null}
                </li>
              ))}
              <li className="rounded border border-gray-900 bg-gray-900 px-2 py-1 text-[13px] text-white">{v.reason ? 'Left' : 'Bought'}</li>
            </ol>
          </li>
        ))}
      </ul>
      {hasNextPage && (
        <button type="button" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}
          className="mt-3 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </Card>
  );
}
