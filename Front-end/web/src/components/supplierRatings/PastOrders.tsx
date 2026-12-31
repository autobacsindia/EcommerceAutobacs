'use client';

import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ChevronDown, Loader2 } from 'lucide-react';
import { ListClear, ListDateRange, ListSearch, ListSelect } from '@/components/panel/ListControls';
import { errorMessage } from '@/components/payments/api';
import { supplierKeys } from '@/components/payments/suppliers';
import EntityLink from '@/components/ui/EntityLink';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { useListParams } from '@/lib/hooks/useListParams';
import { formatDateIST } from '@/lib/datetime';
import EntryCard from './EntryCard';
import FeedbackForm from './FeedbackForm';
import { getPastOrder, giveFeedback, listPastOrders, ratingKeys, type PastOrder } from './api';

const VIEWS = [
  { value: 'waiting', label: 'Waiting for feedback' },
  { value: 'done', label: 'Feedback given' },
  { value: 'unlinked', label: 'Supplier not in list' },
  { value: 'all', label: 'All orders' },
];
const EMPTY: Record<string, string> = {
  waiting: 'No finished order is waiting for feedback.',
  done: 'No feedback given yet.',
  unlinked: 'Every supplier on past orders is in the supplier list.',
  all: 'No past orders with a supplier.',
};
const statusText = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

export default function PastOrders({ onSupplier }: { onSupplier: (id: string) => void }) {
  const { values: v, set, clear } = useListParams({ view: 'waiting', q: '', from: '', to: '' });
  const view = VIEWS.some((x) => x.value === v.view) ? v.view : 'waiting';
  const params: Record<string, string> = { view, ...(v.q ? { q: v.q } : {}), ...(v.from ? { from: v.from } : {}), ...(v.to ? { to: v.to } : {}) };
  const filtered = !!(v.q || v.from || v.to);
  const query = useInfiniteQuery({
    queryKey: ratingKeys.orders(params),
    queryFn: ({ pageParam }) => listPastOrders(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.pages.flatMap((p) => p.orders) ?? [];
  return (
    <div className="space-y-4">
      <div role="search" aria-label="Filter past orders" className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <ListSelect label="Show" value={view} onChange={(x) => set({ view: x })} options={VIEWS} />
        <ListSearch value={v.q} onChange={(q) => set({ q })} label="Search by order number" placeholder="Order number, e.g. 4F2A9C1B" />
        <ListDateRange label="Order date" from={v.from} to={v.to} onChange={(from, to) => set({ from, to })} />
        {filtered && <ListClear onClear={() => clear(['view'])} />}
      </div>
      {view === 'unlinked' && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          These names were typed on the order and are not in the supplier list, so they cannot be rated yet. Add the supplier in <strong>Suppliers</strong> with exactly this name, and the order moves to &ldquo;Waiting for feedback&rdquo;.
        </p>
      )}
      {query.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {query.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(query.error, 'Could not load past orders.')}</p>}
      {query.isSuccess && !rows.length && !query.hasNextPage && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">{filtered ? 'No order matches. Clear the filters or try another number.' : EMPTY[view]}</p>
      )}
      <ul className={`space-y-3 ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
        {rows.map((o) => <OrderRow key={o.id} o={o} onSupplier={onSupplier} />)}
      </ul>
      {query.hasNextPage && (
        <button type="button" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {query.isFetchingNextPage ? 'Loading…' : 'Look at older orders'}
        </button>
      )}
    </div>
  );
}

function OrderRow({ o, onSupplier }: { o: PastOrder; onSupplier: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({ queryKey: ratingKeys.order(o.id), queryFn: () => getPastOrder(o.id), enabled: open });
  // Once opened, the fresher answer: the line changes to "rated" as soon as feedback is saved.
  const suppliers = detail.data?.order.suppliers ?? o.suppliers;
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="text-sm text-gray-600"><EntityLink type="order" id={o.id} value={o.orderNumber} label="Order number" linkClassName="font-semibold" /> · {formatDateIST(o.date)} · {statusText(o.status)}</p>
          <ul className="space-y-0.5 text-sm">
            {suppliers.map((s) => (
              <li key={s.supplierId}>
                <span className="font-medium text-gray-900">{s.name}</span>
                <span className="text-gray-600"> · {s.items.map((i) => i.what || i.name).join(', ')} · </span>
                {s.feedback
                  ? <span className="text-emerald-700">rated {s.feedback.score.toFixed(1)} by {s.feedback.byName}</span>
                  : <span className="text-amber-800">{s.ready ? 'waiting for feedback' : 'not finished yet'}</span>}
              </li>
            ))}
            {o.unlinked.map((u) => <li key={u.name} className="text-gray-600"><span className="font-medium">{u.name}</span> · {u.items.map((i) => i.what || i.name).join(', ')} · not in the supplier list</li>)}
          </ul>
        </div>
        {o.suppliers.length > 0 && (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            {open ? 'Close' : 'Open'} <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        )}
      </div>
      {open && <OrderFeedback query={detail} onSupplier={onSupplier} />}
    </li>
  );
}

/** Each supplier on the order, with what we bought, how it ended, and the form or the saved entry. */
function OrderFeedback({ query, onSupplier }: { query: UseQueryResult<Awaited<ReturnType<typeof getPastOrder>>>; onSupplier: (id: string) => void }) {
  const qc = useQueryClient();
  if (query.isPending) return <p className="mt-3 text-sm text-gray-500">Loading…</p>;
  if (query.isError) return <p role="alert" className="mt-3 text-sm text-red-700">{errorMessage(query.error, 'Could not load this order.')}</p>;
  const { order, options } = query.data;
  return (
    <div className="mt-4 space-y-5 border-t border-gray-100 pt-4">
      {order.suppliers.map((s) => (
        <section key={s.supplierId} aria-label={s.name} className="space-y-2">
          <h3 className="font-semibold text-gray-900">{s.name} <button type="button" onClick={() => onSupplier(s.supplierId)} className="ml-1 text-sm font-normal text-blue-700 hover:underline">See their history</button></h3>
          <ul className="list-inside list-disc text-sm text-gray-700">
            {s.items.map((i, n) => (
              <li key={`${i.itemId}:${n}`}>{[i.name, i.what].filter(Boolean).join(': ')}. {i.outcome}.{!!i.returnReasons?.length && <span className="font-medium text-red-700"> Return reason: {i.returnReasons.join(', ')}.</span>}</li>
            ))}
          </ul>
          {s.feedback && <EntryCard entry={s.feedback} options={options} />}
          {s.can.give && (
            <FeedbackForm supplierName={s.name} options={options} onSave={async (body) => {
              const { entry } = await giveFeedback(order.id, s.supplierId, body);
              showActionMessage({ id: `supplier-feedback:${entry.id}`, title: `Feedback saved for ${s.name}`, detail: `Order ${order.orderNumber}, ${entry.score.toFixed(1)} out of 5. Suppliers and customers never see it.` });
              // The open order first, so the saved entry takes the form's place; the list keeps the row until it is reloaded.
              await qc.invalidateQueries({ queryKey: ratingKeys.order(order.id) });
              await Promise.all([[...ratingKeys.all, 'suppliers'], ratingKeys.supplier(s.supplierId), supplierKeys.all].map((queryKey) => qc.invalidateQueries({ queryKey })));
            }} />
          )}
          {!s.feedback && !s.can.give && <p className="text-sm text-gray-500">{s.ready ? 'Waiting for Procurement’s feedback.' : 'Feedback opens when this is delivered, returned or cancelled.'}</p>}
        </section>
      ))}
    </div>
  );
}
