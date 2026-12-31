'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { errorMessage } from '@/components/payments/api';
import EntryCard from './EntryCard';
import RatingBadge from './RatingBadge';
import { getRatedSupplier, ratingKeys } from './api';

/** One supplier: the overall rating, what it is made of, and every entry behind it. */
export default function SupplierHistory({ supplierId, onBack }: { supplierId: string; onBack: () => void }) {
  const query = useInfiniteQuery({
    queryKey: ratingKeys.supplier(supplierId),
    queryFn: ({ pageParam }) => getRatedSupplier(supplierId, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
  });
  const supplier = query.data?.pages[0]?.supplier;
  const entries = query.data?.pages.flatMap((p) => p.entries) ?? [];
  const options = query.data?.pages[0]?.options;
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden /> Back</button>
      {query.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {query.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(query.error, 'Could not load this supplier.')}</p>}
      {supplier && options && (
        <>
          <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-gray-900">{supplier.name}<RatingBadge rating={supplier.rating} label /></h2>
            {supplier.rating.count > 0 && (
              <>
                <dl className="grid gap-3 sm:grid-cols-5">
                  {supplier.rating.criteria.map((c) => (
                    <div key={c.key}>
                      <dt className="text-xs text-gray-600">{c.label}</dt>
                      <dd className="font-semibold text-gray-900">{c.average == null ? 'No scores' : c.average.toFixed(1)}</dd>
                      <dd aria-hidden className="mt-1 h-1.5 rounded-full bg-gray-100"><span className="block h-full rounded-full bg-amber-400" style={{ width: `${((c.average ?? 0) / 5) * 100}%` }} /></dd>
                    </div>
                  ))}
                </dl>
                <p className="text-sm text-gray-600">
                  {supplier.rating.problemOrders ? `Problems on ${supplier.rating.problemOrders} of ${supplier.rating.count} rated orders.` : `No problems on ${supplier.rating.count} rated order${supplier.rating.count === 1 ? '' : 's'}.`}
                </p>
              </>
            )}
          </section>
          <h3 className="font-semibold text-gray-900">Feedback history, newest first</h3>
          {!entries.length && <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">No feedback yet. Procurement adds it from Past orders.</p>}
          <ul className="space-y-3">{entries.map((e) => <li key={e.id}><EntryCard entry={e} options={options} showOrder /></li>)}</ul>
          {query.hasNextPage && (
            <button type="button" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              {query.isFetchingNextPage ? 'Loading…' : 'Show older feedback'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
