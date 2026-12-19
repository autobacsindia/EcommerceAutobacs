'use client';

import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Send } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage, rupees } from '@/components/staff/sales/types';

/** One customer on the rescue list (backend services/checkoutRescueService.js shapeRow). */
export type RescueRow = {
  leadId: string;
  name: string;
  phoneEnd: string;
  /** Only for the person following up, the GTM head and admin. */
  phone: string | null;
  amount: number;
  attempts: number;
  reason: string;
  lastAt: string;
  items: { name: string; variant: string | null; quantity: number }[];
  followingUp: { name: string; mine: boolean } | null;
  rescue:
    | { state: 'creating' | 'ready'; at: string; byName: string; total: number | null; sends: number; nextAt: string | null;
      message: { status: string; words: string; error: string | null; at: string } | null }
    | { state: 'failed'; at: string; byName: string; note: string }
    | null;
  canSend: boolean;
  blocked: string | null;
};
type RescuePage = { rows: RescueRow[]; nextCursor: string | null; templateReady: boolean; canSend: boolean; lookbackDays: number; gapDays: number };
type Quote = { total: number; previousTotal: number; changed: boolean; note: string; lines: { name: string; variant: string | null; quantity: number; price: number }[] };
type SendResult = { outcome: 'sent' | 'not_sent' | 'retrying'; message: string; total: number };

/**
 * Follow-ups → Website → Rescue. Money is never optimistic here: the price shown is
 * the server's quote, Send re-prices on the server (a change in between is refused and
 * re-checked), and the row only changes once the server says what happened.
 */
export default function CheckoutRescueList() {
  const query = useInfiniteQuery({
    queryKey: staffKeys.checkoutRescue(),
    queryFn: ({ pageParam }) => apiClient.get<RescuePage>(`/staff/checkout-rescue${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const first = query.data?.pages[0];
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];

  if (query.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (query.isError) return <p className="text-sm text-red-700">{errorMessage(query.error, 'Could not load the list. Refresh the page.')}</p>;

  return (
    <div className="space-y-3">
      {first && !first.templateReady && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          The WhatsApp message is waiting for Meta to approve it, so Send is off for now. Call these customers instead.
        </p>
      )}
      {rows.length === 0 && <p className="text-sm text-gray-500">Nobody to rescue right now.</p>}
      <ul className="space-y-2">
        {rows.map((r) => <RescueCard key={r.leadId} row={r} />)}
      </ul>
      {query.hasNextPage && (
        <button type="button" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">
          {query.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}

function RescueCard({ row }: { row: RescueRow }) {
  const qc = useQueryClient();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const check = useMutation({
    mutationFn: () => apiClient.get<Quote>(`/staff/checkout-rescue/${encodeURIComponent(row.leadId)}/quote`),
    onSuccess: (q) => { setQuote(q); setNotice(null); },
    onError: (e) => setNotice({ ok: false, text: errorMessage(e, 'Could not check the price. Try again.') }),
  });
  const send = useMutation({
    mutationFn: (expectedTotal: number) => apiClient.post<SendResult>(`/staff/checkout-rescue/${encodeURIComponent(row.leadId)}/send`, { expectedTotal }),
    onSuccess: (res) => {
      setQuote(null);
      setNotice({ ok: res.outcome === 'sent', text: res.message });
      qc.invalidateQueries({ queryKey: staffKeys.checkoutRescue() });
      qc.invalidateQueries({ queryKey: staffKeys.leads() });
    },
    onError: (e) => {
      setQuote(null);
      setNotice({ ok: false, text: errorMessage(e, 'Not sent. Refresh the list and try again.') });
      qc.invalidateQueries({ queryKey: staffKeys.checkoutRescue() });
    },
  });
  const busy = check.isPending || send.isPending;

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">
            {row.name} <span className="font-normal text-gray-500">· {row.phone ?? `…${row.phoneEnd}`}</span>
          </p>
          <p className="text-sm text-gray-700">
            <span className="font-semibold">{rupees(row.amount)}</span>
            {' · '}{row.reason} {formatDateTimeIST(row.lastAt)}
            {row.attempts > 1 && ` · tried ${row.attempts} times`}
          </p>
          {row.items.length > 0 && (
            <p className="truncate text-sm text-gray-500">
              {row.items.map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ''}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ')}
            </p>
          )}
          {row.followingUp && <p className="text-xs text-gray-500">{row.followingUp.mine ? 'You are following up' : `${row.followingUp.name} is following up`}</p>}
          <RescueStatus row={row} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {!quote && (
            <button type="button" disabled={!row.canSend || busy} onClick={() => check.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:bg-gray-300">
              {check.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send WhatsApp link
            </button>
          )}
          {!row.canSend && row.blocked && <p className="max-w-xs text-right text-xs text-gray-500">{row.blocked}</p>}
        </div>
      </div>

      {quote && (
        <div className="mt-3 rounded-lg bg-gray-50 p-3 text-sm" role="group" aria-label="Confirm the payment link">
          <p>
            New link for <span className="font-semibold">{rupees(quote.total)}</span>
            {quote.changed && <span className="text-amber-800"> (they tried to pay {rupees(quote.previousTotal)})</span>}
          </p>
          <ul className="mt-1 text-gray-600">
            {quote.lines.map((l, i) => (
              <li key={i}>{l.name}{l.variant ? ` (${l.variant})` : ''} × {l.quantity} — {rupees(l.price * l.quantity)}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-gray-500">{quote.note}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={send.isPending} onClick={() => send.mutate(quote.total)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-1.5 font-medium text-white hover:bg-green-800 disabled:opacity-50">
              {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Send {rupees(quote.total)} link
            </button>
            <button type="button" disabled={send.isPending} onClick={() => setQuote(null)} className="rounded-lg border border-gray-300 px-3 py-1.5 hover:bg-white">
              Cancel
            </button>
          </div>
        </div>
      )}
      {notice && <p className={`mt-2 text-sm ${notice.ok ? 'text-green-800' : 'text-red-700'}`} role="status">{notice.text}</p>}
    </li>
  );
}

function RescueStatus({ row }: { row: RescueRow }) {
  const r = row.rescue;
  if (!r) return <p className="text-xs text-red-700">Not messaged yet</p>;
  if (r.state === 'failed') return <p className="text-xs text-gray-500">Last try by {r.byName} did not make a link: {r.note}</p>;
  if (r.state === 'creating') return <p className="text-xs text-gray-500">{r.byName} is sending a link…</p>;
  return (
    <p className="text-xs text-gray-600">
      Link for {r.total != null ? rupees(r.total) : '—'} sent by {r.byName}, {formatDateTimeIST(r.at)}
      {r.message ? ` · ${r.message.words}` : ''}
    </p>
  );
}
