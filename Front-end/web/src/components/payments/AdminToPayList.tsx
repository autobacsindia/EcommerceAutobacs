'use client';

/**
 * Admin → Payments → "To pay": ONE list of everything the admin has to pay, with its
 * status (owner, 2026-12-08). Supplier payments and expenses, customer refunds (bank
 * transfer, order / cancelled item, extra charge) and affiliate payouts.
 *
 * Read-only: the server (GET /admin/to-pay) decides what is listed, its amount, its
 * status and every count and total. A row pays nothing here — it opens the screen that
 * already pays that kind of thing, so there is still exactly one way to pay each.
 */
import Link from 'next/link';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ArrowRight, Loader2, RefreshCw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { toPayKeys } from '@/hooks/queries/keys';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { useListParams } from '@/lib/hooks/useListParams';
import { formatDateIST } from '@/lib/datetime';

export type ToPayType = 'supplier' | 'expense' | 'reimbursement' | 'subscription' | 'refund_bank' | 'refund_order' | 'refund_extra' | 'affiliate';
export interface ToPayRow {
  key: string;
  type: ToPayType;
  typeLabel: string;
  id: string;
  ref: string;
  who: string;
  detail: string;
  /** null: no rupee figure yet (a foreign bill; a refund priced when it is recorded). */
  amount: number | null;
  amountNote: string;
  status: 'to_pay' | 'on_hold' | 'failed';
  statusLabel: string;
  waitingSince: string | null;
}
type Totals = { count: number; total: number; onHold: number; onHoldTotal: number; failed: number; unpriced: number };
type Page = {
  items: ToPayRow[]; nextCursor: string | null; type: string; truncated: boolean;
  summary?: Totals & { byType: (Totals & { type: ToPayType; label: string })[] };
};

/** Where each kind is paid today. The list links there; it never pays. */
export function payHref(r: Pick<ToPayRow, 'type' | 'id' | 'status'>): string {
  const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
  switch (r.type) {
    case 'refund_bank': return '/admin/approvals';
    case 'refund_order': return `/admin/refunds?${q({ status: r.status === 'failed' ? 'failed' : 'pending', q: r.id })}`;
    case 'refund_extra': return '/admin/refunds';
    case 'affiliate': return '/admin/affiliates/payouts';
    default: return `/admin/payments?${q({ view: 'all', status: 'all', open: r.id })}`;
  }
}
const ACTION: Record<ToPayType, string> = {
  supplier: 'Open to pay', expense: 'Open to pay', reimbursement: 'Open to pay', subscription: 'Open to pay',
  refund_bank: 'Pay by bank', refund_order: 'Open refund', refund_extra: 'Open refund', affiliate: 'Open payout',
};
const STATUS_TONE: Record<ToPayRow['status'], string> = {
  to_pay: 'bg-emerald-100 text-emerald-800',
  on_hold: 'bg-amber-100 text-amber-900',
  failed: 'bg-red-100 text-red-800',
};

const waited = (iso: string | null) => {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  return `${days <= 0 ? 'today' : days === 1 ? '1 day' : `${days} days`} · since ${formatDateIST(iso)}`;
};
const extras = (t: Totals) => [
  t.onHold ? `${t.onHold} on hold (${rupees(t.onHoldTotal)}, not counted)` : '',
  t.unpriced ? `${t.unpriced} with no rupee amount yet` : '',
  t.failed ? `${t.failed} failed` : '',
].filter(Boolean).join(' · ');

export default function AdminToPayList() {
  const { values: v, set } = useListParams({ type: '' });
  const q = useInfiniteQuery({
    queryKey: toPayKeys.list(v.type),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ ...(v.type ? { type: v.type } : {}), ...(pageParam ? { cursor: pageParam } : {}) }).toString();
      return apiClient.get<Page>(`/admin/to-pay${qs ? `?${qs}` : ''}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const first = q.data?.pages[0];
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  const s = first?.summary;

  return (
    <section className="space-y-3" aria-label="Everything to pay">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-3xl text-sm text-gray-600">
          Everything waiting for you to pay, longest waiting first: supplier payments and expenses Accounts approved, customer refunds, and affiliate payouts. Open a row to pay it on its own screen.
        </p>
        <button type="button" onClick={() => q.refetch()} disabled={q.isFetching}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      </div>

      {s && (
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <p className="text-sm text-gray-600">To pay now</p>
          <p className="text-2xl font-bold text-gray-900" data-testid="to-pay-total">{rupees(s.total)} <span className="text-sm font-medium text-gray-500">· {s.count} item{s.count === 1 ? '' : 's'}</span></p>
          {extras(s) && <p className="text-xs text-gray-500">{extras(s)}</p>}
          <div role="group" aria-label="Show one kind" className="mt-3 flex flex-wrap gap-2">
            {[{ type: '', label: 'Everything', count: s.count, total: s.total }, ...s.byType].map((t) => (
              <button key={t.type || 'all'} type="button" aria-pressed={v.type === t.type} onClick={() => set({ type: t.type })}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${v.type === t.type ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
                {t.label} · {t.count} · {rupees(t.total)}
              </button>
            ))}
          </div>
        </div>
      )}
      {first?.truncated && (
        <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
          One of these queues is longer than this list reads at once — the oldest are shown. Pay or clear some, then refresh.
        </p>
      )}

      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load what is to pay.')}</p>}
      {q.isSuccess && rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
          {v.type ? 'Nothing of this kind is waiting.' : 'Nothing is waiting for you to pay.'}
        </p>
      )}
      {rows.length > 0 && (
        <ul className={`space-y-2 ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
          {rows.map((r) => (
            <li key={r.key}>
              <Link href={payHref(r)} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-gray-200 bg-white p-3 hover:border-gray-400">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">{r.typeLabel}</span>
                    <span className={`rounded px-2 py-0.5 font-semibold ${STATUS_TONE[r.status]}`}>{r.statusLabel}</span>
                    <span className="text-gray-500">{r.ref}</span>
                  </p>
                  <p className="truncate text-sm font-semibold text-gray-900">{r.who || '—'}</p>
                  <p className="truncate text-xs text-gray-600">{[r.detail, r.waitingSince ? `Waiting ${waited(r.waitingSince)}` : ''].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="text-right">
                  <p className="text-base font-bold text-gray-900">{r.amount == null ? '—' : rupees(r.amount)}</p>
                  {r.amountNote && <p className="max-w-[16rem] text-xs text-gray-500">{r.amountNote}</p>}
                </div>
                <span className="inline-flex items-center gap-1 text-sm font-medium text-blue-700">{ACTION[r.type]} <ArrowRight className="h-4 w-4" aria-hidden /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </section>
  );
}
