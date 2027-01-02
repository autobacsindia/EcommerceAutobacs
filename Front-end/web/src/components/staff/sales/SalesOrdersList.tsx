'use client';

import { Suspense, useContext, useState } from 'react';
import AuthContext from '@/context/AuthContext';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { showActionMessage } from '@/components/ui/ActionMessage';
import Link from 'next/link';
import { ChevronDown, FileText, Loader2, RefreshCw, UserPlus } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { RowAmount } from '@/components/payments/extras/OrderCollection';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import HoldControl from './HoldControl';
import EditOrderButton from './EditOrderButton';
import ProductLink from '@/components/staff/ProductLink';
import PaymentLinkCard from './PaymentLinkCard';
import BankTransferForm from './BankTransferForm';
import PayLaterBadge from '@/components/payments/payLater/PayLaterBadge';
import PayLaterLinkButton from '@/components/payments/payLater/PayLaterLinkButton';
import SalesTypeBadge from './SalesTypeBadge';
import { payLaterTone } from '@/components/payments/payLater/api';
import WorkOrderPanel from '@/components/staff/work/WorkOrderPanel';
import { STAGE_TONE } from '@/components/staff/work/types';
import OrderListFilters, { useOrderListParams } from '@/components/staff/OrderListFilters';
import { errorMessage, quotationHref, rupees, type SalesFilterOptions, type SalesOrder, type SalesOrderPage } from './types';
import InstallerMark from '@/components/installerRequests/InstallerMark';
import OrderInstallerCard from '@/components/installerRequests/OrderInstallerCard';
import LifeCycleCard from '@/components/lifeCycle/LifeCycleCard';
import OrderTypeTag from '@/components/orders/OrderTypeTag';
import PinButton from '@/components/staff/PinButton';
import OrderExportButton from '@/components/staff/OrderExportButton';
import CopyId from '@/components/ui/CopyId';
import { streetLines } from '@/lib/deliveryAddress';

type Mode = 'sales' | 'paid';
/** Which half of the paid list to show: still being worked, or handed over. */
type Stage = 'processing' | 'delivered';

/** One status pill per row, in words the team uses. */
function statusOf(o: SalesOrder): { text: string; cls: string } {
  // Paid orders in the team workflow say where they are (stock check, shipped…).
  // Coloured like the stage itself (the same palette as inside the order).
  if (o.paymentStatus !== 'pending' && o.workflowSummary) {
    if (o.workflowStage) return { text: o.workflowSummary, cls: STAGE_TONE[o.workflowStage] };
    const done = /Delivered/.test(o.workflowSummary);
    return { text: o.workflowSummary, cls: done ? 'bg-green-100 text-green-800' : 'bg-sky-100 text-sky-800' };
  }
  // Shipped before payment (admin-approved): the money is the news, not the stage.
  if (o.payLater?.due) return { text: o.payLater.label, cls: payLaterTone(o.payLater.label) };
  if (o.paymentStatus === 'paid') {
    const after: Record<string, string> = { shipped: 'Paid · shipped', delivered: 'Paid · delivered', cancelled: 'Paid · cancelled' };
    return { text: after[o.status] || 'Paid', cls: 'bg-green-100 text-green-800' };
  }
  if (o.status === 'cancelled') return { text: 'Cancelled', cls: 'bg-gray-200 text-gray-700' };
  if (o.bankTransferPending) return { text: 'Bank transfer · accounts checking', cls: 'bg-amber-100 text-amber-800' };
  if (o.hold) {
    return o.hold.due
      ? { text: 'Follow up now', cls: 'bg-orange-100 text-orange-800' }
      : { text: `On hold · follow up ${formatDateIST(o.hold.until)}`, cls: 'bg-amber-100 text-amber-800' };
  }
  // Quotation-first order: paid through payment requests (possibly in parts).
  if (o.paymentFlow === 'parts') {
    const p = o.payment;
    if (p && p.amountPaid > 0) return { text: `${rupees(p.amountPaid)} of ${rupees(o.totalAmount)} received`, cls: 'bg-amber-100 text-amber-800' };
    if (p && p.parts.some((x) => x.status === 'pending')) return { text: 'Waiting for payment', cls: 'bg-amber-100 text-amber-800' };
    return { text: 'Payment not requested yet', cls: 'bg-sky-100 text-sky-800' };
  }
  if (o.linkState === 'active') return { text: 'Waiting for payment', cls: 'bg-amber-100 text-amber-800' };
  return { text: 'Link expired', cls: 'bg-red-100 text-red-800' };
}

