'use client';

import PanelOrderRating from '@/components/orderRating/PanelOrderRating';
import { getAdminNextStatuses } from '@/lib/adminOrderStatus';
import ProductLink from '@/components/staff/ProductLink';
import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import apiClient from '@/lib/api';
import ReviewLinkButton from '@/components/admin/ReviewLinkButton';
import toast from 'react-hot-toast';
import OfflineRefundDialog, { type OfflineRefundSubmission } from '@/components/admin/OfflineRefundDialog';
import { offlineMethodLabel, promptRevertReason } from '@/lib/offlineRefund';
import { ArrowLeft, Package, MapPin, CreditCard, Truck, Download, Building2, FileText } from 'lucide-react';
import CopyId from '@/components/ui/CopyId';
import { CUSTOMER_NOTIFIED_STATUSES, API_ENDPOINTS, cancellationReasonLabel } from '@/lib/constants';
import ConfirmStatusChangeModal, { ConfirmStatusPayload } from '@/components/orders/ConfirmStatusChangeModal';
import { updateOrderStatus } from '@/lib/orderStatusUpdate';
import { formatLongDateIST, formatLongDateTimeIST } from '@/lib/datetime';
import EmiPaymentNotice from '@/components/orders/EmiPaymentNotice';
import { buildOrderLines, variantDisplayName } from '@/lib/orderLines';
import OrderShipments from '@/components/admin/OrderShipments';
import OrderSellerCredit from '@/components/admin/OrderSellerCredit';
import OrderInstallerCard from '@/components/installerRequests/OrderInstallerCard';
import LifeCycleCard from '@/components/lifeCycle/LifeCycleCard';
import GstInvoiceCard from '@/components/orders/GstInvoiceCard';
import OrderWhatsAppStatus from '@/components/orders/OrderWhatsAppStatus';
import OrderCancellations from '@/components/admin/OrderCancellations';
import RefundAllPanel from '@/components/admin/RefundAllPanel';
import OrderTransfers from '@/components/admin/OrderTransfers';
import CheckRazorpayButton from '@/components/admin/CheckRazorpayButton';
import { cancelledQuantityForItem } from '@/lib/orderFulfilment';
import { outstandingParcels } from '@/lib/orderFulfilment';
import type { ShipmentSummary } from '@/lib/orderFulfilment';
import type { OrderPaymentSummary } from '@/lib/types';
import { GatewayOfferRows, PaymentStatusTag } from '@/components/orders/PaymentSummary';
import type { GatewayOffer } from '@/components/orders/PaymentSummary';
import { usePanel } from '@/lib/usePanel';
import { displayEmail } from '@/lib/internalEmail';
import AdminOrderJourney from '@/components/orders/AdminOrderJourney';
import OrderTypeTag from '@/components/orders/OrderTypeTag';
import OrderOverview, { OverviewExtraRows } from '@/components/admin/OrderOverview';
import OrderExtraCharges from '@/components/payments/extras/OrderExtraCharges';
import type { PriceUpdate } from '@/components/payments/extras/api';
import { AdminOrderPayments } from '@/components/payments/OrderSupplierBills';
import { LinkedSupplierCredit } from '@/components/payments/CreditLinks';
import AdminCustomerPaid from '@/components/payments/AdminCustomerPaid';
import OrderPayLater from '@/components/payments/payLater/OrderPayLater';
import EditOrderAddress from '@/components/admin/EditOrderAddress';
import OrderDeliveryFees, { type OrderDeliveryFeesSnapshot } from '@/components/orders/OrderDeliveryFees';
import { streetLines } from '@/lib/deliveryAddress';
import ProductChanges from '@/components/staff/work/ProductChanges';
import OrderPriceCorrections from '@/components/admin/OrderPriceCorrections';
import OrderNetSummary, { type OrderNet, type CorrectionPayout } from '@/components/orders/OrderNetSummary';

/** What the gateway holds — and so the most a refund can send back. */
const amountPaidOf = (o: { totalAmount: number; gatewayOffer?: GatewayOffer | null }) =>
  o.gatewayOffer?.discount ? o.gatewayOffer.amountPaid : o.totalAmount;

// Fulfillment only starts once the gateway confirms payment. Until then the
// order sits in awaiting_payment and the status control stays locked.
const AWAITING_PAYMENT = 'awaiting_payment';

interface OrderItem {
  /** Order-line id. Parcels reference these (`shipments[].lines[].itemId`). */
  _id: string;
  product: {
    _id: string;
    name: string;
    images: { url: string }[];
  };
  quantity: number;
  price: number;
  /** Name snapshotted at purchase; authoritative over the live product name. */
  name?: string;
  /**
   * Which model of a variable product this line is, snapshotted at purchase.
   * `null`/absent on a simple product and on every order placed before variants.
   *
   * Read the SNAPSHOT, never the live product's variants — an order is an immutable
   * record, and this is frequently the only thing distinguishing the line, because
   * `name` is the PARENT product's name and often lists every option at once
   * ("… Filter Cover (Amber / Black)"). Without it a packer cannot tell Amber from
   * Black and will ship the wrong one.
   */
  variantLabel?: string | null;
}

