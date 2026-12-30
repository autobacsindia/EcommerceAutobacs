'use client';

import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { preOrderKeys, type OnOrderRequest } from './staffApi';

type Page = { bookings: OnOrderRequest[]; nextCursor: string | null };

/** On-order bookings waiting for the viewer's team: Procurement first, then Accounts. */
export default function OnOrderApprovals() {
  const list = useInfiniteQuery({
    queryKey: preOrderKeys.approvals,
    initialPageParam: '',
    queryFn: async ({ pageParam }) => (await apiClient.get(`/staff/pre-orders/approvals${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`)) as unknown as Page,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.bookings) ?? [];
  if (list.isLoading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (list.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(list.error, 'Could not load the list.')}</p>;
  return (
    <div className="space-y-3">
      {!rows.length && <p className="text-sm text-gray-500">Nothing is waiting for your approval.</p>}
      <ul className="space-y-3">{rows.map((b) => <Request key={`${b.id}-${b.version}-${b.onOrder.status}`} b={b} />)}</ul>
      {list.hasNextPage && <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold">Load more</button>}
    </div>
  );
}

function Request({ b }: { b: OnOrderRequest }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => apiClient.post(`/staff/pre-orders/approvals/${b.id}`, { decision, note: note.trim(), step: b.onOrder.status, version: b.version }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: preOrderKeys.approvals }),
  });
  const p = b.onOrder.procurement;
  return (
    <li className="rounded-lg bg-white p-4 text-sm shadow-sm">
      <p className="font-semibold text-gray-900">{b.item}{b.model && ` (${b.model})`}</p>
      <p className="text-xs text-gray-600">{b.number} · {b.customer} · sent by {b.onOrder.sentByName || b.seller} on {formatDateTimeIST(b.onOrder.sentAt)}{b.custom && ' · not in our catalogue'}</p>
      <p className="mt-2 text-gray-800">
        Price {rupees(b.price)}{b.listPrice && b.listPrice > b.price ? ` (website price ${rupees(b.listPrice)})` : ''} · 50% now {rupees(b.token)} · balance {rupees(b.balance)} plus freight before dispatch
      </p>
      <p className="text-gray-800">Expected by <strong>{formatDateIST(b.onOrder.expectedBy)}</strong></p>
      {b.onOrder.note && <p className="mt-1 text-gray-700">Note: {b.onOrder.note}</p>}
      {b.quoteNotes && <p className="mt-1 text-gray-700">On the quotation: {b.quoteNotes}</p>}
      {p && <p className="mt-1 text-gray-700">Procurement {p.decision} by {p.byName} on {formatDateTimeIST(p.at)}{p.note && ` (${p.note})`}</p>}
      {b.canDecide ? (
        <div className="mt-3 space-y-2">
          <label htmlFor={`note-${b.id}`} className="block text-xs font-medium text-gray-700">Note (needed to reject)</label>
          <input id={`note-${b.id}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          <div className="flex gap-2">
            <button type="button" disabled={decide.isPending} onClick={() => decide.mutate('approve')} className="rounded-lg bg-green-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Approve</button>
            <button type="button" disabled={decide.isPending || !note.trim()} onClick={() => decide.mutate('reject')} className="rounded-lg border border-red-300 bg-white px-4 py-2 font-semibold text-red-700 disabled:opacity-50">Reject</button>
          </div>
          {decide.isError && <p role="alert" className="text-red-700">{errorMessage(decide.error, 'Could not save your decision.')}</p>}
        </div>
      ) : <p className="mt-2 text-xs font-medium text-amber-800">{b.cannotDecideWhy}</p>}
    </li>
  );
}
