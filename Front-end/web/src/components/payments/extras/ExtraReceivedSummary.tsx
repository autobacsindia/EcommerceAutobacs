'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Image as ImageIcon } from 'lucide-react';
import apiClient from '@/lib/api-client';
import EntityLink from '@/components/ui/EntityLink';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { extraKeys, proofHref, type ReceivedPage } from './api';
import { DateField } from '@/components/ui/DateField';

const input = 'rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

/**
 * Every "money already received" entry: order, customer, original total, extra,
 * the order's total now, reason, who added it and when. Admin, Accounts and the
 * Marketing team. Totals are the server's, for the whole filter (voided and
 * refunded entries are listed but not counted). "Load more" follows the cursor.
 */
export default function ExtraReceivedSummary() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useInfiniteQuery({
    queryKey: extraKeys.received(from, to),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (pageParam) params.set('cursor', pageParam);
      const qs = params.toString();
      return (await apiClient.get(`/staff/extra-received${qs ? `?${qs}` : ''}`)) as unknown as ReceivedPage;
    },
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const pages = q.data?.pages || [];
  const rows = pages.flatMap((p) => p.entries || []);
  const totals = pages[0]?.totals || null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-gray-700">Added from
          <DateField className={`${input} mt-1 block`} value={from} onChange={(v) => setFrom(v)} aria-label="Added from" />
        </label>
        <label className="text-xs font-medium text-gray-700">to
          <DateField className={`${input} mt-1 block`} value={to} onChange={(v) => setTo(v)} aria-label="Added to" />
        </label>
        {(from || to) && <button type="button" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm" onClick={() => { setFrom(''); setTo(''); }}>Clear</button>}
      </div>

      {totals && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label="Totals">
          {[
            ['Orders', String(totals.orders)],
            ['Original total', rupees(totals.originalTotal)],
            ['Extra received', rupees(totals.extraReceived)],
            ['GST in extras', rupees(totals.extraGst)],
            ['New total', rupees(totals.newTotal)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-gray-200 bg-white p-3">
              <dt className="text-xs text-gray-500">{label}</dt>
              <dd className="text-lg font-semibold text-gray-900">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load the payments.')}</p>}
      {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {!q.isLoading && !q.isError && !rows.length && <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">No extra payments recorded{from || to ? ' in these dates' : ' yet'}.</p>}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2">Order</th><th className="px-3 py-2">Customer</th>
                <th className="px-3 py-2 text-right">Original</th><th className="px-3 py-2 text-right">Extra received</th><th className="px-3 py-2">Type / GST</th><th className="px-3 py-2 text-right">New total</th>
                <th className="px-3 py-2">Reason</th><th className="px-3 py-2">Added by</th><th className="px-3 py-2">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.id} className={r.counted ? '' : 'text-gray-400'}>
                  <td className="px-3 py-2 whitespace-nowrap"><EntityLink type="order" id={r.orderId} value={r.orderNumber} label="Order number" /></td>
                  <td className="px-3 py-2">{r.customer.name}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{rupees(r.originalTotal)}</td>
                  <td className={`px-3 py-2 text-right whitespace-nowrap font-semibold ${r.counted ? '' : 'line-through'}`}>{rupees(r.amount)}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-xs">{r.received?.purposeLabel || 'Product price'}<br />{r.received?.gst ? `GST ${rupees(r.received.gst)}` : 'No GST'}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{rupees(r.newTotal)}</td>
                  <td className="px-3 py-2">
                    <span className="whitespace-pre-line">{r.reason}</span>
                    {!r.counted && <span className="ml-1 rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700">{r.statusLabel}{r.voided?.reason ? `: ${r.voided.reason}` : ''}</span>}
                    {r.received?.proof.map((f, i) => (
                      <a key={f.id} href={proofHref(r.id, f.id)} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs text-blue-700 underline">
                        <ImageIcon className="h-3 w-3" /> Screenshot{r.received!.proof.length > 1 ? ` ${i + 1}` : ''}
                      </a>
                    ))}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.requestedBy}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDateTimeIST(r.requestedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && (
        <button type="button" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}