interface Order {
  _id: string;
  orderNumber: string;
  createdAt: string;
  status: string;
  paymentStatus?: string;
  /** Staff only: whose sale it is, and what is still owed (AdminCustomerPaid). */
  salesUser?: unknown;
  bankTransferPendingAt?: string | null;
  payLater?: { approvedAt?: string | null } | null;
  paymentParts?: Array<{ status?: string }> | null;
  items: OrderItem[];
  /**
   * Parcels. Already on the wire (GET /orders/:id returns the whole document), and
   * read here ONLY to size the "this delivers every parcel" warning. The Parcels panel
   * fetches its own authoritative copy from the fulfilment endpoint — this is not a
   * second source of truth for what is in a box.
   */
  shipments?: ShipmentSummary[];
  /**
   * Cancelled lines, read here ONLY to strike the item rows through. The Cancellations
   * panel fetches its own authoritative copy, including the refund records.
   */
  cancellations?: Array<{
    _id: string;
    lines?: Array<{ itemId: string; quantity: number }>;
  }>;
  shippingAddress: {
    fullName: string;
    phone: string;
    alternatePhone?: string;
    houseNumber?: string;
    addressLine1: string;
    addressLine2?: string;
    landmark?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  /**
   * Buyer identity. OPTIONAL and absent on ~1,500 legacy orders and on every
   * order placed before this shipped — treat a missing `buyer` as an individual
   * buyer and render nothing.
   */
  buyer?: {
    type?: 'individual' | 'enterprise';
    legalName?: string;
    gstin?: string;
    stateCode?: string;
    billingAddress?: {
      addressLine1?: string; addressLine2?: string; city?: string;
      state?: string; postalCode?: string; country?: string; phone?: string;
    };
  };
  /** Which terms version this buyer accepted, and when. Absent on legacy orders. */
  legalAcceptance?: {
    termsVersion?: string;
    privacyVersion?: string;
    track?: 'consumer' | 'enterprise';
    /** 'checkout' = the buyer ticked the box. 'offline_admin' = an admin keyed it in. 'shown' = a pre-order: shown before paying, no box. */
    channel?: 'checkout' | 'offline_admin' | 'shown';
    acceptedAt?: string;
  };
  /**
   * Spin-to-Win reward. Stored beside the order, never inside `items` — a ₹0 entry
   * in `items` would corrupt the invoice, the refund maths and every revenue report.
   * It is RENDERED as a line by `buildOrderLines`, which is a display concern only.
   */
  spinReward?: {
    /** SpinResult id — what PATCH /spin/admin/winners/:id/fulfil is keyed by. */
    result: string;
    name: string;
    sku: string | null;
    kind: string;
    imageUrl?: string | null;
    wonAt: string;
    fulfilledAt: string | null;
    voidedAt: string | null;
  } | null;
  /** Projected summary from GET /orders/:id — carries methodDetails/emiPlanLabel. */
  payment?: OrderPaymentSummary | string | null;
  subtotal: number;
  /** Server-derived from the order's snapshot: subtotal minus the GST inside it. */
  subtotalBeforeTax?: number;
  /**
   * Product price changes the customer paid outside the website (server-derived; the
   * order snapshot itself never changes). Lines and totals show the new price.
   */
  priceUpdate?: PriceUpdate | null;
  /** Server-computed: what the order came to after money sent back. Null when none. */
  net?: OrderNet | null;
  /** Staff-only raw corrections: read here only for how each one was paid. */
  priceCorrections?: Array<{ _id: string; payoutMethod?: string | null; payoutReference?: string | null }>;
  shippingCost: number;
  deliveryFees?: OrderDeliveryFeesSnapshot | null;
  tax: number;
  discount: number;
  totalAmount: number;
  /** A Razorpay offer at checkout: the customer paid (and can be refunded) less than totalAmount. */
  gatewayOffer?: GatewayOffer | null;
  /** An accepted GTM quotation's % discount (inside `discount`): who gave it and why. */
  salesDiscount?: { percent: number; amount: number; reason?: string; byName?: string; at?: string } | null;
  /** Admin only: may the delivery address still be corrected (nothing shipped yet)? */
  addressEditable?: boolean;
  /** Admin only: earlier address corrections, newest last. */
  addressChanges?: Array<{ at: string; byName?: string; reason?: string }>;
  trackingNumber?: string;
  carrier?: {
    name?: string;
    code?: string;
    trackingUrl?: string;
  };
  shippingSlip?: {
    url?: string;
    uploadedAt?: string;
  };
  estimatedDelivery?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  cancelledBy?: 'admin' | 'customer' | 'system';
  refundDetails?: {
    status?: string;
    amount?: number;
    transactionId?: string;
    processedAt?: string;
    failureReason?: string;
    /** `offline` = recorded as settled outside Razorpay; the only kind that can be reverted. */
    refundMethod?: string;
    offlineMethod?: string;
    offlineReference?: string;
    paidAt?: string;
    revertedAt?: string;
    revertReason?: string;
  };
  user: {
    _id: string;
    name: string;
    email: string;
  };
}

function AdminOrderDetailPageInner() {
  const { base: panelBase, isAdmin: canManage } = usePanel();
  const router = useRouter();
  const params = useParams();
  const orderId = params.id as string;
  
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);
  // Bumped after any cancellation/refund change so both money panels re-read together.
  const [refundsVersion, setRefundsVersion] = useState(0);
  const refreshRefunds = () => { setRefundsVersion((v) => v + 1); fetchOrder(); };
  const [offlineDialogOpen, setOfflineDialogOpen] = useState(false);
  // Prefilled from a failed gateway attempt when the error carried a Razorpay refund id,
  // so reconciling a dashboard refund does not mean copying the id across by hand.
  const [offlineReference, setOfflineReference] = useState('');
  const [packingReward, setPackingReward] = useState(false);
  const [editingAddress, setEditingAddress] = useState(false);
  // Set when the admin picks "Shipped": scrolls to the Parcels panel and opens its
  // create-parcel form, so they choose what goes in the box.
  const [openParcelForm, setOpenParcelForm] = useState(0);
  const parcelsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (orderId) {
      fetchOrder();
    }
  }, [orderId]);

  /*
    `?parcel=1` — the hand-off from the orders LIST, where picking "Shipped" on a
    multi-item order routes here instead of shipping everything in one box. Opening the
    create-parcel form is what makes that a continuation of the admin's click rather than
    a dead-end drop onto the order page.

    Waits for `order`, because the panel is not mounted until the order has loaded — a
    signal sent before then would be bumped on an unmounted component and silently lost.
    Gated on `handledParcelParam` so it fires exactly once: the effect re-runs on every
    refetch (`onChanged` → `fetchOrder`), and without the latch, creating one parcel
    would re-open the form for another.

    The param is then stripped with `replace` so a reload, or a Back into this entry,
    does not re-open the form — and so the URL stops advertising a one-shot instruction.
  */
  const searchParams = useSearchParams();
  const [handledParcelParam, setHandledParcelParam] = useState(false);
  useEffect(() => {
    if (handledParcelParam || !order) return;
    if (searchParams.get('parcel') !== '1') return;

    setHandledParcelParam(true);
    setOpenParcelForm((n) => n + 1);
    // Optional-called: scrollIntoView is absent in jsdom, and a missing scroll must
    // never break the form actually opening.
    parcelsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    router.replace(`${panelBase}/orders/${orderId}`, { scroll: false });
  }, [order, searchParams, handledParcelParam, orderId, router, panelBase]);

  const fetchOrder = async () => {
    try {
      setLoading(true);
      const response = await apiClient.get<{ order: Order }>(`/orders/${orderId}`);
      setOrder(response.order);
    } catch (err) {
      console.error('Failed to fetch order:', err);
      alert('Failed to load order details');
      router.push(`${panelBase}/orders`);
    } finally {
      setLoading(false);
    }
  };

  // Runs after the admin confirms in the modal. Throws on failure so the modal
  // shows the error inline; resolves (and closes the modal) on success.
  const confirmStatusChange = async ({ note, shipping }: ConfirmStatusPayload) => {
    if (!order || !pendingStatus) return;
    setUpdating(true);
    try {
      await updateOrderStatus(orderId, { status: pendingStatus, note, shipping });
      setPendingStatus(null);
      toast.success(`Order status updated to ${pendingStatus}`);
      // Refetch so tracking number, carrier link and slip surface in the panel.
      await fetchOrder();
    } finally {
      setUpdating(false);
    }
  };

  // Admin-triggered Razorpay refund for a cancelled, paid order. The backend calls the
  // Refund API; funds settle in ~5-7 days and the terminal state arrives via webhook, so
  // we refetch to reflect processing/completed.
  const handleProcessRefund = async () => {
    if (!order) return;
    if (!window.confirm(`Refund ₹${amountPaidOf(order).toFixed(2)} to ${order.user?.name || 'the customer'} via Razorpay? This cannot be undone.`)) {
      return;
    }
    setRefunding(true);
    try {
      const res = await apiClient.post<{ message?: string }>(API_ENDPOINTS.REFUND_PROCESS(orderId), {});
      toast.success(res.message || 'Refund initiated.');
      await fetchOrder();
    } catch (err: any) {
      /*
        The dead end this feature exists for: the payment was already refunded by hand in
        the Razorpay dashboard, which writes nothing back here. The gateway refuses, the
        order lands on `failed`, and the button becomes "Retry Refund" for ever. The
        backend flags that specific rejection, so open the offline dialog instead of
        leaving the admin with an error and no way forward.
      */
      if (err?.rawData?.offlineSettlementSuggested) {
        toast.error(err.message, { duration: 8000 });
        setOfflineReference(err.rawData.gatewayError?.match(/rfnd_[A-Za-z0-9]+/)?.[0] || '');
        setOfflineDialogOpen(true);
        await fetchOrder();
        return;
      }
      toast.error(err?.message || 'Failed to process refund.');
    } finally {
      setRefunding(false);
    }
  };

  /**
   * Record a refund that was settled outside Razorpay — cash/NEFT/UPI/cheque, or a
   * refund issued by hand in the dashboard. Nothing is sent to the gateway.
   *
   * Errors are rethrown so the dialog can show them inline and keep the form: the usual
   * failure is an amount or a reference that needs correcting, and losing the entry to
   * a toast would mean retyping it.
   */
  const handleMarkOffline = async (values: OfflineRefundSubmission) => {
    const res = await apiClient.post<{ message?: string; warnings?: string[] }>(
      API_ENDPOINTS.REFUND_PROCESS(orderId),
      { method: 'offline', ...values },
    );
    toast.success(res.message || 'Refund recorded.', { duration: res.warnings?.length ? 10000 : 4000 });
    await fetchOrder();
  };

  /**
   * Withdraw an offline refund record that was a mistake, putting the order back to
   * "refund due". The backend refuses outright for a refund that went through Razorpay.
   */
  const handleRevertRefund = async () => {
    if (!order) return;
    const reason = promptRevertReason(`order #${order.orderNumber || order._id}`);
    if (!reason) return;

    setRefunding(true);
    try {
      const res = await apiClient.post<{ message?: string }>(
        API_ENDPOINTS.REFUND_REVERT(orderId), { reason },
      );
      toast.success(res.message || 'Refund record withdrawn.');
      await fetchOrder();
    } catch (err: any) {
      toast.error(err?.message || 'Could not withdraw the refund record.', { duration: 8000 });
    } finally {
      setRefunding(false);
    }
  };

  /**
   * Mark the won goodie as physically in the parcel.
   *
   * Hits the same endpoint the fulfilment queue uses, so the SpinResult ledger stays
   * the single source of truth and the two screens can never disagree. The backend
   * claim is conditional on `fulfilledAt` being unset, so two admins clicking at once
   * record one fulfilment by one person rather than overwriting each other — we just
   * refetch and show whatever the server decided.
   */
  const handleMarkRewardPacked = async () => {
    if (!order?.spinReward?.result) return;
    setPackingReward(true);
    try {
      await apiClient.patch(API_ENDPOINTS.SPIN_WINNER_FULFIL(order.spinReward.result), {});
      toast.success('Goodie marked as packed.');
      await fetchOrder();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to mark the goodie packed.');
    } finally {
      setPackingReward(false);
    }
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      pending: 'bg-yellow-100 text-yellow-800',
      awaiting_payment: 'bg-yellow-100 text-yellow-800',
      returned: 'bg-orange-100 text-orange-800',
      confirmed: 'bg-sky-100 text-sky-800',
      processing: 'bg-indigo-100 text-indigo-800',
      shipped: 'bg-purple-100 text-purple-800',
      delivered: 'bg-green-100 text-green-800',
      cancelled: 'bg-red-100 text-red-800',
      refunded: 'bg-gray-100 text-gray-800',
    };
    return colors[status.toLowerCase()] || 'bg-gray-100 text-gray-800';
  };

  const getStatusLabel = (status: string) => {
    const labels: Record<string, string> = {
      pending: 'Pending',
      awaiting_payment: 'Waiting for payment',
      returned: 'Returned',
      confirmed: 'Confirmed',
      processing: 'Processing',
      shipped: 'Shipped',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
      refunded: 'Refunded',
    };
    return labels[status.toLowerCase()] || status;
  };

  if (loading) {
    return (
      <div className="p-8">
        <div className="flex items-center gap-4 mb-8">
          <button 
            onClick={() => router.back()}
            className="p-2 rounded-lg hover:bg-gray-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-3xl font-bold">Order Details</h1>
        </div>
        
        <div className="space-y-6">
          <div className="bg-white rounded-lg shadow p-6 animate-pulse">
            <div className="h-6 bg-gray-200 rounded w-1/4 mb-4"></div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="h-4 bg-gray-200 rounded"></div>
              <div className="h-4 bg-gray-200 rounded"></div>
              <div className="h-4 bg-gray-200 rounded"></div>
            </div>
          </div>
          
          <div className="bg-white rounded-lg shadow p-6 animate-pulse">
            <div className="h-6 bg-gray-200 rounded w-1/4 mb-4"></div>
            <div className="space-y-3">
              {[...Array(3)].map((_, i) => (
                <div key={i} className="flex items-center gap-4">
                  <div className="h-16 w-16 bg-gray-200 rounded"></div>
                  <div className="flex-1">
                    <div className="h-4 bg-gray-200 rounded w-3/4 mb-2"></div>
                    <div className="h-3 bg-gray-200 rounded w-1/2"></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="p-8">
        <div className="flex items-center gap-4 mb-8">
          <button 
            onClick={() => router.back()}
            className="p-2 rounded-lg hover:bg-gray-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-3xl font-bold">Order Details</h1>
        </div>
        
        <div className="bg-white rounded-lg shadow p-8 text-center">
          <p className="text-gray-500">Order not found</p>
        </div>
      </div>
    );
  }

  // Price changes paid outside the website (server-derived): lines and totals at the
  // new price. Without one, these are the order's own snapshot figures.
  const priceByLine = new Map((order.priceUpdate?.lines ?? []).map((l) => [l.lineId, l]));
  const subtotalNow = order.priceUpdate?.subtotalBeforeTax ?? order.subtotalBeforeTax;
  const taxNow = order.priceUpdate?.tax ?? order.tax;
  const totalNow = order.priceUpdate?.totalAmount ?? order.totalAmount;

  return (
    <div className="p-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-8">
        <button 
          onClick={() => router.back()}
          className="p-2 rounded-lg hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-3xl font-bold">Order Details</h1>
        <span className={`px-3 py-1 rounded-full text-sm font-medium ${getStatusColor(order.status)}`}>
          {getStatusLabel(order.status)}
        </span>
        <PaymentStatusTag paymentStatus={order.paymentStatus} tone="admin" />
        <OrderTypeTag type="purchase" />
        {/*
          Packing slip — the printable pick list, now including any won goodie as a
          tickable row. Lives here rather than inside the (removed) reward banner: the
          slip is worth printing for every order, and hanging its only link off the
          reward meant an order without one had no way to reach it at all.
        */}
        {canManage ? (
          <Link
            href={`${panelBase}/orders/${orderId}/packing-slip`}
            className="ml-auto flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium hover:bg-gray-50"
          >
            <Package className="h-4 w-4" />
            Packing slip
          </Link>
        ) : (
          // View-only reader (marketing): the warehouse slip is not theirs to print.
          <span className="ml-auto rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-600">View only</span>
        )}
        {['paid', 'refunded'].includes(order.paymentStatus || '') && (
          <a
            href={`/api/v1/orders/${orderId}/order-summary`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium hover:bg-gray-50"
          >
            <Download className="h-4 w-4" />
            Download order summary
          </a>
        )}
      </div>

      {canManage ? (
        <>
          {/* Money and every event, before anything else. Read-only. */}
          <OrderOverview orderId={orderId} />

          {/* The whole journey at a glance, above the detail: every stage, who moved
              it and when, refunds as a side branch. Read-only. */}
          <div className="mb-6">
            <AdminOrderJourney orderId={orderId} />
          </div>

          {/* `empty:hidden`: the extras section renders nothing when the order has no
              extras and nothing can be added — no blank white card. */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <OrderExtraCharges orderId={orderId} />
          </div>

          {/* Money sent back on this live order (price corrections, delivery fee
              refunds). Accounts create them and record payouts from their own panel
              (staff work order); here the admin sees them and can approve or reject
              (the checker when Accounts raised it — they may not approve their own).
              Nothing for a viewer the server refuses. */}
          <div className="mb-6 empty:hidden">
            <OrderPriceCorrections orderId={orderId} readOnly decide={canManage} onChanged={fetchOrder} />
          </div>

          {/* Products changed after the customer agreed. The admin reads them; the Marketing head makes them. */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <ProductChanges orderId={orderId} />
          </div>

          {/* Supplier payments, expenses and supplier bills linked to this order (each opens in full). */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <AdminOrderPayments orderId={orderId} />
          </div>

          {/* Supplier credit about this order (claims, refunds, credit notes naming it) — procurement / accounts / admin. */}
          <div className="mb-6 empty:hidden">
            <LinkedSupplierCredit orderId={orderId} />
          </div>

          {/* "Ship before payment" on an unpaid sales order (admin only, server-decided). */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <OrderPayLater orderId={orderId} onChanged={fetchOrder} />
          </div>

          {/* "Customer already paid" on a salesperson's unpaid order: the admin records it, accounts confirms it. */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <AdminCustomerPaid order={order} onChanged={fetchOrder} />
          </div>
        </>
      ) : (
        <>
          {/* View-only reader (marketing panel). The money summary and team journey
              come from admin endpoints that refuse this reader by design (supplier
              costs, margins, internal steps), so they are not requested at all. The
              extra charges are: the server lets the Marketing head record, edit and
              void money received, and shows everyone else the entries read-only
              (or nothing, when the order has none). */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <OrderExtraCharges orderId={orderId} />
          </div>

          {/* The Marketing head changes an out-of-stock product here; everyone else reads the history. */}
          <div className="mb-6 rounded-lg bg-white p-4 shadow empty:hidden">
            <ProductChanges orderId={orderId} onChanged={fetchOrder} />
          </div>

          {/* Money sent back on this live order (price corrections, delivery fee
              refunds) — VIEW ONLY here: Accounts create them and record payouts from
              their own panel (staff work order). Nothing for a viewer the server refuses. */}
          <div className="mb-6 empty:hidden">
            <OrderPriceCorrections orderId={orderId} readOnly />
          </div>
          <p className="mb-6 rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
            The money summary and team journey are shown to admins only. The order details below are complete.
          </p>
        </>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Order Summary */}
        <div className="lg:col-span-2 space-y-6">
          {/*
            Items — including the won Spin-to-Win goodie, rendered as a quantity-1,
            FREE line by `buildOrderLines`.

            This REPLACED a separate amber banner above the list. A banner is a second
            place to look, and the packer was expected to read it before starting to
            pick; folding the goodie into the list they are already reading puts it in
            the one place they cannot skip. `audience: 'admin'` keeps a VOIDED reward
            visible here (as an explicit do-not-pack) — silently dropping it would
            leave anyone who already read the old instruction about to pack a dead
            prize. The customer view hides it instead.

            The line is display-only: `spinReward` remains stored beside the order and
            contributes ₹0, so the totals below are untouched.
          */}
          <div className="bg-white rounded-lg shadow">
            <div className="p-6 border-b">
              <h2 className="text-xl font-semibold">Items</h2>
            </div>
            <div className="divide-y">
              {buildOrderLines(order, { audience: 'admin' }).map((line, index) => {
                const isReward = line.kind === 'reward';
                /*
                  Cancelled units on this line. Shown as "2 of 3 cancelled" rather than
                  hiding the row: the order is an immutable record of what was bought and
                  charged, so the line stays visible with its original quantity and price.
                  A goodie has no order-line id and can never be partly cancelled.
                */
                const cancelledQty = isReward || !line.itemId
                  ? 0
                  : cancelledQuantityForItem(order, String(line.itemId));
                const fullyCancelled = cancelledQty >= line.quantity;
                return (
                  <div
                    key={line.itemId ?? `line-${index}`}
                    className={`p-6 flex items-center gap-4 ${
                      isReward && !line.voided ? 'bg-amber-50' : ''
                    } ${isReward && line.voided ? 'bg-red-50' : ''} ${
                      fullyCancelled ? 'bg-red-50/60' : ''
                    }`}
                  >
                    {line.image ? (
                      <img
                        src={line.image}
                        alt={line.name ?? ''}
                        className="h-16 w-16 object-cover rounded-md"
                      />
                    ) : (
                      <div className={`h-16 w-16 rounded-md flex items-center justify-center ${
                        isReward ? 'bg-amber-100 text-2xl' : 'bg-gray-200'
                      }`}>
                        {isReward ? '🎁' : <Package className="h-6 w-6 text-gray-400" />}
                      </div>
                    )}
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className={`font-medium ${line.voided ? 'text-red-800 line-through' : ''}`}>
                          <ProductLink product={line.product} variantId={line.variantId}>{line.name ?? '[Product no longer available]'}</ProductLink>
                        </h3>
                        {isReward && (
                          line.voided ? (
                            <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">
                              🚫 Do not pack — reward cancelled
                            </span>
                          ) : (
                            <span className="rounded bg-amber-500 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">
                              🎁 Goodie — free gift
                            </span>
                          )
                        )}
                      </div>
                      {/*
                        WHICH MODEL. Its own line rather than appended to the name,
                        because the parent name is often long and already contains the
                        option list — "… Filter Cover (Amber / Black)" against the
                        variant "Black". Without this an admin answering "which one did
                        they order?" has nothing to read, which is the bug this fixed.
                        Snapshot only: never re-derived from the live product.
                      */}
                      {line.variantLabel && (
                        <p className="mt-0.5 text-sm font-semibold text-gray-700">
                          Model:{' '}
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs">
                            {line.variantLabel}
                          </span>
                        </p>
                      )}
                      <p className="text-gray-500 text-sm">Qty: {line.quantity}</p>

                      {/*
                        A review link, offered only once the goods are actually with
                        the customer and only for a line they still have. A goodie has
                        no product to review, and a fully cancelled line was never
                        received — asking for a review of either is the kind of mail
                        that loses a customer rather than earning a review.
                      */}
                      {canManage
                        && !isReward
                        && !fullyCancelled
                        && ['delivered', 'returned'].includes(order.status || '')
                        && reviewableProductId(line) && (
                        <ReviewLinkButton
                          orderId={orderId}
                          productId={reviewableProductId(line) as string}
                          productName={line.name ?? 'this product'}
                        />
                      )}
                      {cancelledQty > 0 && (
                        <p className="mt-0.5 text-sm font-medium text-red-700">
                          {fullyCancelled
                            ? 'Cancelled'
                            : `${cancelledQty} of ${line.quantity} cancelled`}
                        </p>
                      )}
                      {isReward && (
                        <p className="text-sm text-amber-800">
                          {line.sku
                            ? <>Pick <code className="rounded bg-white/70 px-1.5 py-0.5 text-xs font-semibold">{line.sku}</code> from the shelf</>
                            : 'No SKU on this prize — check the spin campaign before packing.'}
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      {isReward ? (
                        <>
                          <p className="font-medium text-amber-700">FREE</p>
                          {!line.voided && (
                            line.packed ? (
                              <p className="text-sm font-medium text-green-700">✓ Packed</p>
                            ) : !canManage ? (
                              <p className="text-sm text-gray-500">Not packed yet</p>
                            ) : (
                              <button
                                onClick={handleMarkRewardPacked}
                                disabled={packingReward}
                                className="mt-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                              >
                                {packingReward ? 'Saving…' : '✓ Mark packed'}
                              </button>
                            )
                          )}
                        </>
                      ) : (
                        (() => {
                          // A price change paid outside the website: the line shows the new price.
                          const changed = line.itemId ? priceByLine.get(String(line.itemId)) : undefined;
                          return changed ? (
                            <>
                              <p className="font-medium">₹{changed.total.toFixed(2)}</p>
                              <p className="text-gray-500 text-sm">₹{changed.unitPrice.toFixed(2)} each</p>
                              <p className="text-xs text-gray-500">Price changed from ₹{changed.original.toFixed(2)} (+₹{changed.added.toFixed(2)} paid outside the website)</p>
                            </>
                          ) : (
                            <>
                              <p className="font-medium">₹{line.lineTotal.toFixed(2)}</p>
                              <p className="text-gray-500 text-sm">₹{line.unitPrice.toFixed(2)} each</p>
                            </>
                          );
                        })()
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          
          {/*
            Parcels. Sits under the items because it answers "which of those went, and
            when" — and because the order's status is DERIVED from these, an admin
            reading top-to-bottom sees the contents first and their dispatch second.
          */}
          <div ref={parcelsRef}>
          <OrderShipments
            openFormSignal={openParcelForm}
            orderId={orderId}
            itemNames={Object.fromEntries(
              order.items
                .filter((item) => item._id)
                .map((item) => [
                  String(item._id),
                  // Flat string: the picker renders one label per line and has no room
                  // for a sub-line. A variable product's parent name does NOT identify
                  // the unit to put in the box, so the variant must ride along here.
                  variantDisplayName(item.name ?? item.product?.name, item.variantLabel),
                ]),
            )}
            rewardName={order.spinReward && !order.spinReward.voidedAt ? order.spinReward.name : null}
            onChanged={fetchOrder}
          />
          </div>

          {/*
            Cancellations. Below Parcels because the two draw from the same pool of
            units — an admin reads "what went out" before "what will never go out", and
            cancelling can edit a packed parcel shown directly above.
          */}
          <OrderCancellations
            orderId={orderId}
            itemNames={Object.fromEntries(
              order.items
                .filter((item) => item._id)
                .map((item) => [
                  String(item._id),
                  // Flat string: the picker renders one label per line and has no room
                  // for a sub-line. A variable product's parent name does NOT identify
                  // the unit to put in the box, so the variant must ride along here.
                  variantDisplayName(item.name ?? item.product?.name, item.variantLabel),
                ]),
            )}
            refreshKey={refundsVersion}
            onChanged={refreshRefunds}
          />

          {/* Buyer & legal acceptance — enterprise orders only.
              Rendered above the shipping address because for a B2B order the
              question "who is this billed to?" comes before "where did it go?",
              and the two are routinely different places.

              Individual and legacy orders render nothing at all: `buyer` is
              absent on ~1,500 existing orders, so every read here is optional-
              chained. */}
          {order.buyer?.type === 'enterprise' && (
            <div className="bg-white rounded-lg shadow">
              <div className="p-6 border-b">
                <h2 className="text-xl font-semibold flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  Business Buyer
                </h2>
              </div>
              <div className="p-6 space-y-3">
                <div>
                  <p className="text-xs uppercase tracking-wide text-gray-500">Registered name</p>
                  <p className="font-medium">{order.buyer.legalName || '—'}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-gray-500">GSTIN</p>
                  {/* Monospaced: an admin reads this character by character when
                      checking it against a customer's paperwork. */}
                  <p className="font-mono font-medium tracking-wide">{order.buyer.gstin || '—'}</p>
                </div>
                {order.buyer.billingAddress && (
                  <div>
                    <p className="text-xs uppercase tracking-wide text-gray-500">Billing address</p>
                    <p className="text-gray-600">
                      {order.buyer.billingAddress.addressLine1}
                      {order.buyer.billingAddress.addressLine2 && `, ${order.buyer.billingAddress.addressLine2}`}
                    </p>
                    <p className="text-gray-600">
                      {order.buyer.billingAddress.city}, {order.buyer.billingAddress.state}{' '}
                      {order.buyer.billingAddress.postalCode}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      State is derived from the GSTIN, not entered by the buyer.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Terms acceptance — shown on EVERY order that has one, not just
              enterprise. This is what support reads during a dispute: which
              version of the terms this customer agreed to, and when. */}
          {order.legalAcceptance?.termsVersion && (
            <div className="bg-white rounded-lg shadow">
              <div className="p-6 border-b">
                <h2 className="text-xl font-semibold flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  {order.legalAcceptance.channel === 'shown' ? 'Terms Shown' : order.legalAcceptance.channel === 'offline_admin' ? 'Terms On Record' : 'Terms Accepted'}
                </h2>
              </div>
              <div className="p-6 text-sm space-y-1">
                {/* An offline record must NOT read as though the customer clicked
                    something. The versions in force are on the record, but nobody
                    ticked a box — and on an enterprise order the clause being
                    "accepted" is the arbitration one, so overstating this is the
                    last thing we want in front of whoever handles a dispute. */}
                {order.legalAcceptance.channel === 'offline_admin' ? (
                  <p className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-amber-800">
                    <strong>Recorded by an admin</strong> for an off-platform sale — the customer
                    did not accept these terms on the website. Acceptance, if any, is whatever
                    the sales process captured.
                  </p>
                ) : null}
                <p className="text-gray-600">
                  Version <span className="font-mono">{order.legalAcceptance.termsVersion}</span>
                  {order.legalAcceptance.acceptedAt && (
                    <>
                      {order.legalAcceptance.channel === 'shown' ? ' shown before payment on ' : order.legalAcceptance.channel === 'offline_admin' ? ' recorded on ' : ' accepted on '}
                      {formatLongDateTimeIST(order.legalAcceptance.acceptedAt)}
                    </>
                  )}
                </p>
                <p className="text-gray-600">
                  Disputes go to:{' '}
                  {order.legalAcceptance.track === 'enterprise'
                    ? 'arbitration in Ernakulam (clause 17B)'
                    : 'consumer courts (clause 17A)'}
                </p>
              </div>
            </div>
          )}

          {/* Shipping Address */}
          <div className="bg-white rounded-lg shadow">
            <div className="p-6 border-b">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-semibold flex items-center gap-2">
                  <MapPin className="h-5 w-5" />
                  Shipping Address
                </h2>
                {canManage && order.addressEditable && !editingAddress && (
                  <button type="button" onClick={() => setEditingAddress(true)} className="rounded border px-3 py-1 text-sm text-blue-700 hover:bg-blue-50">
                    Edit address
                  </button>
                )}
              </div>
            </div>
            <div className="p-6">
              {editingAddress ? (
                <EditOrderAddress
                  orderId={order._id}
                  address={order.shippingAddress}
                  onCancel={() => setEditingAddress(false)}
                  onSaved={() => { setEditingAddress(false); toast.success('Address updated'); fetchOrder(); }}
                />
              ) : (<>
              <p className="font-medium">{order.shippingAddress.fullName}</p>
              <p className="text-gray-600">{order.shippingAddress.phone}</p>
              {order.shippingAddress.alternatePhone && (
                <p className="text-gray-600">Alt: {order.shippingAddress.alternatePhone}</p>
              )}
              <div className="text-gray-600 mt-2">
                {streetLines(order.shippingAddress).map((line, i) => <p key={i}>{line}</p>)}
              </div>
              <p className="text-gray-600">
                {order.shippingAddress.city}, {order.shippingAddress.state} {order.shippingAddress.postalCode}
              </p>
              <p className="text-gray-600">{order.shippingAddress.country}</p>
              {canManage && (order.addressChanges?.length ?? 0) > 0 && (
                <details className="mt-3 text-sm text-gray-600">
                  <summary className="cursor-pointer">Address changed {order.addressChanges!.length} time{order.addressChanges!.length === 1 ? '' : 's'}</summary>
                  <ul className="mt-2 space-y-1">
                    {[...order.addressChanges!].reverse().map((c, i) => (
                      <li key={`${c.at}-${i}`}>{formatLongDateTimeIST(c.at)} · {c.byName || 'Admin'} · {c.reason}</li>
                    ))}
                  </ul>
                </details>
              )}
              </>)}
            </div>
          </div>
        </div>
        
        {/* Order Information */}
        <div className="space-y-6">
          {/* Customer's rating of our team (read only; nobody can edit it). */}
          <PanelOrderRating orderId={order._id} />

          {/* Order Info */}
          <div className="bg-white rounded-lg shadow">
            <div className="p-6 border-b">
              <h2 className="text-xl font-semibold">Order Information</h2>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <p className="text-sm text-gray-500">Order Number</p>
                <p className="font-medium">#{order.orderNumber || order._id.slice(-8)}</p>
              </div>
              
              <div>
                <p className="text-sm text-gray-500">Order Date</p>
                <p className="font-medium">{formatLongDateTimeIST(order.createdAt)}</p>
              </div>
              
              <div>
                <p className="text-sm text-gray-500">Customer</p>
                {/* A deleted account or an old-website order can have no user. */}
                <p className="font-medium">{order.user?.name || order.shippingAddress?.fullName || 'Customer account removed'}</p>
                {order.user?.email && <p className="text-gray-600 text-sm">{displayEmail(order.user.email)}</p>}
              </div>
              
              {order.trackingNumber && (
                <div>
                  <p className="text-sm text-gray-500">Tracking Number</p>
                  <p className="flex items-center gap-1 font-medium">{order.trackingNumber}<CopyId value={order.trackingNumber} label="Tracking number" /></p>
                  {order.carrier?.name && (
                    <p className="text-gray-600 text-sm">
                      via {order.carrier.name}
                      {order.carrier.trackingUrl && (
                        <>
                          {' · '}
                          <a
                            href={order.carrier.trackingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:underline"
                          >
                            Track
                          </a>
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}

              {order.shippingSlip?.url && (
                <div>
                  <p className="text-sm text-gray-500">Shipping Slip</p>
                  <a
                    href={order.shippingSlip.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-blue-600 hover:underline font-medium"
                  >
                    <Download className="h-4 w-4" />
                    View slip (PDF)
                  </a>
                </div>
              )}

              {order.estimatedDelivery && (
                <div>
                  <p className="text-sm text-gray-500">Estimated Delivery</p>
                  <p className="font-medium">{formatLongDateIST(order.estimatedDelivery)}</p>
                </div>
              )}

              {/* EMI plan + refund constraints. Renders only for EMI orders — support
                  needs it to answer "why am I being charged interest?", and ops needs
                  it before choosing a refund amount (debit-card EMI is full-only). */}
              <EmiPaymentNotice payment={order.payment as OrderPaymentSummary} tone="light" />
            </div>
          </div>
          
          {/* Website sale closed by a salesman: admin and marketing credit it (server re-checks). */}
          {order.paymentStatus === 'paid' && <OrderSellerCredit orderId={orderId} />}

          {/* "Customer needs an installer": anyone marks it, Operations records who they found. */}
          <div className="space-y-4 rounded-lg bg-white p-4 shadow"><LifeCycleCard orderId={orderId} /><OrderInstallerCard orderId={orderId} /></div>

          {/* The real GST invoice (Zoho) Accounts uploads after dispatch. Admin only (marketing views read-only). */}
          {canManage && <GstInvoiceCard orderId={orderId} />}

          {/* WhatsApp: sent / failed – reason, per customer update (read-only). */}
          <OrderWhatsAppStatus orderId={orderId} />

          {/* Order Status */}
          <div className="bg-white rounded-lg shadow">
            <div className="p-6 border-b">
              <h2 className="text-xl font-semibold">Order Status</h2>
            </div>
            <div className="p-6">
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {canManage ? 'Update Status' : 'Status'}
                </label>
                {order.status === AWAITING_PAYMENT ? (
                  // Fulfillment is locked until the gateway confirms payment. Payment
                  // is never set by hand — it's driven by checkout + the Razorpay webhook.
                  <div className="px-3 py-2 bg-yellow-50 border border-yellow-200 rounded-md text-sm text-yellow-800">
                    Awaiting payment. Fulfillment unlocks automatically once payment
                    succeeds — payment status can’t be set manually.
                  </div>
                ) : !canManage ? (
                  <p className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-sm font-medium text-gray-800">
                    {order.status.charAt(0).toUpperCase() + order.status.slice(1)}
                  </p>
                ) : (
                  <select
                    value={order.status}
                    onChange={(e) => {
                      /*
                        "Shipped" no longer flips the whole order in one step.

                        Sending everything outstanding in a single box is only ever right
                        by accident on a multi-item order — pick "Shipped" on a 3-item
                        order where 2 are in stock and all 3 are recorded as gone. The
                        Parcels panel is where you choose what is actually in the box, so
                        that is where this now goes. Every other status keeps the dialog.
                      */
                      if (e.target.value === 'shipped') {
                        e.target.value = order.status; // leave the select on its real value
                        setOpenParcelForm((n) => n + 1);
                        // Optional-called: scrollIntoView is absent in jsdom, and a
                        // missing scroll must never break the actual state change.
                        parcelsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                        return;
                      }
                      setPendingStatus(e.target.value);
                    }}
                    disabled={updating}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {/* Current status shown but not re-selectable */}
                    <option value={order.status} disabled>
                      {order.status.charAt(0).toUpperCase() + order.status.slice(1)} (current)
                    </option>
                    {/* Fulfillment stages only, gated by valid transitions. Payment
                        (paid/failed/refunded) is webhook-driven, shown separately. */}
                    {getAdminNextStatuses(order.status).map((s) => (
                      <option key={s} value={s}>
                        {s.charAt(0).toUpperCase() + s.slice(1)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {order.status === 'cancelled' && (
                <div className="mt-4 p-3 bg-red-50 rounded-md">
                  <p className="text-sm font-medium text-red-800">
                    Cancelled{order.cancelledBy ? ` by ${order.cancelledBy === 'customer' ? 'Customer' : order.cancelledBy === 'admin' ? 'Admin' : 'System'}` : ''}
                  </p>
                  {order.cancellationReason && (
                    <p className="text-sm text-red-700 mt-1">Reason: {cancellationReasonLabel(order.cancellationReason)}</p>
                  )}
                </div>
              )}

              {/*
                An order cancelled LINE BY LINE keeps its money per line, so it gets the
                single Refund button that sends every line refund still owed. The whole-
                order block below would offer a "full refund" the server refuses (409).
              */}
              {/* Money moved to / from other orders ("Transfer to another order"). Hides itself when none. */}
              {canManage && (
                <OrderTransfers
                  orderId={orderId}
                  orderTotal={order.totalAmount}
                  paymentStatus={order.paymentStatus}
                  refreshKey={refundsVersion}
                  onChanged={refreshRefunds}
                />
              )}

              {canManage && (order.cancellations?.length ?? 0) > 0 && (
                <RefundAllPanel
                  orderId={orderId}
                  paymentStatus={order.paymentStatus}
                  customerName={order.user?.name}
                  refreshKey={refundsVersion}
                  onChanged={refreshRefunds}
                />
              )}

              {/* Refund control — only for cancelled orders where money was captured. */}
              {canManage && order.status === 'cancelled' && ['paid', 'refunded'].includes(order.paymentStatus || '')
                && !(order.cancellations?.length) && (
                <div className="mt-4 p-4 border border-gray-200 rounded-md">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold text-gray-900">Refund</h3>
                    {(() => {
                      const s = order.paymentStatus === 'refunded' ? 'completed' : order.refundDetails?.status;
                      const map: Record<string, { label: string; cls: string }> = {
                        completed: { label: 'Refunded ✓', cls: 'bg-green-100 text-green-800' },
                        processing: { label: 'Refunding…', cls: 'bg-sky-100 text-sky-800' },
                        failed: { label: 'Refund failed', cls: 'bg-red-100 text-red-800' },
                        pending: { label: 'Refund due', cls: 'bg-yellow-100 text-yellow-800' },
                      };
                      const badge = map[s || 'pending'] || map.pending;
                      return <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${badge.cls}`}>{badge.label}</span>;
                    })()}
                  </div>
                  <p className="text-sm text-gray-600 mb-3">
                    Full refund of <span className="font-medium">₹{amountPaidOf(order).toFixed(2)}</span> to the original payment method via Razorpay.
                  </p>
                  {order.refundDetails?.transactionId && (
                    <p className="text-xs text-gray-500 mb-1">Refund ID: {order.refundDetails.transactionId}</p>
                  )}
                  {order.refundDetails?.status === 'failed' && order.refundDetails.failureReason && (
                    <p className="text-xs text-red-600 mb-2">Last attempt: {order.refundDetails.failureReason}</p>
                  )}
                  {/*
                    An offline record shows what was paid and how. The reference is the
                    only evidence the money moved, so it is always on screen.
                  */}
                  {order.refundDetails?.offlineMethod && order.refundDetails?.status === 'completed' && (
                    <div className="mb-3 rounded-md bg-amber-50 p-3 text-xs text-amber-900">
                      <p className="font-medium">
                        Settled outside Razorpay — {offlineMethodLabel(order.refundDetails.offlineMethod)}
                      </p>
                      <p className="mt-0.5">Reference: {order.refundDetails.offlineReference || '—'}</p>
                      {order.refundDetails.paidAt && (
                        <p>Paid on {formatLongDateIST(order.refundDetails.paidAt)}</p>
                      )}
                    </div>
                  )}

                  {/*
                    A previous cycle's withdrawal. Shown so anyone opening this order sees
                    that a refund was recorded and taken back BEFORE they press anything —
                    the cheap protection against a second payout that hiding the button
                    would only pretend to give.
                  */}
                  {order.refundDetails?.revertedAt && order.refundDetails?.status !== 'completed' && (
                    <div className="mb-3 rounded-md bg-gray-50 p-3 text-xs text-gray-700">
                      <p className="font-medium">
                        An offline refund record was withdrawn on {formatLongDateIST(order.refundDetails.revertedAt)}
                      </p>
                      {order.refundDetails.revertReason && (
                        <p className="mt-0.5">Reason: {order.refundDetails.revertReason}</p>
                      )}
                    </div>
                  )}

                  {['pending', 'failed'].includes(order.refundDetails?.status || 'pending') && order.paymentStatus !== 'refunded' ? (
                    <div className="space-y-2">
                      <button
                        onClick={handleProcessRefund}
                        disabled={refunding}
                        className="w-full px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 disabled:opacity-60"
                      >
                        {refunding ? 'Processing…' : order.refundDetails?.status === 'failed' ? 'Retry Refund' : 'Process Refund'}
                      </button>
                      <button
                        onClick={() => { setOfflineReference(''); setOfflineDialogOpen(true); }}
                        disabled={refunding}
                        className="w-full px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 disabled:opacity-60"
                      >
                        Mark refunded offline
                      </button>
                      <CheckRazorpayButton orderId={orderId} auto disabled={refunding} onChanged={fetchOrder} />
                      <p className="text-xs text-gray-500">
                        Already refunded in the Razorpay dashboard? &ldquo;Check Razorpay&rdquo; finds and records
                        it. Use &ldquo;offline&rdquo; only for cash/NEFT — that never reaches this system on its own.
                      </p>
                    </div>
                  ) : order.refundDetails?.status === 'processing' ? (
                    <p className="text-xs text-gray-500">Awaiting settlement — updates automatically when Razorpay confirms (usually 5–9 business days).</p>
                  ) : order.refundDetails?.offlineMethod && order.refundDetails?.status === 'completed' ? (
                    /*
                      Revert is offered ONLY for an offline record, keyed on
                      `offlineMethod` rather than `refundMethod`.

                      A Razorpay refund has genuinely left the account and no field write
                      can pull it back. And a RETURN's offline refund mirrors onto this
                      same subdoc with `refundMethod: 'offline'` while never setting
                      `offlineMethod` (its reference goes in `transactionId`) —
                      `claimRefundRevert` excludes those mirrors by their `Return <id>`
                      note, so the looser test offered a button that always 409'd.
                      Returns are reverted from the returns screen.
                    */
                    <button
                      onClick={handleRevertRefund}
                      disabled={refunding}
                      className="w-full px-4 py-2 border border-red-300 text-red-700 text-sm font-medium rounded-md hover:bg-red-50 disabled:opacity-60"
                    >
                      {refunding ? 'Working…' : 'Revert — this was recorded by mistake'}
                    </button>
                  ) : null}

                  {offlineDialogOpen && (
                  <OfflineRefundDialog
                    open
                    onClose={() => setOfflineDialogOpen(false)}
                    onSubmit={handleMarkOffline}
                    maxAmount={amountPaidOf(order)}
                    subject={`order #${order.orderNumber || order._id}`}
                    defaultReference={offlineReference}
                  />
                  )}
                </div>
              )}
            </div>
          </div>
          
          {/* Order Summary */}
          <div className="bg-white rounded-lg shadow">
            <div className="p-6 border-b">
              <h2 className="text-xl font-semibold">Order Summary</h2>
            </div>
            <div className="p-6 space-y-3">
              <div className="flex justify-between">
                {/* Before GST, so the rows add up to the Total. */}
                <span>Subtotal (before GST)</span>
                <span>{subtotalNow != null ? `₹${subtotalNow.toFixed(2)}` : '—'}</span>
              </div>
              
              <div className="flex justify-between">
                <span>Tax</span>
                <span>₹{taxNow.toFixed(2)}</span>
              </div>

              {/* Delivery fees as snapshotted on the order (never today's rates). */}
              <OrderDeliveryFees
                fees={order.deliveryFees}
                shippingCost={order.shippingCost}
                admin
                legacyNoChargeLabel="₹0 (no delivery fee)"
              />
              
              {order.discount > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>{order.salesDiscount?.percent ? `Discount (${order.salesDiscount.percent}%)` : 'Discount'}</span>
                  <span>-₹{order.discount.toFixed(2)}</span>
                </div>
              )}
              {order.salesDiscount?.percent ? (
                <p className="text-xs text-gray-500">
                  Quotation discount{order.salesDiscount.byName ? ` given by ${order.salesDiscount.byName}` : ''}
                  {order.salesDiscount.reason ? ` — ${order.salesDiscount.reason}` : ''}
                </p>
              ) : null}
              
              <div className="border-t pt-3 mt-3 flex justify-between font-semibold">
                <span>Order total</span>
                <span>₹{totalNow.toFixed(2)}</span>
              </div>
              {order.priceUpdate && (
                <p className="text-xs text-gray-500">
                  ₹{order.totalAmount.toFixed(2)} at checkout + ₹{order.priceUpdate.added.toFixed(2)} price change paid outside the website (GST ₹{order.priceUpdate.gst.toFixed(2)} inside)
                </p>
              )}
              <GatewayOfferRows offer={order.gatewayOffer} tone="admin" />
              {/* Money sent back after the order (refunds, price corrections): server's `net`. */}
              <OrderNetSummary net={order.net} tone="admin" payouts={correctionPayouts(order)} />
              {canManage && <OverviewExtraRows orderId={orderId} />}
            </div>
          </div>
        </div>
      </div>

      {pendingStatus && order && (
        <ConfirmStatusChangeModal
          orderNumber={order.orderNumber}
          currentStatus={order.status}
          newStatus={pendingStatus}
          /*
            Same disclosure as the orders list: picking `delivered` runs
            deliverAllOutstanding, landing every parcel still in flight and emailing the
            customer once per parcel. The Parcels panel above is the one-at-a-time path.
          */
          deliversParcelCount={outstandingParcels(order)}
          notifiesCustomer={CUSTOMER_NOTIFIED_STATUSES.includes(pendingStatus)}
          onConfirm={confirmStatusChange}
          onClose={() => setPendingStatus(null)}
        />
      )}
    </div>
  );
}

/*
  `useSearchParams` (the `?parcel=1` hand-off from the orders list) forces this into
  client-side bailout during prerender, and Next 15 fails the BUILD unless the reading
  component sits under a Suspense boundary. Same wrapper the orders list already uses.
*/
/**
 * The product id on an order line, or null when there is nothing to review.
 *
 * `product` is either a populated object or a raw id string depending on how
 * the order was fetched, and it is NULL on a line whose product was deleted —
 * which is exactly when a review link would 404 in front of the customer.
 */
/** Admin only: how each price correction was paid, by correction id. */
function correctionPayouts(order: Order): Record<string, CorrectionPayout> {
  const out: Record<string, CorrectionPayout> = {};
  for (const c of order.priceCorrections || []) {
    out[String(c._id)] = { method: c.payoutMethod ? offlineMethodLabel(c.payoutMethod) : null, reference: c.payoutReference || null };
  }
  return out;
}

function reviewableProductId(line: { product?: { _id?: string } | string | null }): string | null {
  const p = line.product;
  if (!p) return null;
  if (typeof p === 'string') return p || null;
  return p._id || null;
}

export default function AdminOrderDetailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <AdminOrderDetailPageInner />
    </Suspense>
  );
}
