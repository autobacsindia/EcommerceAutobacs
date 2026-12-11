'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Mail } from 'lucide-react';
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
 *
 * Uploading the invoice is Accounts' step: it clears the order from hot soup. The
 * email to the customer is a separate thing. If it did not go (e.g. ZeptoMail out of
 * credit), the "Uploaded · email not sent" tab says why and has a Send again button.
 * The server keeps that idempotent (`expectedSends`): a double click is one email.
 */
type Row = {
  orderId: string; orderRef: string; status: string; customer: string; total: number | null;
  placedAt: string; dispatchedAt: string | null; number: string;
  // Only for uploaded invoices (the "unsent" tab).
  sendCount?: number; sentCount?: number; sending?: boolean; lastSendFailed?: boolean;
  sendError?: string | null; hasEmail?: boolean;
};
type ApiError = { rawData?: { message?: string; code?: string } };
const messageOf = (e: unknown, fallback: string) => (e as ApiError)?.rawData?.message || (e as Error)?.message || fallback;

/** One line on the email side of an uploaded invoice. */
export function emailLine(r: Row): { text: string; tone: 'red' | 'amber' | 'gray' } {
  if (r.sending) return { text: 'Invoice uploaded · sending the email…', tone: 'amber' };
  if (r.lastSendFailed) return { text: `Invoice uploaded · email not sent (${r.sendError || 'the email did not go through'})`, tone: 'red' };
  if (r.hasEmail === false) return { text: 'Invoice uploaded · no customer email on this order, send it on WhatsApp', tone: 'gray' };
  return { text: 'Invoice uploaded · not emailed to the customer yet', tone: 'gray' };
}
const TONE = { red: 'text-red-700', amber: 'text-amber-800', gray: 'text-gray-600' } as const;
type Page = { orders: Row[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };

const SHOWS = [
  { key: 'missing', label: 'Invoice not uploaded' },
  { key: 'unsent', label: 'Uploaded · email not sent' },
] as const;
const STATUS: Record<string, string> = { shipped: 'Shipped', delivered: 'Delivered', returned: 'Returned' };

/** `initialShow` / `focus` come from the address (the GST invoice box on an order page). */
export default function GstInvoicesPending({ initialShow, focus }: { initialShow?: string | null; focus?: string | null } = {}) {
  const { user } = useAuth();
  const viewer = viewerOf(user);
  const [show, setShow] = useState<'missing' | 'unsent'>(initialShow === 'unsent' ? 'unsent' : 'missing');
  const focusId = cleanFocusId(focus);
  const queryClient = useQueryClient();
  const [sendNote, setSendNote] = useState<{ orderId: string; text: string; ok: boolean } | null>(null);
  const send = useMutation({
    mutationFn: (r: Row) => apiClient.post<{ invoice: { sending: boolean; lastSendFailed: boolean; sendError?: string | null } }>(
      `/gst-invoices/orders/${r.orderId}/send`, { expectedSends: r.sendCount ?? 0, confirmResend: false }),
    onSuccess: (res, r) => {
      setSendNote({ orderId: r.orderId, ok: !res.invoice?.lastSendFailed, text: res.invoice?.lastSendFailed ? `Not sent: ${res.invoice.sendError || 'the email did not go through'}` : 'Sending now. It leaves this list once the email goes.' });
      queryClient.invalidateQueries({ queryKey: [...staffKeys.all, 'gst-invoices-pending'] });
      queryClient.invalidateQueries({ queryKey: staffKeys.gstInvoice(r.orderId) });
    },
    onError: (e, r) => {
      setSendNote({ orderId: r.orderId, ok: false, text: messageOf(e, 'Could not send the invoice. Please try again.') });
      queryClient.invalidateQueries({ queryKey: [...staffKeys.all, 'gst-invoices-pending'] });
    },
  });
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
          {show === 'missing' ? 'Nothing waiting — every dispatched order has its GST invoice.' : 'Every uploaded invoice has been emailed.'}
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
                    {show === 'unsent' && (() => { const line = emailLine(r); return <p className={`mt-0.5 text-xs font-medium ${TONE[line.tone]}`}>{line.text}</p>; })()}
                    {sendNote?.orderId === r.orderId && (
                      <p role={sendNote.ok ? 'status' : 'alert'} className={`mt-0.5 text-xs ${sendNote.ok ? 'text-emerald-800' : 'text-red-700'}`}>{sendNote.text}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {r.total != null && <span className="text-gray-900">{rupees(r.total)}</span>}
                    {show === 'unsent' && r.hasEmail && !r.sending && (
                      <button type="button" onClick={() => send.mutate(r)} disabled={send.isPending}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                        {send.isPending && send.variables?.orderId === r.orderId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                        {r.lastSendFailed ? 'Send again' : 'Send to customer'}
                      </button>
                    )}
                  </div>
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
