'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { staffKeys } from '@/hooks/queries/keys';
import { entityHref, viewerOf } from '@/lib/entityLinks';
import { formatDateIST } from '@/lib/datetime';
import { rupees } from '@/components/staff/sales/types';
import { FOCUS_RING, cleanFocusId, useScrollToFocus } from '@/lib/useFocusTarget';

/**
 * "Dispatched, invoice not uploaded" — so no order leaves without its GST invoice.
 * The server builds the list (accounts / admin only), newest first, 25 a page.
 */
type Row = {
  orderId: string; orderRef: string; status: string; customer: string; total: number | null;
  placedAt: string; dispatchedAt: string | null; number: string;
};
type Page = { orders: Row[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };

const SHOWS = [
  { key: 'missing', label: 'Invoice not uploaded' },
  { key: 'unsent', label: 'Uploaded, not sent' },
] as const;
const STATUS: Record<string, string> = { shipped: 'Shipped', delivered: 'Delivered', returned: 'Returned' };

/** `initialShow` / `focus` come from the address (the GST invoice box on an order page). */
export default function GstInvoicesPending({ initialShow, focus }: { initialShow?: string | null; focus?: string | null } = {}) {
  const { user } = useAuth();
  const viewer = viewerOf(user);
  const [show, setShow] = useState<'missing' | 'unsent'>(initialShow === 'unsent' ? 'unsent' : 'missing');
  const focusId = cleanFocusId(focus);
  const q = useInfiniteQuery({
    queryKey: staffKeys.gstInvoicesPending(show),
    queryFn: ({ pageParam }) => apiClient.get<Page>(`/gst-invoices/pending?show=${show}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.orders) ?? [];
  const summary = q.data?.pages[0]?.summary;
  useScrollToFocus(focusId, rows.some((r) => r.orderId === focusId));

  return (
    <div className="space-y-4">
      <div role="tablist" className="flex flex-wrap gap-2">
        {SHOWS.map((s) => (
          <button key={s.key} type="button" role="tab" aria-selected={show === s.key} onClick={() => setShow(s.key)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${show === s.key ? 'bg-blue-600 text-white' : 'border border-gray-300 bg-white text-gray-800 hover:bg-gray-50'}`}>
            {s.label}
          </button>
        ))}
      </div>
      {q.isPending ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : q.isError ? (
        <p role="alert" className="text-sm text-red-700">Could not load the list. Please refresh.</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
          {show === 'missing' ? 'Nothing waiting — every dispatched order has its GST invoice.' : 'Every uploaded invoice has been sent.'}
        </p>
      ) : (
        <>
          {summary && <p className="text-sm text-gray-600">{summary.capped ? `${summary.count}+` : summary.count} order{summary.count === 1 ? '' : 's'}</p>}
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
            {rows.map((r) => {
              const href = entityHref('order', { id: r.orderId }, viewer);
              return (
                <li key={r.orderId} data-focus-id={r.orderId} aria-current={r.orderId === focusId ? 'true' : undefined}
                  className={`flex flex-wrap items-center justify-between gap-2 p-3 text-sm ${r.orderId === focusId ? `rounded-lg ${FOCUS_RING}` : ''}`}>
                  <div>
                    {href ? <Link href={href} className="font-mono font-medium text-blue-700 underline">{r.orderRef}</Link> : <span className="font-mono font-medium">{r.orderRef}</span>}
                    <span className="text-gray-700"> · {r.customer || '—'}</span>
                    {r.number && <span className="text-gray-500"> · {r.number}</span>}
                    <p className="text-xs text-gray-500">
                      {STATUS[r.status] || r.status}
                      {r.dispatchedAt ? ` · dispatched ${formatDateIST(r.dispatchedAt)}` : ''}
                      {` · placed ${formatDateIST(r.placedAt)}`}
                    </p>
                  </div>
                  {r.total != null && <span className="text-gray-900">{rupees(r.total)}</span>}
                </li>
              );
            })}
          </ul>
          {q.hasNextPage && (
            <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
              {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