/**
 * B2B / B2C on every row. GTM orders carry the full sales type (with its reason);
 * website orders carry just the type — both follow the same server rule.
 */
function BuyerTypeTag({ order }: { order: SalesOrder }) {
  const type = order.salesType?.type ?? order.buyerType;
  if (!type) return null;
  const label = order.salesType?.label ?? (type === 'b2b' ? 'B2B' : 'B2C');
  const title = order.salesType?.reason ?? (type === 'b2b' ? 'Business order (with GSTIN)' : 'Retail order');
  return (
    <span className={`ml-2 rounded-full px-2 py-0.5 align-middle text-[11px] font-bold ${type === 'b2b' ? 'bg-indigo-100 text-indigo-800' : 'bg-teal-100 text-teal-800'}`}
      title={title}>{label}</span>
  );
}

/**
 * Orders shipped before payment are on these teams' lists too, marked "not paid":
 * Accounts and the GTM head follow the money, Procurement and Operations the parcel. The server applies the same rule (utils/teamOrderPayment.js).
 */
function useSeesPayLater(): boolean {
  const user = useContext(AuthContext)?.user;
  return user?.role === 'admin'
    || (user?.role === 'staff' && (['accounts', 'procurement', 'operations'].includes(user.staff?.team ?? '') || (user.staff?.team === 'sales' && !!user.staff.isHead)));
}

