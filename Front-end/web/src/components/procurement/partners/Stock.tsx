'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { STOCK_LABEL, listStock, partnerKeys, type StockState } from './api';
import { Empty, Loading, LoadError, MoreButton, Pills, when } from './ui';

type Filter = 'all' | Exclude<StockState, 'untracked'>;
const FILTERS = [['all', 'All counted'], ['low', 'Running low'], ['out', 'Out of stock'], ['ok', 'In stock']] as const;
const TONE: Record<StockState, string> = {
  ok: 'bg-green-100 text-green-800', low: 'bg-amber-100 text-amber-900', out: 'bg-red-100 text-red-800', untracked: 'bg-gray-100 text-gray-700',
};

/**
 * Supplier stock — READ ONLY. What each supplier says they hold, from the
 * stock they count in their app. It never changes our website's in / low / out.
 */
export default function Stock({ onOpen }: { onOpen: (listingId: string) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const state = filter === 'all' ? '' : filter;
  const q = useInfiniteQuery({
    queryKey: partnerKeys.stock(state),
    queryFn: ({ pageParam }) => listStock(state, pageParam),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-3">
      <Pills label="Which stock" value={filter} options={FILTERS} onChange={setFilter} />
      {q.isPending && <Loading />}
      {q.isError && <LoadError error={q.error} retry={() => q.refetch()} what="supplier stock" />}
      {q.isSuccess && rows.length === 0 && <Empty>No supplier products here. Only products a supplier counts in their app show up.</Empty>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className="flex w-full items-start justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 text-left hover:border-blue-300 hover:bg-blue-50/30">
              <span className="min-w-0">
                <span className="block font-semibold text-gray-900">{r.title}</span>
                <span className="block text-sm text-gray-600">{r.companyName}{[r.brand, r.sku || r.partNumber].filter(Boolean).length ? ` · ${[r.brand, r.sku || r.partNumber].filter(Boolean).join(' · ')}` : ''}</span>
                {r.variants.length > 0 && <span className="block text-xs text-gray-500">{r.variants.map((v) => `${v.name}: ${v.qty}`).join(' · ')}</span>}
                <span className="block text-xs text-gray-500">Changed {when(r.updatedAt)}{r.productId ? '' : ' · not on our website'}</span>
              </span>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-sm font-medium ${TONE[r.stock.state]}`}>
                {r.stock.qty} · {STOCK_LABEL[r.stock.state]}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <MoreButton hasMore={!!q.hasNextPage} loading={q.isFetchingNextPage} onMore={() => q.fetchNextPage()} />
    </div>
  );
}
