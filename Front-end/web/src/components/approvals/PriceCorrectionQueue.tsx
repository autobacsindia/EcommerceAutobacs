'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api';
import { approvalKeys, priceCorrectionKeys } from '@/hooks/queries/keys';
import { formatRupees } from '@/lib/formatRupees';
import { formatDateIST } from '@/lib/datetime';
import EntityLink from '@/components/ui/EntityLink';
import type { PriceCorrectionRow } from '@/components/admin/OrderPriceCorrections';

/** One order in GET /staff/price-corrections?tab=approval (services/priceCorrectionService.listQueue). */
interface QueueOrder {
  orderId: string;
  orderTotal: number;
  customerName: string;
  corrections: PriceCorrectionRow[];
}
interface QueuePage { rows: QueueOrder[]; nextCursor: string | null }

const serverMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || (e instanceof Error && e.message) || fallback;
const btn = 'rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50';

/**
 * Price corrections waiting for approval, across orders: money to send back on a live
 * order (a missed offer, a wrong price, a delivery fee). Approve / Reject are the same
 * endpoints as on the order page; the server decides who may (`can`), and whoever raised
 * a correction never approves it (the admin excepted). Nothing here is optimistic.
 */
export default function PriceCorrectionQueue() {
  const qc = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: priceCorrectionKeys.approvalQueue(),
    queryFn: ({ pageParam }) => apiClient.get<QueuePage>(`/staff/price-corrections?tab=approval${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const act = useMutation({
    mutationFn: ({ orderId, id, action, note }: { orderId: string; id: string; action: 'approve' | 'reject'; note?: string }) =>
      apiClient.post(`/staff/orders/${encodeURIComponent(orderId)}/price-corrections/${encodeURIComponent(id)}/${action}`, note ? { note } : {}),
    onSuccess: () => { toast.success('Saved.'); qc.invalidateQueries({ queryKey: priceCorrectionKeys.all }); qc.invalidateQueries({ queryKey: approvalKeys.summary() }); },
    onError: (e) => toast.error(serverMessage(e, 'Could not save. Reload and try again.')),
  });
  const reject = (orderId: string, id: string) => {
    const note = (window.prompt('Why is it rejected? (at least 5 characters)') || '').trim();
    if (note.length >= 5) act.mutate({ orderId, id, action: 'reject', note });
  };

  const orders = q.data?.pages.flatMap((p) => p.rows) ?? [];
  if (q.isPending) return <Loader2 className="h-5 w-5 animate-spin text-gray-400" aria-label="Loading" />;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">Could not load this list. Refresh the page to try again.</p>;
  if (!orders.length) return <p className="rounded-lg border border-dashed border-gray-300 p-3 text-sm text-gray-500">Nothing waiting.</p>;
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {orders.flatMap((o) => o.corrections.map((c) => (
          <li key={c.id} className="rounded-lg border border-gray-200 bg-white p-3" aria-label={`Price correction ${formatRupees(c.amount)}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-gray-900">{formatRupees(c.amount)} back · {c.lineName || 'Product'} · {c.reasonLabel}</p>
                <p className="text-xs text-gray-600">
                  Order <EntityLink type="order" id={o.orderId} value={o.orderId.slice(-8)} label="Order number" />
                  {o.customerName ? ` · ${o.customerName}` : ''} · raised by {c.raisedByName || '—'} on {formatDateIST(c.raisedAt)}
                </p>
                {c.note && <p className="text-sm text-gray-700">{c.note}</p>}
              </div>
              <div className="flex gap-2">
                {c.can?.approve && (
                  <button type="button" disabled={act.isPending} className={`${btn} bg-green-600 text-white hover:bg-green-700`}
                    onClick={() => act.mutate({ orderId: o.orderId, id: c.id, action: 'approve' })}>Approve</button>
                )}
                {c.can?.reject && (
                  <button type="button" disabled={act.isPending} className={`${btn} border border-red-300 text-red-700 hover:bg-red-50`}
                    onClick={() => reject(o.orderId, c.id)}>Reject</button>
                )}
              </div>
            </div>
          </li>
        )))}
      </ul>
      {q.hasNextPage && (
        <button type="button" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}
          className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}>{q.isFetchingNextPage ? 'Loading…' : 'Show more'}</button>
      )}
    </div>
  );
}
