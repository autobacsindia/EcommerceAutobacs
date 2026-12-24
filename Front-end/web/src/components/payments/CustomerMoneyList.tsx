'use client';

import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';
import { formatDateIST } from '@/lib/datetime';
import { useListParams } from '@/lib/hooks/useListParams';
import { ListAmountRange, ListClear, ListDateRange, ListSearch, ListSelect } from '@/components/panel/ListControls';
import { errorMessage, rupees } from './api';
import { customerMoneyKeys, listCustomerMoney, type MoneyRow, type MoneyView } from './customerMoney';
import OrderMoneyDetail from './OrderMoneyDetail';

const VIEWS = {
  received: {
    start: 'paid',
    statuses: [
      ['paid', 'Paid'], ['checking', 'Accounts checking the bank'], ['waiting', 'Not paid yet'], ['failed', 'Failed or left'], ['refunded', 'Refunded'], ['all', 'All'],
    ],
    empty: 'No customer payments here.',
    dates: 'Paid on (or ordered on, if not paid)',
  },
  refunds: {
    start: 'all',
    statuses: [['all', 'All'], ['pending', 'To be refunded'], ['processing', 'Being sent'], ['completed', 'Refunded'], ['failed', 'Failed']],
    empty: 'No refunds here.',
    dates: 'Ordered on',
  },
} as const;
const SORTS = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }] as const;
const FILTER_KEYS = ['q', 'from', 'to', 'min', 'max'] as const;

export const moneyTone = (status: string) => (['paid', 'completed', 'confirmed'].includes(status) ? 'bg-green-100 text-green-800'
  : ['failed', 'expired', 'cancelled', 'rejected', 'withdrawn'].includes(status) ? 'bg-red-100 text-red-800'
  : status === 'refunded' ? 'bg-gray-100 text-gray-700' : 'bg-amber-100 text-amber-800');

const lineOf = (r: MoneyRow, view: MoneyView) => (view === 'refunds'
  ? [r.items?.join(', '), r.at && `Asked ${formatDateIST(r.at)}`, r.method, r.reference && `Ref ${r.reference}`]
  : [r.paidAt ? `Paid ${formatDateIST(r.paidAt)}` : r.placedAt && `Ordered ${formatDateIST(r.placedAt)}`, r.method, r.reference && `Ref ${r.reference}`,
    r.confirmedBy && `Checked by ${r.confirmedBy}`]).filter(Boolean).join(' · ');

/**
 * What customers paid us, or what we sent back — for the Procurement head, to look at
 * only (the server allows it to nobody else). A row opens that order's money.
 */
export default function CustomerMoneyList({ view }: { view: MoneyView }) {
  const cfg = VIEWS[view];
  const { values: v, set, clear } = useListParams({ status: cfg.start as string, sort: 'newest', q: '', from: '', to: '', min: '', max: '', open: '' });
  const status = cfg.statuses.some(([s]) => s === v.status) ? v.status : cfg.start;
  const params: Record<string, string> = {
    view, status, sort: v.sort === 'oldest' ? 'oldest' : 'newest',
    ...Object.fromEntries(FILTER_KEYS.filter((k) => v[k]).map((k) => [k, v[k]])),
  };
  const q = useInfiniteQuery({
    queryKey: customerMoneyKeys.list(params),
    queryFn: ({ pageParam }) => listCustomerMoney(params, pageParam || undefined),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = (q.data?.pages ?? []).flatMap((p) => p.rows);
  const filtered = FILTER_KEYS.some((k) => v[k]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {cfg.statuses.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={status === value} onClick={() => set({ status: value })}
            className={`rounded-lg border px-3 py-1.5 text-sm ${status === value ? 'border-blue-600 bg-blue-50 font-medium text-blue-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
            {label}
          </button>
        ))}
        <button type="button" onClick={() => q.refetch()} disabled={q.isFetching} className="ml-auto inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
          <RefreshCw className={`h-4 w-4 ${q.isFetching ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex w-full">
          <ListSearch value={v.q} onChange={(x) => set({ q: x })} label="Search customer money"
            placeholder={view === 'refunds' ? 'Search order no. or customer' : 'Search order no., customer, UTR, Razorpay id or amount'} />
        </div>
        <ListSelect label="Sort" value={v.sort} onChange={(x) => set({ sort: x })} options={[...SORTS]} />
        <ListDateRange label={cfg.dates} from={v.from} to={v.to} onChange={(from, to) => set({ from, to })} />
        {view === 'received' && <ListAmountRange min={v.min} max={v.max} onChange={(min, max) => set({ min, max })} />}
        {filtered && <ListClear onClear={() => clear(['status', 'sort'])} />}
      </div>

      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load this list.')}</p>}
      {q.isSuccess && !rows.length && <p className="rounded-lg border border-gray-200 p-6 text-center text-sm text-gray-500">{filtered ? 'Nothing matches your search.' : cfg.empty}</p>}
      {rows.length > 0 && (
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
          {rows.map((r) => (
            <li key={r.key ?? r.id}>
              <button type="button" onClick={() => set({ open: r.id })} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-gray-50">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-gray-900">{r.orderNumber}{r.customer && ` · ${r.customer}`}</span>
                  <span className="block break-words text-xs text-gray-500">{lineOf(r, view)}</span>
                </span>
                <span className="text-sm font-semibold text-gray-900">{r.amount === null ? 'Amount not set yet' : rupees(r.amount)}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${moneyTone(r.status)}`}>{r.statusLabel}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
      {v.open && <OrderMoneyDetail id={v.open} onClose={() => set({ open: '' })} />}
    </div>
  );
}
