'use client';

/**
 * "Who is calling": a card on every sales panel page while a customer's call rings. The
 * server pings (`work` with what: 'call') and the card reads the details, so nothing
 * about the customer travels on the live stream. It asks again every 10 s only while a
 * call is showing. No answer button: whoever picks up their phone has the call.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PhoneIncoming, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { useChatStream } from '@/hooks/useChatStream';
import type { LiveCall } from './availability';

const RECHECK_MS = 10_000;

export default function IncomingCallCard() {
  const qc = useQueryClient();
  const [rang, setRang] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  useChatStream({
    enabled: true,
    onMessage: (e) => {
      if (e.type !== 'work' || e.what !== 'call') return;
      setRang(true);
      void qc.invalidateQueries({ queryKey: staffKeys.liveCalls() });
    },
  });
  const live = useQuery({
    queryKey: staffKeys.liveCalls(),
    queryFn: () => apiClient.get<{ calls: LiveCall[] }>('/staff/calls/live'),
    enabled: rang,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.calls.length ? RECHECK_MS : false),
  });
  const calls = (live.data?.calls ?? []).filter((c) => !closed.includes(c.id));
  if (!calls.length) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] space-y-2">
      {calls.map((c) => (
        <div key={c.id} className="rounded-lg border border-emerald-600 bg-white p-3 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
              <PhoneIncoming className="h-4 w-4 text-emerald-700" aria-hidden /> {c.customerName || 'New customer'} is calling
            </p>
            <button type="button" aria-label="Close" onClick={() => setClosed((x) => [...x.slice(-20), c.id])} className="text-gray-500 hover:text-gray-900"><X className="h-4 w-4" /></button>
          </div>
          <p className="text-sm text-gray-700">{c.phone || 'Number hidden'}</p>
          {c.with && <p className="text-xs text-gray-600">Usually with {c.with}</p>}
          {c.orders.length > 0 && <p className="text-xs text-gray-600">Orders: {c.orders.map((o) => `${o.ref} (${o.status})`).join(', ')}</p>}
          {c.leadId && <Link href={`/team/leads?${new URLSearchParams({ q: c.phone.replace(/^\+91/, ''), status: 'all' })}`} className="text-xs font-medium text-emerald-700 underline">Open lead</Link>}
        </div>
      ))}
    </div>
  );
}
