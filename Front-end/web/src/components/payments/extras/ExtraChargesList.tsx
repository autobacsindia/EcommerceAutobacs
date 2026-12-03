'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { extraKeys, type ExtraCharge } from './api';
import ExtraChargeCard from './ExtraChargeCard';
import { cleanFocusId, useScrollToFocus } from '@/lib/useFocusTarget';

const TABS = [
  { value: 'awaiting_accounts', label: 'Waiting for Accounts' },
  { value: 'approved', label: 'Waiting for customer' },
  { value: 'paid', label: 'Paid' },
  { value: 'refund_due', label: 'Refund due' },
  { value: 'closed', label: 'Rejected or cancelled' },
];
type Page = { extras: ExtraCharge[]; nextCursor?: string | null };

const isTab = (t: string | null | undefined): t is string => TABS.some((x) => x.value === t);

/**
 * Every extra charge this person may see, one tab at a time. Keyset-paged by the server.
 * `initialTab` / `focus` come from the address (a link on an order page): the list opens
 * on that tab and rings that charge. When it is not on the loaded pages, a note says so
 * rather than loading the whole list.
 */
export default function ExtraChargesList({ fixedTab, initialTab, focus }: { fixedTab?: string; initialTab?: string | null; focus?: string | null }) {
  const [chosen, setTab] = useState(isTab(initialTab) ? initialTab : 'awaiting_accounts');
  const focusId = cleanFocusId(focus);
  const tab = fixedTab ?? chosen;
  const list = useInfiniteQuery({
    queryKey: extraKeys.list(tab),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => (await apiClient.get(`/staff/extra-charges?tab=${tab}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`)) as unknown as Page,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const extras = list.data?.pages.flatMap((p) => p.extras) ?? [];
  const focusShown = !!focusId && extras.some((e) => e.id === focusId);
  useScrollToFocus(focusId, focusShown);
  return (
    <div className="space-y-4">
      {!fixedTab && <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={t.value === tab} onClick={() => setTab(t.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${t.value === tab ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}>{t.label}</button>
        ))}
      </div>}
      {list.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {list.isError && <p role="alert" className="text-sm text-red-700">Could not load the extra charges.</p>}
      {!list.isLoading && !extras.length && !list.isError && <p className="text-sm text-gray-500">Nothing here.</p>}
      {focusId && !focusShown && list.isSuccess && (
        <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-600">
          {list.hasNextPage ? 'The extra charge you opened is further down this list — use “Load more”.' : 'The extra charge you opened is not on this tab any more — try the other tabs.'}
        </p>
      )}
      <ul className="space-y-2">{extras.map((e) => <ExtraChargeCard key={e.id} extra={e} showOrder focused={e.id === focusId} />)}</ul>
      {list.hasNextPage && <button type="button" onClick={() => list.fetchNextPage()} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold">Load more</button>}
    </div>
  );
}
