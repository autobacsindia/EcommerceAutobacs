'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import { chatErrorText } from './chatErrors';

type Page = { entries: Array<{ id: string; at: string; by: string; text: string }>; nextBefore: string | null };

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Who changed this group's people and settings. Read only when opened. */
export default function GroupHistory({ channelId }: { channelId: string }) {
  const [open, setOpen] = useState(false);
  const q = useInfiniteQuery({
    queryKey: [...chatKeys.members(channelId), 'history'],
    queryFn: ({ pageParam }) => apiClient.get<Page>(`/chat/channels/${channelId}/history${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: open,
  });
  const entries = q.data?.pages.flatMap((p) => p.entries) ?? [];
  const link = 'text-sm font-semibold text-blue-700 hover:underline disabled:opacity-50';
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Change history</h3>
      <button type="button" className={link} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show who changed what'}</button>
      {open && q.isPending && <p className="mt-2 flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {open && q.isError && <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{chatErrorText(q.error, 'Could not load the history.')}</p>}
      {open && q.isSuccess && !entries.length && <p className="mt-2 text-sm text-gray-500">No changes recorded yet.</p>}
      {open && entries.length > 0 && (
        <ul className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-200">
          {entries.map((e) => (
            <li key={e.id} className="px-3 py-2 text-sm text-gray-800">
              <span className="font-medium text-gray-900">{e.by}</span> {e.text}
              <span className="block text-xs text-gray-500">{when(e.at)}</span>
            </li>
          ))}
        </ul>
      )}
      {open && q.hasNextPage && <button type="button" className={`${link} mt-2`} disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Show older changes</button>}
    </section>
  );
}
