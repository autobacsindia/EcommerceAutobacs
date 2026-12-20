'use client';

import Link from 'next/link';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, MessageCircle, Phone, Star } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { avatarClass, initialsOf } from './inboxTypes';
import ReviewWhatsAppButton from './ReviewWhatsAppButton';

/*
  The Reviews tab (owner 2026-12-18): every past customer whose order was delivered and
  who has no Google review on file, for every sales role to ask. Everyone sees every
  number; "Asked by X" only tells the next person, it never blocks them. The server
  drops a customer once a review is uploaded or after two asks.
*/

export type LastAsk = { byName: string; at: string; via: 'call' | 'whatsapp'; count: number };
export type ReviewRow = {
  key: string;
  kind: 'review';
  id: string;
  orderRef: string;
  name: string;
  phone: string;
  deliveredAt: string | null;
  at: string;
  lastAsk: LastAsk | null;
};
type ReviewPage = { rows: ReviewRow[]; nextCursor: string | null; maxAsks: number };

export const reviewKeys = {
  list: () => [...staffKeys.salesInbox(), 'reviews'] as const,
};

const askedText = (a: LastAsk) => `${a.via === 'call' ? 'Called' : 'Messaged'} by ${a.byName || 'someone'}, ${formatDateTimeIST(a.at)}`;

export function useReviewList() {
  return useInfiniteQuery({
    queryKey: reviewKeys.list(),
    queryFn: ({ pageParam }) => apiClient.get<ReviewPage>(`/staff/sales-inbox/reviews${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: 60_000,
  });
}

export function ReviewList({ openKey, onOpen }: { openKey: string | null; onOpen: (r: ReviewRow) => void }) {
  const list = useReviewList();
  const rows = list.data?.pages.flatMap((p) => p.rows) ?? [];
  return (
    <>
      {list.isPending && <p className="p-4 text-sm text-gray-500">Loading…</p>}
      {list.isError && <p role="alert" className="p-4 text-sm text-red-700">{errorMessage(list.error, 'Could not load the Reviews list.')}</p>}
      {list.isSuccess && !rows.length && <p className="p-6 text-center text-sm text-gray-500">Every delivered customer has a review on file, or was asked twice.</p>}
      <ul>
        {rows.map((r) => (
          <li key={r.key}>
            <button type="button" onClick={() => onOpen(r)} aria-current={openKey === r.key}
              className={`flex w-full items-center gap-3 border-b border-gray-100 px-4 py-3 text-left ${openKey === r.key ? 'bg-gray-100' : 'hover:bg-gray-50'}`}>
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-sm font-bold text-white ${avatarClass(r.phone)}`}>{initialsOf(r.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-semibold text-gray-900">{r.name || r.phone}</span>
                  <span className="shrink-0 text-xs text-gray-500">{r.deliveredAt ? formatDateIST(r.deliveredAt) : ''}</span>
                </span>
                <span className="block truncate text-sm text-gray-600">Delivered · {r.orderRef}</span>
                <span className={`block truncate text-xs ${r.lastAsk ? 'text-amber-800' : 'text-gray-500'}`}>{r.lastAsk ? askedText(r.lastAsk) : 'Not asked yet'}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {list.hasNextPage && (
        <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}
          className="m-3 w-[calc(100%-1.5rem)] rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
          {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  );
}

/** The right side: who, which order, who asked last, and Call / WhatsApp / upload. */
export function ReviewPane({ row, onBack }: { row: ReviewRow; onBack: () => void }) {
  const queryClient = useQueryClient();
  // Never optimistic: "Asked by" shows what the server saved.
  const asked = useMutation({
    mutationFn: (via: 'call' | 'whatsapp') => apiClient.post<{ lastAsk: LastAsk | null; counted: boolean }>(`/staff/sales-inbox/reviews/${encodeURIComponent(row.id)}/asked`, { via }),
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: reviewKeys.list() }),
      // A second ask drops the customer off the list, so the tab's red number moves too.
      queryClient.invalidateQueries({ queryKey: staffKeys.salesInboxCounts() }),
    ]),
  });
  const last = asked.data?.lastAsk ?? row.lastAsk;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-gray-50">
      <div className="flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-3">
        <button type="button" onClick={onBack} aria-label="Back to the list" className="rounded-full p-1 hover:bg-gray-100 lg:hidden"><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0">
          <p className="truncate font-semibold text-gray-900">{row.name || row.phone}</p>
          <p className="truncate text-xs text-gray-500">Google review · {row.orderRef}</p>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        <section className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <p className="flex items-center gap-1.5 font-semibold text-gray-900"><Star className="h-4 w-4 text-amber-500" aria-hidden /> Ask for a Google review</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-gray-700">
            <dt className="text-gray-500">Phone</dt><dd>{row.phone}</dd>
            <dt className="text-gray-500">Order</dt><dd>{row.orderRef}</dd>
            <dt className="text-gray-500">Delivered</dt><dd>{row.deliveredAt ? formatDateIST(row.deliveredAt) : 'Not recorded'}</dd>
            <dt className="text-gray-500">Last asked</dt>
            <dd className={last ? 'text-amber-800' : ''}>{last ? `${askedText(last)} (${last.count} of 2)` : 'Not asked yet'}</dd>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={`tel:+91${row.phone}`} onClick={() => asked.mutate('call')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A5C33] px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">
              <Phone className="h-4 w-4" aria-hidden /> Call
            </a>
            <Link href={`/team/whatsapp-chats?phone=${encodeURIComponent(`+91${row.phone}`)}`} onClick={() => asked.mutate('whatsapp')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50">
              <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
            </Link>
            <Link href="/team/google-reviews"
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50">
              Upload the review screenshot <ExternalLink className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          {asked.isError && <p role="alert" className="mt-2 text-sm text-red-700">{errorMessage(asked.error, 'Could not save that you asked. The call itself is fine.')}</p>}
          <p className="mt-3 text-xs text-gray-500">Anyone in sales can call. &quot;Last asked&quot; only tells the next person. The customer leaves this list once their review screenshot is uploaded, or after 2 asks.</p>
        </section>
        <ReviewWhatsAppButton orderId={row.id} />
      </div>
    </div>
  );
}
