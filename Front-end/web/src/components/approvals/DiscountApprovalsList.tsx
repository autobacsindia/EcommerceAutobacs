'use client';

import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import DiscountApprovalPanel from '@/components/staff/sales/DiscountApprovalPanel';
import QuoteDiscountSummary from '@/components/staff/sales/QuoteDiscountSummary';
import ProductLink from '@/components/staff/ProductLink';
import { errorMessage, rupees, type QuotationPage } from '@/components/staff/sales/types';

const PARAMS = { status: 'approval' };

/**
 * GTM quotations with more than 10% off, waiting for approval. The server pages 25 at
 * a time (keyset cursor) and decides who may approve; `adminDecides` only shows the
 * buttons to an admin, who may decide any waiting request — the server checks again.
 */
export default function DiscountApprovalsList({ adminDecides = false }: { adminDecides?: boolean }) {
  const queryClient = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: staffKeys.quotationList(PARAMS),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ ...PARAMS, ...(pageParam ? { cursor: pageParam } : {}) });
      return apiClient.get<QuotationPage>(`/staff/sales/quotations?${qs}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.quotations ?? []) ?? [];
  return (
    <div className="space-y-3">
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load the requests.')}</p>}
      {!q.isPending && !q.isError && rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">No discount requests waiting.</p>
      )}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold text-gray-900">{r.number} · {r.customer.name}</p>
              <p className="text-xs text-gray-500">{r.salesPerson}</p>
            </div>
            <ul className="divide-y divide-gray-100 text-sm">
              {r.items.map((l, i) => (
                <li key={i} className="flex justify-between gap-3 py-1.5">
                  <span className="min-w-0 text-gray-800">
                    <ProductLink product={l.product} variantId={l.variantId}>{l.variantLabel ? `${l.name} — ${l.variantLabel}` : l.name}</ProductLink>
                    <span className="ml-1 text-xs text-gray-500">
                      {l.quantity} × {rupees(l.price)}{l.listPrice ? <span className="ml-1 line-through">{rupees(l.listPrice)}</span> : null}
                    </span>
                  </span>
                  <span className="shrink-0 font-medium">{rupees(l.price * l.quantity)}</span>
                </li>
              ))}
            </ul>
            <QuoteDiscountSummary subtotal={r.subtotal} discount={r.discount} total={r.totalAmount} />
            {/* An admin may decide on any waiting request; the server checks again. */}
            <DiscountApprovalPanel quote={adminDecides ? { ...r, approval: r.approval && { ...r.approval, canDecide: true } } : r}
              onChanged={() => queryClient.invalidateQueries({ queryKey: staffKeys.quotations() })} />
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="w-full rounded-lg border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
