'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import OrderListFilters, { useOrderListParams } from '@/components/staff/OrderListFilters';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, Loader2, RefreshCw, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import PinButton from '@/components/staff/PinButton';
import ProductLink from '@/components/staff/ProductLink';
import CopyId from '@/components/ui/CopyId';
import { errorMessage } from '@/components/staff/sales/types';
import WorkOrderPanel from './WorkOrderPanel';
import { STAGE_TONE, type WorkQueue, type WorkRow } from './types';
import { EtaRowBadge } from './ParcelEta';
import InstallerMark from '@/components/installerRequests/InstallerMark';
import { dayText } from '@/components/installerRequests/api';
import OrderTypeTag from '@/components/orders/OrderTypeTag';
import { RowAmount } from '@/components/payments/extras/OrderCollection';

type Page = { success: boolean; orders: WorkRow[]; nextCursor: string | null };

const EMPTY: Record<WorkQueue, string> = {
  procurement: 'Nothing to check or ship right now.',
  decisions: 'No out-of-stock items waiting for a customer\'s answer.',
  refunds: 'No refunds waiting for approval.',
  deliveries: 'No parcels in transit.',
};

function Row({ order }: { order: WorkRow }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`rounded-xl border bg-white ${order.pinned ? 'border-amber-300' : 'border-gray-200'}`}>
      <div className="flex items-start">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 p-4 text-left">
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <p className="text-sm font-semibold text-gray-900">
            {order.customer.name || 'Customer'} <span className="font-normal text-gray-500">· {order.orderNumber}</span>
            <OrderTypeTag type="purchase" className="ml-2 align-middle" />
          </p>
          <p className="text-xs text-gray-500">
            {order.preOrder && !order.preOrder.balancePaid ? 'Token paid' : 'Paid'} {formatDateTimeIST(order.paidAt || order.enteredAt || order.createdAt)} · {order.soldBy}{order.city ? ` · ${order.city}` : ''}
          </p>
          <p className="mt-1 truncate text-xs text-gray-600">
            {order.lines.map((l, n) => (
              <span key={n}>
                {n > 0 && ', '}
                <ProductLink product={l.productId} variantId={l.variantId}>{`${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ''}`}</ProductLink>
                {` × ${l.quantity}`}
              </span>
            ))}
          </p>
        </div>
        {order.summary && (
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${order.summaryStage ? STAGE_TONE[order.summaryStage] : 'bg-amber-50 text-amber-800'}`}>
            {order.summary}
          </span>
        )}
        <InstallerMark status={order.installer} />
        {order.handoverDate && <span className="whitespace-nowrap rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">Handover {dayText(order.handoverDate)}</span>}
        <EtaRowBadge eta={order.eta} />
        <RowAmount totalAmount={order.totalAmount} extras={order.extras} className="ml-auto sm:ml-0 sm:w-28" />
        <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {/* Beside the pin, not inside the row's button (a button cannot hold a button). */}
      <div className="mr-3 mt-3 flex items-center gap-1">
        <CopyId value={order.orderNumber} label="Order number" />
        <PinButton orderId={order.id} pinned={!!order.pinned} />
      </div>
      </div>
      {open && <div className="border-t border-gray-100 p-4"><WorkOrderPanel orderId={order.id} /></div>}
    </li>
  );
}

/** A Mongo id from `?order=` (anything else is ignored, never sent to the API). */
const ORDER_ID = /^[a-f0-9]{24}$/i;

/**
 * The order an alert pointed at (`?order=<id>` — hot soup, a panel pop-up, a
 * phone notification), open on top with its buttons. It may sit on a later page
 * of the list, or be hidden by a filter, so it is never left to the list to show.
 * The API still decides whether this person may see it and what they may do.
 */
function FocusedOrder({ orderId }: { orderId: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const rest = new URLSearchParams(params.toString());
  rest.delete('order');
  const close = rest.toString() ? `${pathname}?${rest}` : pathname;
  return (
    <section aria-label="Order from your alert" className="rounded-xl border-2 border-amber-300 bg-white">
      <div className="flex items-center justify-between border-b border-amber-100 bg-amber-50 px-4 py-2">
        <p className="text-sm font-semibold text-amber-900">The order from your alert</p>
        <Link href={close} replace scroll={false} aria-label="Close this order"
          className="rounded-lg p-1 text-amber-800 hover:bg-amber-100"><X className="h-4 w-4" aria-hidden /></Link>
      </div>
      <div className="p-4"><WorkOrderPanel orderId={orderId} /></div>
    </section>
  );
}

/**
 * One team's work list, newest first. The search, filters and sort live in the
 * page address (read with useSearchParams, hence the Suspense).
 */
export default function WorkQueueList({ queue }: { queue: WorkQueue }) {
  return <Suspense fallback={null}><QueueList queue={queue} /></Suspense>;
}

function QueueList({ queue }: { queue: WorkQueue }) {
  const list = useOrderListParams('work', { showEta: queue === 'deliveries' });
  const asked = useSearchParams().get('order') ?? '';
  const focusId = ORDER_ID.test(asked) ? asked : '';
  const { params, filtered } = list;
  const q = useInfiniteQuery({
    queryKey: staffKeys.workQueue(queue, params),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ queue, ...params, ...(pageParam ? { cursor: pageParam } : {}) });
      return apiClient.get<Page>(`/staff/work?${qs}`);
    },
    // Keep the old list on screen while a new search loads (no flash of "Loading…").
    placeholderData: keepPreviousData,
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: 60_000,
  });
  // The focused order is shown once, on top — not again further down with a second set of buttons.
  const all = q.data?.pages.flatMap((p) => p.orders) ?? [];
  const orders = all.filter((o) => o.id !== focusId);
  const focused = focusId ? <FocusedOrder key={focusId} orderId={focusId} /> : null;

  const bar = (
    <OrderListFilters list={list} shown={q.isSuccess ? { count: orders.length, more: q.hasNextPage } : undefined}>
      <button type="button" onClick={() => q.refetch()} disabled={q.isFetching}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50">
        <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? 'animate-spin' : ''}`} /> Refresh
      </button>
    </OrderListFilters>
  );
  if (q.isPending) return <div className="space-y-3">{focused}{bar}<p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p></div>;
  if (q.isError) return <div className="space-y-3">{focused}{bar}<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load the list.')}</p></div>;

  return (
    <div className="space-y-3">
      {focused}
      {bar}
      {orders.length === 0 ? (all.length > 0 ? null : (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
          {filtered ? 'No orders match — try fewer words or clear the filters.' : EMPTY[queue]}
        </p>
      )) : (
        <ul className={`space-y-3 ${q.isPlaceholderData ? 'opacity-60' : ''}`}>{orders.map((o) => <Row key={o.id} order={o} />)}</ul>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="w-full rounded-lg border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
