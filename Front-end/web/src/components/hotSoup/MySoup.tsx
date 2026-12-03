'use client';

import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { errorMessage } from '@/components/staff/sales/types';
import SoupCard from './SoupCard';
import { soupKeys } from './keys';
import { HEATS, HEAT_STYLE, clockLabel, type MySoup as MySoupData } from './types';

/**
 * What I hold right now, hottest first — the page the 5:30 pm summary opens.
 * Each late item takes a reason and the next step straight from here.
 */
export default function MySoup({ admin }: { admin: boolean }) {
  const q = useQuery({
    queryKey: soupKeys.mine(),
    queryFn: () => apiClient.get<MySoupData>('/staff/hot-soup/me'),
    refetchInterval: 60_000,
  });
  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load your hot soup.')}</p>;
  const { items, counts, reasons, summaryAt } = q.data;
  const late = counts.hot + counts.burning;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" aria-label="How hot">
        {HEATS.map((h) => (
          <span key={h} className={`rounded-full px-3 py-1 text-sm font-semibold ${HEAT_STYLE[h].chip}`}>{counts[h]} {HEAT_STYLE[h].label.toLowerCase()}</span>
        ))}
      </div>
      {late > 0 && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {late} late item{late === 1 ? '' : 's'}: say why and what happens next, before you leave. You get this summary at {clockLabel(summaryAt)} every office day.
        </p>
      )}
      {items.length === 0 ? (
        <p className="rounded-lg border border-gray-200 bg-white p-6 text-center text-sm text-gray-600">Nothing on your plate. Nice and cool.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {items.map((i) => <SoupCard key={i.key} item={i} admin={admin} reasons={reasons} />)}
        </div>
      )}
    </div>
  );
}
