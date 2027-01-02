'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, Loader2 } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { readablePhone } from '@/components/installerRequests/api';
import { lifeCycleApi, type CallRow } from './api';
import LifeCycleCard from './LifeCycleCard';

function Row({ row }: { row: CallRow }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-xl border border-gray-200 bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 p-4 text-left">
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block text-sm font-semibold text-gray-900">{row.customer.name || 'Customer'} <span className="font-normal text-gray-500">· {row.orderNumber}</span></span>
          {row.city && <span className="block text-sm text-gray-800">{row.city}</span>}
          <span className="block break-words text-xs text-gray-600">{row.items.join(', ')}</span>
          <span className="block text-xs text-gray-500">Sold by {row.soldBy} · {formatDateTimeIST(row.createdAt)}</span>
        </span>
        <ChevronDown aria-hidden className={`mt-1 h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-gray-100 p-4 text-sm">
          {row.customer.phone
            ? <a href={`tel:${row.customer.phone}`} className="inline-block font-medium text-blue-700 hover:underline">Call customer: {readablePhone(row.customer.phone)}</a>
            : <p className="text-gray-700">There is no phone number on this order.</p>}
          <LifeCycleCard orderId={row.id} />
        </div>
      )}
    </li>
  );
}

const EMPTY = { calls: 'Every customer has been called.', feedback: 'Nobody is waiting to be asked.' };

/**
 * Customers GTM still has to call: about a new order, or to ask how it went after the
 * handover. Everyone in GTM sees all of them, to cover for each other.
 */
export default function CustomerCallsList({ which = 'calls' }: { which?: 'calls' | 'feedback' }) {
  const list = useInfiniteQuery({
    queryKey: [...staffKeys.customerCalls(), which],
    queryFn: ({ pageParam }) => lifeCycleApi.list(which, pageParam),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: 60_000,
  });
  const rows = list.data?.pages.flatMap((p) => p.calls) ?? [];
  if (list.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>;
  return (
    <div className="space-y-3">
      {list.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(list.error, 'Could not load the list.')}</p>}
      {list.isSuccess && rows.length === 0 && !list.hasNextPage && (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">{EMPTY[which]}</p>
      )}
      {rows.length > 0 && <ul className="space-y-3">{rows.map((r) => <Row key={r.id} row={r} />)}</ul>}
      {list.hasNextPage && (
        <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}
          className="w-full rounded-lg border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