function OrderRow({ order, mode, showSeller }: { order: SalesOrder; mode: Mode; showSeller: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const status = statusOf(order);
  const unpaid = order.paymentStatus !== 'paid' && order.status === 'awaiting_payment';
  const discounted = order.items.some((i) => i.listPrice);

  const done = () => queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
  const relink = useMutation({
    mutationFn: () => apiClient.post(`/staff/sales/orders/${order.id}/payment-link`, {}),
    onSuccess: () => {
      showActionMessage({
        id: `sales-order:${order.id}`, title: `New payment link ready for ${order.orderNumber}`,
        detail: `${order.customer.name}, ${rupees(order.totalAmount)}. Razorpay sends it to the customer’s phone or email, if the order has one.`,
        next: 'you can also share the link yourself. The order is unpaid until the customer pays.',
      });
      setError(''); done();
    },
    onError: (e) => setError(errorMessage(e, 'Could not create a new link.')),
  });
  const cancel = useMutation({
    mutationFn: () => apiClient.post(`/staff/sales/orders/${order.id}/cancel`, {}),
    onSuccess: () => {
      showActionMessage({
        id: `sales-order:${order.id}`, title: `Order ${order.orderNumber} cancelled`,
        detail: `${order.customer.name}, ${rupees(order.totalAmount)}. Its waiting payment links no longer work.`,
      });
      setError(''); done();
    },
    onError: (e) => setError(errorMessage(e, 'Could not cancel the order.')),
  });
  const busy = relink.isPending || cancel.isPending;

  const a = order.shippingAddress;
  return (
    <li className={`rounded-xl border bg-white ${order.pinned ? 'border-amber-300' : 'border-gray-200'}`}>
      <div className="flex items-start">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 p-4 text-left"
      >
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          <p className="text-sm font-semibold text-gray-900">
            {order.customer.name} <span className="font-normal text-gray-500">· {order.orderNumber}</span>
            <OrderTypeTag type="purchase" className="ml-2 align-middle" />
            <BuyerTypeTag order={order} />
          </p>
          {order.gstNumber && (
            <p className="text-xs text-gray-700">
              GSTIN <span className="font-mono font-medium break-all">{order.gstNumber}</span>
            </p>
          )}
          <p className="text-xs text-gray-500">
            {/* The paid date is the date of the sale (and what the list sorts by). */}
            {order.paidAt ? `Paid ${formatDateTimeIST(order.paidAt)}` : `Created ${formatDateTimeIST(order.createdAt)}`}
            {showSeller ? (order.salesPerson ? ` · by ${order.salesPerson}` : order.source === 'website' ? ' · Website order' : '') : ''}
            {` · ${order.items.length} item${order.items.length === 1 ? '' : 's'}`}
          </p>
        </div>
        <span className="flex flex-wrap items-center gap-1">
          {/* On the paid list an unpaid order says so, and still says where it is up to. */}
          {mode === 'paid' && order.payLater?.due && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">Pay later · not paid</span>}
          {mode === 'paid' && order.payLater?.due && order.workflowSummary && order.workflowStage
            ? <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STAGE_TONE[order.workflowStage]}`}>{order.workflowSummary}</span>
            : <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${status.cls}`}>{status.text}</span>}
          <InstallerMark status={order.installer} />
        </span>
        <RowAmount totalAmount={order.totalAmount} extras={order.extras} className="ml-auto sm:ml-0 sm:w-28" />
        <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {/* Beside the pin, not inside the row's button (a button cannot hold a button). */}
      <div className="mr-3 mt-3 flex items-center gap-1">
        {mode === 'sales' && <EditOrderButton orderId={order.id} orderNumber={order.orderNumber} />}
        <CopyId value={order.orderNumber} label="Order number" />
        <PinButton orderId={order.id} pinned={!!order.pinned} />
      </div>
      </div>

      {open && order.salesType && (
        <div className="border-t border-gray-100 px-4 py-3"><SalesTypeBadge info={order.salesType} detail /></div>
      )}

      {open && mode === 'paid' && order.payLater && (
        // When the money is due, or that it came in after dispatch.
        <div className="border-t border-gray-100 px-4 py-3"><PayLaterBadge state={order.payLater} detail /></div>
      )}

      {open && mode === 'sales' && order.payLater?.due && (
        // Shipped before payment: the link to share again, and "customer paid by bank transfer".
        <div className="space-y-3 border-t border-amber-100 bg-amber-50/40 p-4">
          <PayLaterBadge state={order.payLater} detail />
          {order.payLater.payUrl && (
            <PaymentLinkCard
              url={order.payLater.payUrl}
              orderNumber={order.orderNumber}
              amount={order.totalAmount}
              customerName={order.customer.name}
              customerPhone={order.customer.phone}
              expiresAt={order.payLater.payUrlExpiresAt}
            />
          )}
          {!order.payLater.dispatchedAt && <p className="text-xs text-gray-600">Nothing is sent to the customer by itself. You can make a payment link here after the parcel is sent.</p>}
          <PayLaterLinkButton orderId={order.id} state={order.payLater} bankTransferPending={!!order.bankTransferPending} onDone={done} />
          {order.bankTransferPending
            ? <p className="text-xs text-blue-800">A bank transfer is waiting for accounts to check.</p>
            : <BankTransferForm order={order} onDone={done} />}
        </div>
      )}

      {open && !unpaid && order.status !== 'cancelled' && (
        // Paid: the shared team view (items, stock, parcels + supplier photos, refunds, history).
        <div className="border-t border-gray-100 p-4"><WorkOrderPanel orderId={order.id} /></div>
      )}

      {open && (unpaid || order.status === 'cancelled') && (
        <div className="space-y-4 border-t border-gray-100 p-4">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-gray-100">
              {order.items.map((i, idx) => (
                <tr key={idx}>
                  <td className="py-2 pr-2 text-gray-800">
                    <ProductLink product={i.productId} variantId={i.variantId}>{i.name}{i.variantLabel ? ` — ${i.variantLabel}` : ''}</ProductLink>{' '}
                    <span className="text-gray-500">× {i.quantity}</span>
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {i.listPrice && <span className="mr-2 text-xs text-gray-400 line-through">{rupees(i.listPrice)}</span>}
                    <span className="text-gray-900">{rupees(i.price)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {discounted && <p className="text-xs font-medium text-green-700">Sold at an offer price</p>}

          <div className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Customer</p>
              <p className="text-gray-900">{order.customer.name}</p>
              <p className="text-gray-700">{order.customer.phone}</p>
              {order.customer.alternatePhone && <p className="text-gray-700">Alt: {order.customer.alternatePhone}</p>}
              <p className="break-all text-gray-700">{order.customer.email}</p>
            </div>
            {a && (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Deliver to</p>
                <p className="text-gray-700">
                  {streetLines(a).join(', ')}<br />
                  {[a.city, a.state, a.postalCode].filter(Boolean).join(', ')}
                </p>
              </div>
            )}
            {order.razorpayPaymentId && (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Payment</p>
                <p className="font-mono text-xs text-gray-800">{order.razorpayPaymentId}</p>
                {order.paymentMethod && <p className="text-gray-700 capitalize">{order.paymentMethod}</p>}
              </div>
            )}
            {order.salesPerson && (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Sold by</p>
                <p className="text-gray-700">{order.salesPerson}</p>
              </div>
            )}
          </div>

          <LifeCycleCard orderId={order.id} />
          <OrderInstallerCard orderId={order.id} />

          {mode === 'sales' && order.paymentFlow === 'parts' && (
            <Link href={`/team/sales/orders/${order.id}`}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              {unpaid ? 'Request & manage payment →' : 'Payment details →'}
            </Link>
          )}

          {mode === 'sales' && unpaid && order.paymentFlow !== 'parts' && order.linkState === 'active' && order.paymentLinkUrl && (
            <div className="rounded-lg bg-gray-50 p-4">
              <PaymentLinkCard
                url={order.paymentLinkUrl}
                orderNumber={order.orderNumber}
                amount={order.totalAmount}
                customerName={order.customer.name}
                customerPhone={order.customer.phone}
                expiresAt={order.paymentLinkExpiresAt}
              />
            </div>
          )}

          {/* Older single-link orders keep their own controls; parts orders use the payment page. */}
          {mode === 'sales' && unpaid && order.paymentFlow !== 'parts' && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const msg = order.linkState === 'active'
                    ? 'Send a new link? The current link and QR will stop working.'
                    : 'Create a new payment link for this order?';
                  if (window.confirm(msg)) relink.mutate();
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {relink.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} New payment link
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Cancel order ${order.orderNumber}? The customer will no longer be able to pay for it.`)) cancel.mutate();
                }}
                className="rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {cancel.isPending ? 'Cancelling…' : 'Cancel order'}
              </button>
            </div>
          )}
          {mode === 'sales' && unpaid && !order.bankTransferPending && (
            <HoldControl base={`/staff/sales/orders/${encodeURIComponent(order.id)}`} hold={order.hold} what="order" name={order.orderNumber} onDone={done} />
          )}
          {mode === 'sales' && (
            <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-3">
              {order.status !== 'cancelled' && (
                <a
                  href={quotationHref(order.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50"
                >
                  <FileText className="h-4 w-4 text-emerald-700" /> Quotation PDF
                </a>
              )}
              <Link
                href={`/team/sales/new?from=${encodeURIComponent(order.id)}`}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50"
              >
                <UserPlus className="h-4 w-4 text-emerald-700" /> New quotation for this customer
              </Link>
            </div>
          )}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        </div>
      )}
    </li>
  );
}

/**
 * Sales-panel orders. `sales`: the member's own (or, for the head, the team's).
 * `paid`: every paid sales order, for Accounts / Procurement. The tab, search,
 * filters and sort live in the page address (read with useSearchParams, hence
 * the Suspense).
 */
export default function SalesOrdersList({ mode, stage }: { mode: Mode; stage?: Stage }) {
  return <Suspense fallback={null}><OrdersList mode={mode} stage={stage} /></Suspense>;
}

function OrdersList({ mode, stage }: { mode: Mode; stage?: Stage }) {
  const seesPayLater = useSeesPayLater() && mode === 'paid';
  const list = useOrderListParams(mode, { showPayment: seesPayLater });
  const { v, set, params, filtered } = list;
  // The seller's list is split into active orders and those "On hold — customer thinking".
  const view = v.view as 'active' | 'on_hold';
  const query: Record<string, string> = mode === 'paid' ? { ...(stage ? { stage } : {}), ...(seesPayLater ? { payment: 'all' } : {}), ...params } : params;
  const q = useInfiniteQuery({
    queryKey: mode === 'paid' ? staffKeys.paidOrders(stage, seesPayLater ? { payment: 'all', ...params } : params) : staffKeys.salesOrderList(params),
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ ...query, ...(pageParam ? { cursor: pageParam } : {}) });
      return apiClient.get<SalesOrderPage>(`${mode === 'paid' ? '/staff/orders/paid' : '/staff/sales/orders'}${qs.toString() ? `?${qs}` : ''}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    // Payments land from the customer's phone — keep the list fresh while open.
    refetchInterval: 30_000,
  });
  // The "Salesman" choices: the GTM head's own list only (the server sends none to a seller).
  const choices = useQuery({
    queryKey: staffKeys.salesFilterOptions(),
    queryFn: () => apiClient.get<SalesFilterOptions>('/staff/sales/filter-options'),
    staleTime: 5 * 60_000,
    enabled: mode === 'sales',
  });

  const orders = q.data?.pages.flatMap((p) => p.orders) ?? [];
  const summary = q.data?.pages[0]?.summary;
  const showSeller = mode === 'paid' || q.data?.pages[0]?.scope === 'team';

  const tabs = mode !== 'paid' && (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Which orders">
      {([['active', 'Active'], ['on_hold', 'On hold']] as const).map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => set({ view: key })}
          className={`rounded-full px-3 py-1 text-sm font-medium ${view === key ? 'bg-blue-600 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
          {label}
        </button>
      ))}
    </div>
  );
  const bar = (
    <OrderListFilters list={list} summary={summary} sellers={choices.data?.sellers}>
      <button type="button" onClick={() => q.refetch()} disabled={q.isFetching}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50">
        <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? 'animate-spin' : ''}`} /> Refresh
      </button>
      {/* The server decides which orders this person's export holds — the same ones this list shows. */}
      <OrderExportButton list={mode === 'paid' ? { params: query, filtered } : undefined} />
    </OrderListFilters>
  );

  let body;
  if (q.isPending) {
    body = <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading orders…</p>;
  } else if (q.isError) {
    body = <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load orders.')}</p>;
  } else if (orders.length === 0) {
    body = (
      <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
        {filtered ? 'No orders match — try fewer words or clear the filters.' : mode !== 'paid'
          ? (view === 'on_hold'
            ? 'Nothing on hold. Use “On hold – customer thinking” on an unpaid order when a customer needs time.'
            : 'No orders yet. Orders appear here when a client accepts a quotation.')
          : stage === 'delivered'
            ? 'No delivered orders yet. An order moves here once every parcel has been delivered.'
            : stage === 'processing'
              ? 'Nothing in progress. Paid orders appear here until they are delivered.'
              : 'No paid orders yet.'}
      </p>
    );
  } else {
    body = (
      <>
        <ul className={`space-y-3 ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
          {orders.map((o) => <OrderRow key={o.id} order={o} mode={mode} showSeller={showSeller} />)}
        </ul>
        {q.hasNextPage && (
          <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
            className="w-full rounded-lg border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
          </button>
        )}
      </>
    );
  }

  return <div className="space-y-3">{tabs}{bar}{body}</div>;
}
