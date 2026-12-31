'use client';

import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ChevronRight, Loader2 } from 'lucide-react';
import { ListClear, ListResultLine, ListSearch, ListSelect } from '@/components/panel/ListControls';
import { errorMessage } from '@/components/payments/api';
import { useListParams } from '@/lib/hooks/useListParams';
import { formatDateIST } from '@/lib/datetime';
import RatingBadge from './RatingBadge';
import { listRatedSuppliers, ratingKeys } from './api';

const SORTS = [
  { value: 'best', label: 'Best rated first' },
  { value: 'worst', label: 'Lowest rated first' },
  { value: 'most', label: 'Most ratings first' },
  { value: 'name', label: 'Name A–Z' },
];
const STATUS = [{ value: 'active', label: 'Active suppliers' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All suppliers' }];

/** Every supplier with its rating, proven good ones first. */
export default function SupplierList({ onSupplier }: { onSupplier: (id: string) => void }) {
  const { values: v, set, clear } = useListParams({ name: '', status: 'active', rating: '', sort: 'best' });
  const sort = SORTS.some((x) => x.value === v.sort) ? v.sort : 'best';
  const status = STATUS.some((x) => x.value === v.status) ? v.status : 'active';
  const params: Record<string, string> = { sort, status, ...(v.name ? { q: v.name } : {}), ...(v.rating ? { rating: v.rating } : {}) };
  const query = useInfiniteQuery({
    queryKey: ratingKeys.suppliers(params),
    queryFn: ({ pageParam }) => listRatedSuppliers(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.pages.flatMap((p) => p.suppliers) ?? [];
  const summary = query.data?.pages[0]?.summary;
  const filtered = !!(v.name || v.rating);
  return (
    <div className="space-y-4">
      <div role="search" aria-label="Filter suppliers" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch value={v.name} onChange={(name) => set({ name })} label="Search suppliers" placeholder="Supplier name" />
          <ListSelect label="Rating" value={v.rating} onChange={(rating) => set({ rating })} allLabel="Any rating"
            options={(summary?.bands ?? []).map((b) => ({ value: b.key, label: `${b.label} (${b.count})` }))} />
          <ListSelect label="Status" value={status} onChange={(x) => set({ status: x })} options={STATUS} />
          <ListSelect label="Sort" value={sort} onChange={(x) => set({ sort: x })} options={SORTS} />
        </div>
        <div className="flex min-h-[1.75rem] flex-wrap items-center justify-between gap-2">
          {summary ? <ListResultLine count={summary.count} capped={summary.capped} noun={['supplier', 'suppliers']} /> : <span />}
          {filtered && <ListClear onClear={() => clear(['sort', 'status'])} />}
        </div>
      </div>
      {query.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {query.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(query.error, 'Could not load supplier ratings.')}</p>}
      {query.isSuccess && !rows.length && <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">{filtered ? 'No supplier matches.' : 'No suppliers saved yet.'}</p>}
      <ul className={`divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white ${rows.length ? '' : 'hidden'} ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
        {rows.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => onSupplier(s.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500">
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-gray-900">{s.name}</span>{!s.active && <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700">Inactive</span>}<RatingBadge rating={s.rating} label /></span>
                {s.rating.count > 0 && (
                  <span className="block text-xs text-gray-600">
                    {s.rating.problemOrders ? `Problems on ${s.rating.problemOrders} of ${s.rating.count} rated orders` : 'No problems reported'}
                    {s.rating.lastAt ? ` · last rated ${formatDateIST(s.rating.lastAt)}` : ''}
                  </span>
                )}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <button type="button" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {query.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
