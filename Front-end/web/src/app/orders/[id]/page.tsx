'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useRequireAuth } from '@/lib/hooks/useRequireAuth';
import Link from 'next/link';
import CopyId from '@/components/ui/CopyId';
import { toast } from 'react-hot-toast';
import { useAuth } from '@/context/AuthContext';
import { useCart } from '@/context/CartContext';
import PreOrderCard, { type CustomerPreOrder } from '@/components/preorder/PreOrderCard';
import { canRefillCartFromOrder, isUnpaidCheckoutExpired, refillLines } from '@/lib/orders/unpaidOrderRefill';
import apiClient from '@/lib/api';
import orderService from '@/lib/services/orderService';
import { API_ENDPOINTS, PAYMENT_METHOD_LABELS, RETURN_WINDOW_DAYS_OURS, cancellationReasonLabel } from '@/lib/constants';
import {
  ArrowLeft, MapPin, CreditCard, Package, Truck, CheckCircle,
  XCircle, Clock, AlertCircle, Download, RotateCcw, X, Trash2, RefreshCcw, ShoppingCart, Star, HelpCircle, ChevronDown, Building2
} from 'lucide-react';
import CancelOrderModal from '@/components/orders/CancelOrderModal';
import FaqSection from '@/components/faq/FaqSection';
import ReturnRequestModal from '@/components/orders/ReturnRequestModal';
import OrderReturns, { returnedUnits, useOrderReturns } from '@/components/orders/OrderReturns';
import { useQueryClient } from '@tanstack/react-query';
import { customerReturnKeys } from '@/hooks/queries/keys';
import WriteReviewModal from '@/components/reviews/WriteReviewModal';
import OrderServiceRatingCard from '@/components/orderRating/OrderServiceRatingCard';
import { TimelineProgress } from '@/components/tracking/TimelineProgress';
import CustomerOrderProgress, { type CustomerProgress } from '@/components/orders/CustomerOrderProgress';
import OrderMoment from '@/components/orders/OrderMoment';
import ShipsFromCard, { type ShipsFromInfo } from '@/components/orders/ShipsFromCard';
import InstallationSteps, { type InstallationStep } from '@/components/orders/InstallationSteps';
import { momentSignature, type OrderMomentData } from '@/components/orders/orderMomentCopy';
import { useRazorpay } from '@/hooks/useRazorpay';
import OrderNetSummary, { type OrderNet } from '@/components/orders/OrderNetSummary';
import { OrderStatus } from '@/types/tracking';
import { productUrl, type OrderPaymentSummary } from '@/lib/types';
import EmiPaymentNotice from '@/components/orders/EmiPaymentNotice';
import OrderDetailSkeleton from '@/components/skeletons/OrderDetailSkeleton';
import { formatDateIST, formatLongDateIST, formatLongDateTimeIST } from '@/lib/datetime';
import { buildOrderLines, variantDisplayName } from '@/lib/orderLines';
import OrderParcels from '@/components/orders/OrderParcels';
import ParcelSteps, { type ParcelStep } from '@/components/orders/ParcelSteps';
import {
  canReturnItem,
  deliveredAtForItem,
  fulfilmentStateForItem,
  parcelProgress,
  cancelledQuantityForItem,
  hasCancellations,
  customerCancelScope,
  remainingCancellableUnits,
} from '@/lib/orderFulfilment';
import { GatewayOfferRows, PaymentStatusTag } from '@/components/orders/PaymentSummary';
import type { GatewayOffer } from '@/components/orders/PaymentSummary';
import type { ItemFulfilmentState } from '@/lib/orderFulfilment';
import OrderDeliveryFees, { type OrderDeliveryFeesSnapshot } from '@/components/orders/OrderDeliveryFees';
import { formatRupees } from '@/lib/formatRupees';
import CustomerExtraCharges, { type CustomerExtra, type CustomerExtraTotals } from '@/components/orders/CustomerExtraCharges';
import type { PriceUpdate } from '@/components/payments/extras/api';
import { r2ImgProps, retryWithoutSrcSet } from '@/lib/r2SrcSet';
import { streetLines } from '@/lib/deliveryAddress';
import { customerOrderRef } from '@/lib/orderRef';

interface OrderDetail {
  _id: string;
  /** A pre-order booking; absent on every ordinary order. */
  preOrder?: CustomerPreOrder;
  orderNumber: string;
  /** The GST invoice Accounts uploaded after dispatch, else null. */
  gstInvoice?: { number: string; date: string } | null;
  createdAt: string;
  status: string;
  totalAmount: number;
  subtotal: number;
  /** Server-derived from the order's snapshot: subtotal minus the GST inside it. */
  subtotalBeforeTax?: number;
  shippingCost: number;
  deliveryFees?: OrderDeliveryFeesSnapshot | null;
  /** What the customer saved, snapshotted at checkout (absent on older orders). */
  savings?: { discount: number; deliveryFees: number; total: number } | null;
  tax: number;
  discount: number;
  paymentStatus?: string;
  /** Set when an unpaid checkout's coupon/offer/points holds were handed back (~2 h): it can no longer be paid. */
  holdsReleasedAt?: string | null;
  /** A Razorpay offer at checkout: the customer paid less than totalAmount. */
  gatewayOffer?: GatewayOffer | null;
  extraCharges?: CustomerExtra[];
  extraChargeTotals?: CustomerExtraTotals;
  /** A product's price changed and the customer paid the difference: lines and totals at the new price. */
  priceUpdate?: PriceUpdate | null;
  /** Products we changed after the customer agreed (names only). */
  productChanges?: { lineId: string; from: string; to: string; at: string }[];
  /** Server-computed: what the order came to after money sent back. Null when none. */
  net?: OrderNet | null;
  /** A quotation's % discount — the percent only; the amount is in `discount`. */
  salesDiscount?: { percent: number; amount: number } | null;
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
  /** Absent on every order placed before buyer capture shipped — render nothing. */
  buyer?: {
    type?: 'individual' | 'enterprise';
    legalName?: string;
    gstin?: string;
    billingAddress?: {
      addressLine1?: string; addressLine2?: string; city?: string;
      state?: string; postalCode?: string; country?: string;
    };
  };
  payment?: {
    _id: string;
    paymentMethod: string;
    status: string;
    transactionId?: string;
  } | string;
  items: Array<{
    _id: string;
    product?: {
      _id: string;
      name: string;
      price: number;
      images?: Array<{ url: string; alt?: string }>;
    };
    quantity: number;
    price: number;
    name?: string;
    image?: string;
    /** A service line (installation, fitting) added by staff — never a returnable product. */
    custom?: boolean;
    /**
     * Which model of a variable product this line is, snapshotted at purchase.
     * `null`/absent on a simple product and on every pre-variants order.
     *
     * `name` above is the PARENT product's name and routinely lists every option
     * at once ("… Filter Cover (Amber / Black)"), so without this the customer
     * cannot tell from their own order history which one they bought.
     */
    variantLabel?: string | null;
    /** The variant actually purchased — what "Buy Again" must re-add. */
    variantId?: string | null;
  }>;
  trackingNumber?: string;
  carrier?: { name: string; code: string; trackingUrl?: string };
  estimatedDelivery?: string;
  deliveredAt?: string;
  /** Placed → Preparing → Packed → Shipped → Delivered, from real order state (server). Null when cancelled/unpaid. */
  progress?: CustomerProgress | null;
  /** The picture + words at the top (server-chosen from confirmed state; Back-end utils/orderMoment.js). */
  moment?: OrderMomentData | null;
  /** Ships from / to, city only (server's words). Absent while switched off or nothing true to say. */
  shipsFrom?: ShipsFromInfo | null;
  /** Plain installation steps; null when no installer was asked for. */
  installation?: InstallationStep[] | null;
  statusHistory?: Array<{
    status: string;
    timestamp: string;
    updatedBy?: any;
    reason?: string;
    notes?: string;
  }>;
  /**
   * Parcels this order shipped in. Already present on GET /orders/:id, which returns
   * the whole order document — no extra request needed to work out per-line delivery.
   */
  shipments?: Array<{
    _id: string;
    status: 'packed' | 'shipped' | 'delivered' | 'lost';
    lines?: Array<{ itemId: string; quantity: number }>;
    includesReward?: boolean;
    deliveredAt?: string | null;
    trackingSteps?: ParcelStep[];
  }>;
  /**
   * Lines cancelled before delivery, with the refund for each. Already on the wire —
   * GET /orders/:id returns the whole order document.
   */
  cancellations?: Array<{
    _id: string;
    lines?: Array<{ itemId: string; quantity: number }>;
    cancelledAt?: string;
    refund?: {
      productValuePaise?: number;
      amountPaise?: number;
      status?: 'not_applicable' | 'pending' | 'processing' | 'completed' | 'failed';
      completedAt?: string;
    };
  }>;
  /**
   * Won Spin-to-Win reward. Stored beside the order, never inside `items` (a ₹0 entry
   * there would corrupt the invoice and the refund maths) — `buildOrderLines` renders
   * it as a FREE line so the customer can actually see the gift they won.
   */
  spinReward?: {
    name: string;
    sku?: string | null;
    kind: string;
    imageUrl?: string | null;
    fulfilledAt?: string | null;
    voidedAt?: string | null;
  } | null;
  returnRequest?: { status: string; reason?: string; requestedAt?: string };
  refundDetails?: { amount: number; status: string; refundMethod: string; requestedAt?: string };
  fulfillmentMetrics?: { deliveredAt?: string; confirmedAt?: string; processingStartedAt?: string; shippedAt?: string };
}

/**
 * Where one order line has got to — the per-item answer to "which of my things came?".
 *
 * Renders NOTHING when `state` is null, which is every order placed before split
 * shipments existed. Those have no parcels to read, and inventing a state for them
 * would put a fulfilment chip on thousands of historical orders that never had one.
 *
 * Unlike the Parcels panel it does NOT hide itself at one parcel. That panel repeats
 * itself on a single-box order ("Parcel 1 of 1"); a per-line "Delivered 3 Aug" does
 * not — that date is the thing customers come to this page to find.
 */
function ItemFulfilmentChip({
  state,
  deliveredAt,
}: {
  state: ItemFulfilmentState | null;
  deliveredAt: Date | null;
}) {
  if (!state) return null;

  const copy: Record<ItemFulfilmentState, { label: string; className: string }> = {
    delivered: {
      label: deliveredAt ? `Delivered ${formatLongDateIST(deliveredAt.toISOString())}` : 'Delivered',
      className: 'border-green-500/40 text-green-700',
    },
    shipped: { label: 'On its way', className: 'border-gold/40 text-gold' },
    packed: { label: 'Getting ready', className: 'border-hairline text-ink-muted' },
    // Covers both "not in a box yet" and "the box it was in was lost" — in both cases
    // the customer is still waiting, and the units are back in the to-ship pool.
    pending: { label: 'Not shipped yet', className: 'border-hairline text-ink-muted' },
  };
  const { label, className } = copy[state];

  return (
    <span
      className={`inline-block mt-1.5 px-2 py-0.5 border rounded-full font-display font-bold text-[15px] ${className}`}
    >
      {label}
    </span>
  );
}

export default function OrderDetailPage() {
  const router = useRouter();
  const params = useParams();
  const orderId = params.id as string;
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { addToCart } = useCart();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingToCart, setAddingToCart] = useState<string | null>(null);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [showReturnDialog, setShowReturnDialog] = useState(false);
  const [showReviewDialog, setShowReviewDialog] = useState(false);
  const [selectedItemForReview, setSelectedItemForReview] = useState<any>(null);
  const [isConfirmingPayment, setIsConfirmingPayment] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const queryClient = useQueryClient();
  // Every return on this order (an order can have several). Feeds the tracker card and
  // tells the Return button which units are already on their way back.
  const orderReturns = useOrderReturns(isAuthenticated ? orderId : undefined);

  const { processPayment, isProcessing: isPaymentProcessing } = useRazorpay({
    onSuccess: () => fetchOrderDetail(),
    onFailure: (error) => { if (error.message !== 'Payment cancelled') console.error('Retry payment failed:', error); }
  });

  useRequireAuth();

  useEffect(() => {
    if (isAuthenticated && orderId) fetchOrderDetail();
  }, [isAuthenticated, orderId]);

  const fetchOrderDetail = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const order = await orderService.getOrderById(orderId);
      setOrder(order as unknown as OrderDetail);
    } catch (err: any) {
      // A background poll must not blow away a rendered order with an error screen.
      if (!silent) setError(err.message || 'Failed to load order details');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // After a verified payment the order is confirmed asynchronously by the Razorpay
  // webhook (or the reconciliation sweep). Poll briefly so the page reflects the
  // confirmed state without a manual refresh. Gated on a per-order marker set by
  // useRazorpay, so it never nags a customer who simply abandoned an unpaid order.
  useEffect(() => {
    if (!order) return;
    const key = `awaitingPaymentConfirmation:${orderId}`;
    let marker: string | null = null;
    try { marker = sessionStorage.getItem(key); } catch { /* unavailable */ }
    if (!marker) return;

    const paymentStatus = (order as { paymentStatus?: string }).paymentStatus;
    const confirmed = order.status.toLowerCase() !== 'awaiting_payment' || paymentStatus === 'paid';
    const waitedMs = Date.now() - Number(marker);

    // Confirmed, or we've waited past the window (webhook + sweep should have run) —
    // stop polling and clear the marker so a future visit doesn't re-trigger it.
    if (confirmed || waitedMs > 2 * 60 * 1000) {
      try { sessionStorage.removeItem(key); } catch { /* ignore */ }
      setIsConfirmingPayment(false);
      return;
    }

    setIsConfirmingPayment(true);
    const t = setTimeout(() => fetchOrderDetail(true), 4000);
    return () => clearTimeout(t);
  }, [order, orderId]);

  const handleDeleteOrder = async () => {
    if (!confirm('Are you sure you want to delete this order? This action cannot be undone.')) return;
    try {
      setLoading(true);
      await orderService.deleteOrder(orderId);
      router.push('/orders');
    } catch (err: any) {
      setError(err.message || 'Failed to delete order');
      setLoading(false);
    }
  };

  const handleRetryPayment = async () => {
    if (!order || !user) return;
    processPayment(order._id, order.totalAmount, { name: order.shippingAddress.fullName, email: user.email, phone: order.shippingAddress.phone });
  };

  /**
   * Re-add THIS line to the cart — including the exact model that was bought.
   *
   * ⚠️ `variantId` is not optional here. The server resolves a variable product's
   * price and stock from the SELECTED variant, and rejects an add with no variant
   * outright ("Please select a variant before adding to cart", routes/cart.js
   * resolvePurchasable). Omitting it made Buy Again fail with a 400 on every
   * variable product — and because the success toast fired BEFORE the request, the
   * customer saw "Added to cart" and then an error for the same click. The toast now
   * waits for the server, which is also the house rule: the cart badge may be
   * optimistic, but nothing tells the customer an add succeeded until it has.
   *
   * The id is a snapshot, so a variant deleted since the sale resolves to `missing`
   * and the server says so — which is the honest answer, not a silent substitution
   * of some other model.
   */
  const handleBuyAgain = async (item: any) => {
    if (!item.product?._id) { toast.error('Product no longer available'); return; }
    try {
      setAddingToCart(item._id);
      await addToCart(item.product._id, 1, undefined, item.variantId ?? null);
      toast.success('Added to cart');
    } catch (err: any) {
      toast.error(err.message || 'Failed to add to cart');
    } finally {
      setAddingToCart(null);
    }
  };

  /*
    Put the whole unpaid order back in the cart, each line at its own quantity and
    exact model. The cart prices every line from the live catalogue, so nothing here
    decides an amount; a line the server refuses (gone, out of stock) is reported and
    the rest still go in.
  */
  const [refilling, setRefilling] = useState(false);
  const handleRefillCart = async () => {
    if (!order || refilling) return;
    setRefilling(true);
    let added = 0;
    let failed = 0;
    try {
      for (const line of refillLines(order)) {
        try {
          await addToCart(line.productId, line.quantity, undefined, line.variantId);
          added += 1;
        } catch {
          failed += 1;
        }
      }
    } finally {
      setRefilling(false);
    }
    if (added === 0) {
      toast.error('These items can’t be added right now — they may be out of stock.');
      return;
    }
    if (failed > 0) toast(`${added} item(s) added. ${failed} couldn’t be added — they may be out of stock.`, { icon: 'ℹ️' });
    else toast.success('Items are back in your cart');
    router.push('/cart');
  };

  const handleWriteReview = (item: any) => { setSelectedItemForReview(item); setShowReviewDialog(true); };

  const canRetryPayment = (order: OrderDetail) => {
    if (order.preOrder) return false; // paid through its own links, on the pre-order card
    // The server refuses these ("This checkout expired…"); offering the button only to
    // fail sent customers in a loop. "Put items back in cart" is shown instead.
    if (isUnpaidCheckoutExpired(order)) return false;
    const orderStatus = order.status.toLowerCase();
    if (['delivered', 'cancelled', 'returned', 'shipped'].includes(orderStatus)) return false;
    if (order.payment && typeof order.payment === 'object') {
      if (order.payment.paymentMethod === 'cod') return false;
      const paymentStatus = order.payment.status ? order.payment.status.toLowerCase() : 'pending';
      return ['failed', 'pending'].includes(paymentStatus);
    }
    if (['processing'].includes(orderStatus)) return false; // already paid
    return true;
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      awaiting_payment: 'bg-yellow-500/10 text-yellow-700 border-yellow-500/30',
      pending: 'bg-yellow-500/10 text-yellow-700 border-yellow-500/30',
      confirmed: 'bg-gold/10 text-gold border-gold/30',
      processing: 'bg-gold/10 text-gold border-gold/40/30',
      shipped: 'bg-orange-500/10 text-orange-700 border-orange-500/30',
      delivered: 'bg-green-500/10 text-green-700 border-green-500/30',
      cancelled: 'bg-red-500/10 text-red-600 border-red-500/30',
      returned: 'bg-obsidian-raised text-ink/70 border-hairline',
      refunded: 'bg-obsidian-raised text-ink/70 border-hairline',
    };
    return colors[status.toLowerCase()] || 'bg-obsidian-raised text-ink/70 border-hairline';
  };

  const getStatusIcon = (status: string) => {
    const icons: Record<string, any> = {
      awaiting_payment: <Clock className="h-4 w-4" />,
      pending: <Clock className="h-4 w-4" />,
      confirmed: <CheckCircle className="h-4 w-4" />,
      processing: <Package className="h-4 w-4" />,
      shipped: <Truck className="h-4 w-4" />,
      delivered: <CheckCircle className="h-4 w-4" />,
      cancelled: <XCircle className="h-4 w-4" />,
      returned: <RotateCcw className="h-4 w-4" />,
      refunded: <RotateCcw className="h-4 w-4" />,
    };
    return icons[status.toLowerCase()] || <AlertCircle className="h-4 w-4" />;
  };

  /*
    What cancelling would actually DO, rather than whether the status word allows it.

    A split order sits at `shipped` from the moment its FIRST parcel leaves, so keying
    this on the status alone told a customer with two items still in the warehouse
    "Already Shipped — Can't Cancel". The server has always permitted those two to go
    (cancellationService accepts `shipped`); this is the UI catching up.
  */
  // A confirmed pre-order is not cancelled through the ordinary order screen.
  const cancelScope = order?.preOrder?.confirmedAt ? 'none' : customerCancelScope(order);
  const cancellableUnits = remainingCancellableUnits(order);
  /*
    Can ANY line still be returned?

    Deliberately not "is the order delivered". A split order sits at `shipped` until its
    LAST parcel lands, so gating on the order status would hide the Return button from a
    customer holding a damaged item that arrived days ago — and their window could
    expire before the final parcel ever flipped the order to `delivered`. The window is
    per line, measured from the parcel that line came in (lib/orderFulfilment.ts).

    The window used here is the LONGER one (7 days, a fault on our side); the form
    applies the 4-day limit for the customer's own reason per line. A line whose every
    unit is already in an open or refunded return is not offered again.

    Legacy orders have no parcels and fall through to the order-level delivery date, so
    they behave exactly as before.
  */
  const alreadyReturned = returnedUnits(orderReturns.data?.requests);
  const unitsLeft = (item: OrderDetail['items'][number]) => {
    const used = alreadyReturned.get(String(item._id))
      ?? (item.product?._id ? alreadyReturned.get(`product:${item.product._id}`) : undefined)
      ?? 0;
    return Math.max(0, (Number(item.quantity) || 0) - used);
  };
  const statusAllowsReturn = (order: OrderDetail) => {
    const status = order.status.toLowerCase();
    const isSplit = (order.shipments?.length || 0) > 0;
    return ['delivered', 'returned'].includes(status) || (isSplit && status === 'shipped');
  };
  /*
    The lines the return form may offer, and the oldest of their delivery dates (which
    drives the modal's "delivered N days ago" copy). Derived from the SAME helper as
    `canReturnOrder`, so the button and the form can never disagree about what is
    returnable — a mismatch there means an empty form or a rejected submission.
  */
  const returnableItems = order && statusAllowsReturn(order)
    ? order.items
      // Service lines (installation) are refunded WITH the goods when the fault is ours;
      // they are never sent back on their own, so the form never offers them. (A product
      // later deleted from the catalogue is still returnable — only `custom` is excluded.)
      .filter((item) => item._id && item.custom !== true
        && canReturnItem(order, String(item._id), RETURN_WINDOW_DAYS_OURS) && unitsLeft(item) > 0)
      .map((item) => ({
        ...item,
        quantity: unitsLeft(item),
        deliveredAt: deliveredAtForItem(order, String(item._id))?.toISOString() ?? null,
      }))
    : [];
  // Wait for the returns list before offering the button, so a fully-returned line is
  // never offered for a moment and then withdrawn. A failed read does not block it —
  // the server re-checks every quantity.
  const canReturnOrder = (order: OrderDetail) =>
    statusAllowsReturn(order) && !orderReturns.isPending && returnableItems.length > 0;
  const oldestReturnableDelivery = returnableItems
    .map((item) => deliveredAtForItem(order!, String(item._id)))
    .filter((d): d is Date => Boolean(d))
    .sort((a, b) => a.getTime() - b.getTime())[0]?.toISOString();

  /*
    Parcel roll-up for this order, computed once.

    `isSplit` is what makes the order-level tracking fields safe to suppress: they
    mirror PARCEL 1 ONLY (shipmentService deliberately does not let a second parcel
    overwrite them), so on a multi-parcel order they present one box's AWB and one
    delivery date as if they were the order's. The Parcels panel below says it
    properly, per box.
  */
  const progress = order ? parcelProgress(order) : null;
  // A price change paid after the order (server-derived; the order itself is never rewritten).
  const priceByLine = new Map((order?.priceUpdate?.lines ?? []).map((l) => [l.lineId, l]));
  const isSplitOrder = Boolean(progress?.isSplit);

  const canDeleteOrder = (status: string) => ['cancelled'].includes(status.toLowerCase());

  // A return/refund summary is only real once it has been actually requested
  // (`requestedAt`). Legacy orders carried an empty, phantom subdoc from a schema
  // default; guarding on requestedAt keeps those bogus "PENDING / Invalid Date /
  // ₹0.00" cards off the page even before the backend cleanup migration runs.
  const hasReturnRequest = (order: OrderDetail) => !!order.returnRequest?.requestedAt;
  const hasRefund = (order: OrderDetail) =>
    !!(order.refundDetails && (order.refundDetails.requestedAt || (order.refundDetails.amount || 0) > 0));

  // Return/refund card dates. `formatDateIST` already collapses missing and
  // unparseable timestamps to a dash, so "Invalid Date" can't reach the page.
  const formatDate = (value?: string) => formatDateIST(value);

  if (authLoading || loading) return <OrderDetailSkeleton />;
  if (!isAuthenticated) return null;

  if (error || !order) {
    return (
      <div className="min-h-screen bg-obsidian-deep flex items-center justify-center">
        <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-6 text-center max-w-md mx-4">
          <p className="text-red-600 font-display mb-4">{error || 'Order not found'}</p>
          <button onClick={() => router.push('/orders')} className="bg-gold hover:opacity-90 text-white font-display font-bold px-4 py-2 rounded-full transition-colors text-[15px]">
            Back to Orders
          </button>
        </div>
      </div>
    );
  }

  const cardClass = 'bg-obsidian border border-hairline rounded-lg p-6 mb-6';

  // The won goodie as a display line (0 or 1). `audience: 'customer'` hides a VOIDED
  // reward: once the order is cancelled or refunded the gift is withdrawn, and showing
  // it would promise something that is no longer coming.
  const giftLines = buildOrderLines(order, { audience: 'customer' }).filter((l) => l.kind === 'reward');

  return (
    <div className="min-h-screen bg-obsidian-deep py-8">
      <div className="max-w-6xl mx-auto px-4">
        {/* Back */}
        <Link href="/orders" className="inline-flex items-center gap-2 text-gold hover:text-ink font-display font-bold uppercase tracking-[0.12em] text-sm transition-colors mb-6">
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </Link>

        {/* Header */}
        <div className={cardClass}>
          <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-4">
            <div>
              <p className="font-display text-[12px] uppercase tracking-[0.12em] text-gold mb-1 font-semibold">Order ID</p>
              <h1 className="text-3xl font-display font-bold text-ink tracking-[-0.01em] mb-2" data-testid="order-id">
                {customerOrderRef(order._id)}
              </h1>
              <p className="text-ink-muted font-display text-sm">
                Placed on {formatLongDateTimeIST(order.createdAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full border text-[15px] font-display font-bold ${getStatusColor(order.status)}`}>
                {getStatusIcon(order.status)}
                {order.status.charAt(0).toUpperCase() + order.status.slice(1)}
              </div>
              <PaymentStatusTag paymentStatus={order.paymentStatus} tokenPaid={!!order.preOrder?.confirmedAt} />
            </div>
          </div>
          {/* One picture + words for where the order is now. Keyed by the update, so a
              new update (e.g. after the payment-confirm poll) remounts and plays once. */}
          {order.moment && (
            <OrderMoment
              key={momentSignature(order.moment)}
              orderId={order._id}
              moment={order.moment}
              shipped={(order.progress?.parcels.shipped ?? 0) > 0}
              className="mt-6"
            />
          )}
          <div className="mt-8">
            {/* The step-by-step timeline for a live order; cancelled, returned and
                unpaid orders keep the simple status bar (the server sends no progress). */}
            {order.progress
              ? <CustomerOrderProgress progress={order.progress} showHeadline={!order.moment} />
              : <TimelineProgress currentStatus={order.status as OrderStatus} />}
          </div>
          <InstallationSteps steps={order.installation} className="mt-6 border-t border-hairline pt-5" />
          <ShipsFromCard
            info={order.shipsFrom}
            itemNames={Object.fromEntries(order.items.map((i) => [String(i._id), i.name || i.product?.name || 'Item']))}
            className="mt-6 border-t border-hairline pt-4"
          />
        </div>

        {/* Payment confirmation banner (shown while polling for the confirmed state) */}
        {isConfirmingPayment && (
          <div className="bg-gold/10 border border-gold/30 rounded-lg p-4 mb-6 flex items-center gap-3">
            <div className="w-4 h-4 border-2 border-gold border-t-transparent rounded-full animate-spin shrink-0" />
            <p className="text-sm text-ink/80 font-display">
              Payment received — we’re confirming your order. This page updates automatically.
            </p>
          </div>
        )}

        {order.preOrder && <PreOrderCard preOrder={order.preOrder} orderId={order._id} onChanged={fetchOrderDetail} className={cardClass} />}

        {/* Actions */}
        <div className={cardClass}>
          <h2 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-4">Available Actions</h2>
          <div className="flex flex-wrap gap-3">
            {!order.preOrder && canRefillCartFromOrder(order) && (
              <button onClick={handleRefillCart} disabled={refilling} className="flex items-center gap-2 px-4 py-2 bg-gold hover:opacity-90 text-white rounded-full font-display font-bold text-[15px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                {refilling ? <div className="w-4 h-4 border-2 border-hairline border-t-transparent rounded-full animate-spin" /> : <ShoppingCart className="h-4 w-4" />}
                Put all items back in cart
              </button>
            )}
            {canRetryPayment(order) && (
              <button onClick={handleRetryPayment} disabled={isPaymentProcessing} className="flex items-center gap-2 px-4 py-2 bg-gold hover:opacity-90 text-white rounded-full font-display font-bold text-[15px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                {isPaymentProcessing ? <div className="w-4 h-4 border-2 border-hairline border-t-transparent rounded-full animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
                Retry Payment
              </button>
            )}
            {cancelScope !== 'none' ? (
              <button
                onClick={() => setShowCancelDialog(true)}
                title={cancelScope === 'partial'
                  ? `Part of this order has already shipped. Cancelling now covers the ${cancellableUnits} item(s) that have not left yet.`
                  : undefined}
                className="flex items-center gap-2 px-4 py-2 border border-red-500/40 text-red-600 hover:bg-red-500/10 rounded-full font-display font-bold text-[15px] transition-colors"
              >
                <XCircle className="h-4 w-4" />
                {/* Naming the scope is the point: "Cancel Order" on a part-shipped order
                    promises something we cannot do, and the parcel in transit still
                    arrives afterwards. */}
                {cancelScope === 'partial' ? 'Cancel Remaining Items' : 'Cancel Order'}
              </button>
            ) : order.status.toLowerCase() === 'shipped' && (
              // Everything is in a box now, so there is nothing left to cancel — the way
              // back is a return once it arrives. Shown disabled so the "why" is clear.
              <button
                disabled
                title="Every item on this order has shipped. Once it arrives you can raise a return."
                className="flex items-center gap-2 px-4 py-2 border border-hairline text-ink-muted rounded-full font-display font-bold text-[15px] cursor-not-allowed opacity-60"
              >
                <XCircle className="h-4 w-4" />
                Already Shipped — Can’t Cancel
              </button>
            )}
            {/* Only linkable when the courier has a tracking URL — an "Other"
                courier has none, and the old /orders/[id]/tracking fallback is
                not a route (404). The number + carrier still show below. */}
            {!isSplitOrder && order.trackingNumber && order.carrier?.trackingUrl && (
              <a href={order.carrier.trackingUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-4 py-2 bg-gold hover:opacity-90 text-white rounded-full font-display font-bold text-[15px] transition-colors">
                <Truck className="h-4 w-4" />
                Track Package
              </a>
            )}
            {canReturnOrder(order) && (
              <button onClick={() => setShowReturnDialog(true)} className="flex items-center gap-2 px-4 py-2 border border-orange-500/40 text-orange-700 hover:bg-orange-500/10 rounded-full font-display font-bold text-[15px] transition-colors">
                <RotateCcw className="h-4 w-4" />
                Return
              </button>
            )}
            {!order.preOrder && canDeleteOrder(order.status) && (
              <button onClick={handleDeleteOrder} className="flex items-center gap-2 px-4 py-2 border border-red-500/40 text-red-600 hover:bg-red-500/10 rounded-full font-display font-bold text-[15px] transition-colors">
                <Trash2 className="h-4 w-4" />
                Delete Order
              </button>
            )}
            <Link href={`/contact?orderId=${order.orderNumber || order._id}`} className="flex items-center gap-2 px-4 py-2 border border-hairline text-ink/70 hover:text-ink hover:border-gold rounded-full font-display font-bold text-[15px] transition-colors">
              <HelpCircle className="h-4 w-4" />
              Need Help?
            </Link>
            {['paid', 'refunded'].includes((order as { paymentStatus?: string }).paymentStatus || '') && (
              <a href={`/api/v1/orders/${order._id}/order-summary`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-4 py-2 border border-hairline text-ink/70 hover:text-ink hover:border-gold rounded-full font-display font-bold text-[15px] transition-colors">
                <Download className="h-4 w-4" />
                Download order summary
              </a>
            )}
            {/* The real GST invoice, made by Accounts after dispatch. Only the customer's own (server checks). */}
            {order.gstInvoice?.number && (
              <a href={`/api/v1/gst-invoices/mine/${order._id}/file`} rel="noopener noreferrer" title={`GST invoice ${order.gstInvoice.number}`} className="flex items-center gap-2 px-4 py-2 border border-gold text-ink hover:bg-gold/10 rounded-full font-display font-bold text-[15px] transition-colors">
                <Download className="h-4 w-4" />
                Download GST invoice
              </a>
            )}
          </div>
        </div>

        {/*
          Tracking Info — SINGLE-PARCEL ONLY.

          `order.trackingNumber` / `carrier` / `estimatedDelivery` / `deliveredAt` are
          the pre-parcel flat fields, and shipmentService mirrors only the FIRST
          parcel onto them (a second box deliberately does not overwrite them, because
          there is no honest single answer once two are in flight). Rendering them on a
          split order puts one AWB and one delivery date under the heading "Tracking
          Information" directly above a Parcels panel listing two different ones — the
          customer is told two things and cannot tell which is theirs.

          So on a split order this card stands down and OrderParcels is the only
          answer. Single-parcel orders — the overwhelming majority, and every order
          placed before parcels existed — are untouched.
        */}
        {!isSplitOrder && order.trackingNumber && (
          <div className={cardClass}>
            <h2 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-4">Tracking Information</h2>
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-ink-muted font-display mb-1">Tracking Number</p>
                <p className="flex items-center gap-1 font-mono text-ink/70 font-bold">{order.trackingNumber}<CopyId value={order.trackingNumber} label="Tracking number" /></p>
              </div>
              {order.carrier && (
                <div>
                  <p className="text-xs text-ink-muted font-display mb-1">Carrier</p>
                  <p className="text-ink/70 font-display font-bold">{order.carrier.name}</p>
                </div>
              )}
              {order.estimatedDelivery && (
                <div>
                  <p className="text-xs text-ink-muted font-display mb-1">Estimated Delivery</p>
                  <p className="text-ink/70 font-display font-bold">{formatLongDateIST(order.estimatedDelivery)}</p>
                </div>
              )}
              {order.deliveredAt && (
                <div>
                  <p className="text-xs text-ink-muted font-display mb-1">Delivered On</p>
                  <p className="text-green-700 font-display font-bold">{formatLongDateIST(order.deliveredAt)}</p>
                </div>
              )}
            </div>
            {/* Courier progress from the operations team, while the one parcel is on its way. */}
            {order.shipments?.[0]?.status === 'shipped' && <ParcelSteps steps={order.shipments[0].trackingSteps} />}
          </div>
        )}

        {/* Rate the sale and service (sales incentives), once delivered. */}
        <OrderServiceRatingCard orderId={order._id} status={order.status} />

        {/* Every return on this order, each with its own progress. */}
        <OrderReturns
          requests={orderReturns.data?.requests}
          itemName={(orderItemId, productId) => {
            const line = order.items.find((i) => String(i._id) === orderItemId)
              || order.items.find((i) => productId && i.product?._id === productId);
            return line?.name || line?.product?.name || 'Item';
          }}
        />

        {/* Legacy single-return summary — only if the per-return list could not load. */}
        {orderReturns.isError && hasReturnRequest(order) && order.returnRequest && (
          <div className="bg-orange-500/10 border border-orange-500/30 rounded-lg p-6 mb-6">
            <h2 className="font-display font-bold text-orange-700 uppercase tracking-wide mb-4">Return Request</h2>
            <div className="grid md:grid-cols-2 gap-4">
              <div><p className="text-xs text-orange-700/70 font-display mb-1">Status</p><p className="text-orange-700 font-display font-bold">{(order.returnRequest.status || 'pending').toUpperCase()}</p></div>
              {order.returnRequest.reason && (
                <div><p className="text-xs text-orange-700/70 font-display mb-1">Reason</p><p className="text-orange-700 font-display text-sm">{order.returnRequest.reason}</p></div>
              )}
              <div><p className="text-xs text-orange-700/70 font-display mb-1">Requested On</p><p className="text-orange-700 font-display text-sm">{formatDate(order.returnRequest.requestedAt)}</p></div>
            </div>
          </div>
        )}

        {/* Refund Info — only when a refund was actually initiated */}
        {hasRefund(order) && order.refundDetails && (
          <div className="bg-gold/10 border border-gold/30 rounded-lg p-6 mb-6">
            <h2 className="font-display font-bold text-gold uppercase tracking-wide mb-4">Refund Information</h2>
            <div className="grid md:grid-cols-3 gap-4">
              <div><p className="text-xs text-gold/70 font-display mb-1">Refund Amount</p><p className="text-xl font-display font-bold text-gold">{formatRupees((order.refundDetails.amount || 0), { exact: true })}</p></div>
              <div><p className="text-xs text-gold/70 font-display mb-1">Status</p><p className="text-ink/70 font-display font-bold">{order.refundDetails.status.toUpperCase()}</p></div>
              <div><p className="text-xs text-gold/70 font-display mb-1">Method</p><p className="text-ink/70 font-display font-bold">{(order.refundDetails.refundMethod || '').replace(/_/g, ' ').toUpperCase()}</p></div>
            </div>
          </div>
        )}

        {/* Info Cards */}
        <div className="grid md:grid-cols-3 gap-6 mb-6">
          {/* Shipping */}
          <div className="bg-obsidian border border-hairline rounded-lg p-6">
            <div className="flex items-center gap-2 mb-4">
              <MapPin className="h-4 w-4 text-gold" />
              <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">Shipping Address</h3>
            </div>
            <div className="font-display text-sm space-y-1">
              <p className="font-display text-ink tracking-[-0.01em]">{order.shippingAddress.fullName}</p>
              {streetLines(order.shippingAddress).map((line, i) => <p key={i} className="text-ink/70">{line}</p>)}
              <p className="text-ink/70">{order.shippingAddress.city}, {order.shippingAddress.state}</p>
              <p className="text-ink/70">{order.shippingAddress.postalCode}</p>
              <p className="text-ink-muted mt-2">{order.shippingAddress.phone}</p>
              {order.shippingAddress.alternatePhone && (
                <p className="text-ink-muted">Alt: {order.shippingAddress.alternatePhone}</p>
              )}
            </div>
          </div>

          {/* GST / business details — only on an order actually placed as a
              business purchase. The customer's own reason for wanting this is
              matching the order against their accounts, so the GSTIN is
              monospaced and the registered name is shown exactly as billed. */}
          {order.buyer?.type === 'enterprise' && (
            <div className="bg-obsidian border border-hairline rounded-lg p-6">
              <div className="flex items-center gap-2 mb-4">
                <Building2 className="h-4 w-4 text-gold" />
                <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">Billed To</h3>
              </div>
              <div className="font-display text-sm space-y-1">
                <p className="font-display text-ink tracking-[-0.01em]">{order.buyer.legalName}</p>
                {order.buyer.gstin && (
                  <p className="text-ink/70 font-mono text-xs tracking-wide">GSTIN {order.buyer.gstin}</p>
                )}
                {order.buyer.billingAddress?.addressLine1 && (
                  <>
                    <p className="text-ink/70 pt-1">{order.buyer.billingAddress.addressLine1}</p>
                    {order.buyer.billingAddress.addressLine2 && (
                      <p className="text-ink/70">{order.buyer.billingAddress.addressLine2}</p>
                    )}
                    <p className="text-ink/70">
                      {order.buyer.billingAddress.city}, {order.buyer.billingAddress.state}
                    </p>
                    <p className="text-ink/70">{order.buyer.billingAddress.postalCode}</p>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Payment */}
          <div className="bg-obsidian border border-hairline rounded-lg p-6">
            <div className="flex items-center gap-2 mb-4">
              <CreditCard className="h-4 w-4 text-gold" />
              <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">Payment Details</h3>
            </div>
            <div className="font-display text-sm space-y-3">
              {order.payment ? (
                <>
                  <div>
                    <p className="text-xs text-ink-muted mb-0.5">Method</p>
                    <p className="text-ink/70 font-display font-bold">{PAYMENT_METHOD_LABELS[(order.payment as any)?.paymentMethod] || (order.payment as any)?.paymentMethod || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-muted mb-0.5">Status</p>
                    <p className={`font-display font-bold ${
                      !(order.payment as any)?.status ? 'text-ink-muted' :
                      ['completed', 'success', 'paid'].includes((order.payment as any)?.status) ? 'text-green-700' :
                      (order.payment as any)?.status === 'pending' ? 'text-yellow-700' : 'text-red-600'
                    }`}>
                      {((order.payment as any)?.status || 'Unknown').charAt(0).toUpperCase() + ((order.payment as any)?.status || 'Unknown').slice(1)}
                    </p>
                  </div>
                  {(order.payment as any)?.status === 'failed' && (
                    <div className="mt-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-sm">
                      <div className="flex items-start gap-2 text-red-600">
                        <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                        <span className="font-display text-xs">Payment failed. Please verify your transaction or retry.</span>
                      </div>
                      {canRetryPayment(order) && (
                        <button onClick={handleRetryPayment} disabled={isPaymentProcessing} className="text-xs font-display font-bold text-red-600 hover:text-red-600 disabled:opacity-50 mt-2 ml-6 underline">
                          {isPaymentProcessing ? 'Processing...' : 'Retry Payment Now'}
                        </button>
                      )}
                    </div>
                  )}
                  {((order.payment as any)?.gatewayPaymentId || (order.payment as any)?.transactionId) && (
                    <div>
                      <p className="text-xs text-ink-muted mb-0.5">Transaction ID</p>
                      {/* gatewayPaymentId is what the capture actually writes; transactionId
                          only exists on legacy/offline rows. */}
                      <p className="font-mono text-xs text-ink/70">
                        {(order.payment as any)?.gatewayPaymentId || (order.payment as any)?.transactionId}
                      </p>
                    </div>
                  )}
                  <EmiPaymentNotice payment={order.payment as OrderPaymentSummary} tone="dark" />
                </>
              ) : (
                <p className="text-ink-muted">Payment information not available</p>
              )}
            </div>
          </div>

          {/* Order Summary */}
          <div className="bg-obsidian border border-hairline rounded-lg p-6">
            <div className="flex items-center gap-2 mb-4">
              <Package className="h-4 w-4 text-gold" />
              <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">Order Summary</h3>
            </div>
            <div className="font-display text-sm space-y-2">
              {/* Before GST, so Subtotal + Tax − Discount (+ Shipping) = Total. */}
              <div className="flex justify-between"><span className="text-ink-muted">Subtotal (before GST)</span><span className="text-ink/70">{(order.priceUpdate?.subtotalBeforeTax ?? order.subtotalBeforeTax) != null ? formatRupees((order.priceUpdate?.subtotalBeforeTax ?? order.subtotalBeforeTax) as number, { exact: true }) : '—'}</span></div>
              <div className="flex justify-between"><span className="text-ink-muted">Tax</span><span className="text-ink/70">{formatRupees((order.priceUpdate?.tax ?? order.tax ?? 0), { exact: true })}</span></div>
              {/* Itemised delivery fees from the order's own snapshot (older orders: one
                  Shipping row, "₹0 (no delivery fee)" when nothing was charged). */}
              <OrderDeliveryFees fees={order.deliveryFees} shippingCost={order.shippingCost} savings={order.savings ?? null}
                legacyNoChargeLabel={order.preOrder && order.preOrder.freight == null ? 'Billed with the balance' : undefined} />
              {(order.discount || 0) > 0 && (
                <div className="flex justify-between"><span className="text-ink-muted">{order.salesDiscount?.percent ? `Discount (${order.salesDiscount.percent}%)` : 'Discount'}</span><span className="text-green-700">-{formatRupees((order.discount || 0), { exact: true })}</span></div>
              )}
              <div className="flex justify-between border-t border-hairline pt-3 mt-3">
                <span className="font-display text-ink tracking-[-0.01em]">Total</span>
                <span className="text-xl font-display font-bold text-gold">{formatRupees((order.priceUpdate?.totalAmount ?? order.totalAmount ?? 0), { exact: true })}</span>
              </div>
              {order.priceUpdate && (
                <p className="text-xs text-ink-muted">
                  Includes the price change of {formatRupees(order.priceUpdate.added, { exact: true })} you paid us after ordering (GST {formatRupees(order.priceUpdate.gst, { exact: true })} included).
                </p>
              )}
              <GatewayOfferRows offer={order.gatewayOffer} />
              <OrderNetSummary net={order.net} tone="customer" />
              <CustomerExtraCharges orderId={order._id} extras={order.extraCharges} totals={order.extraChargeTotals} />
            </div>
          </div>
        </div>

        {/*
          Parcels, when this order arrives in more than one. Rendered ABOVE the item
          list because a customer opening this page mid-delivery is asking where their
          things are, not what they bought. Self-hiding for single-parcel orders.
        */}
        <OrderParcels
          orderId={order._id}
          itemNames={Object.fromEntries(
            order.items
              .filter((item) => item._id)
              // Flat string: the parcel list renders one label per line. Without the
              // variant, two lines of the same product are indistinguishable, so a
              // customer cannot tell which model is in which box.
              .map((item) => [
                String(item._id),
                variantDisplayName(item.name ?? item.product?.name, item.variantLabel),
              ]),
          )}
          rewardName={order.spinReward && !order.spinReward.voidedAt ? order.spinReward.name : null}
          cardClass={cardClass}
        />

        {/*
          Cancelled lines and the money coming back for them.

          Shown ABOVE the items for the same reason as the parcels: a customer who
          opened this page after a "we cancelled part of your order" email is asking
          where their money is, not what they bought.

          ⚠️ The amounts are read from the server's records — `productValuePaise` before
          the refund is sent, `amountPaise` after. Nothing here multiplies a price by a
          quantity: the line's list value is not what was paid once a coupon is in play,
          and showing that figure would promise a refund larger than the one arriving.
        */}
        {hasCancellations(order) && (
          <div className={cardClass}>
            <h2 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-4">
              Cancelled Items
            </h2>
            <div className="space-y-4">
              {(order.cancellations || []).map((cancellation) => {
                const refund = cancellation.refund;
                const paise = (refund?.amountPaise || 0) > 0
                  ? refund!.amountPaise!
                  : (refund?.productValuePaise || 0);
                const names = (cancellation.lines || []).map((l) => {
                  const item = order.items.find((i) => String(i._id) === String(l.itemId));
                  return `${item?.name || item?.product?.name || 'Item'} × ${l.quantity}`;
                });
                return (
                  <div key={cancellation._id} className="border-b border-hairline pb-4 last:border-b-0 last:pb-0">
                    <p className="text-ink/70 font-display text-sm">{names.join(', ')}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-display">
                      {cancellation.cancelledAt && (
                        <span className="text-ink-muted">
                          Cancelled {formatLongDateIST(cancellation.cancelledAt)}
                        </span>
                      )}
                      {/*
                        ⚠️ Only PROMISE money for a refund that is actually moving.

                        `productValuePaise` is computed for every cancellation, including
                        one on an order that was never paid — where the status is
                        `not_applicable` and nothing is owed. Falling back to it and
                        treating anything non-completed as "on its way" told a customer
                        "₹500.00 refund on its way" for money that was never taken, and
                        said the same after the gateway had REJECTED the refund.
                      */}
                      {(() => {
                        const status = refund?.status;
                        if (!paise || status === 'not_applicable') return null;
                        if (status === 'completed') {
                          return (
                            <span className="text-green-700 font-bold">
                              {formatRupees((paise / 100), { exact: true })} refunded
                            </span>
                          );
                        }
                        if (status === 'failed') {
                          // Say it plainly rather than silently: the customer is owed
                          // this and needs to know it has not arrived.
                          return (
                            <span className="text-red-600 font-bold">
                              {formatRupees((paise / 100), { exact: true })} refund failed — our team is on it
                            </span>
                          );
                        }
                        // processing — sent to the bank, genuinely on its way. pending — approved
                        // but not sent yet, so it must not claim to be moving.
                        return (
                          <span className="text-gold font-bold">
                            {formatRupees((paise / 100), { exact: true })} {status === 'processing' ? 'refund on its way' : 'refund being arranged'}
                          </span>
                        );
                      })()}
                      {refund?.completedAt && (
                        <span className="text-ink-muted">
                          {formatLongDateIST(refund.completedAt)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {(order.cancellations || []).some((c) => c.refund?.status && c.refund.status !== 'not_applicable') && (
              <p className="mt-4 text-[11px] text-ink-muted font-display">
                Refunds return to your original payment method and usually settle within 5–9 business days.
                The order total above is what was originally charged.
              </p>
            )}
          </div>
        )}

        {/* Order Items */}
        <div className={cardClass}>
          {/*
            Count includes the won goodie, because the customer sees it as a row in
            this list. `buildOrderLines` decides whether there IS one: only a physical
            `goodie` prize appears (a coupon or karma prize needs no packing), and a
            VOIDED reward — withdrawn when an order is cancelled or refunded — is
            dropped entirely for customers rather than dangled.
          */}
          <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-6">
            Order Items ({giftLines.length + order.items.length})
          </h3>
          <div className="space-y-4">
            {order.items.map((item, index) => {
              const product = item.product;
              // What was bought, as snapshotted on the order — a later rename or photo change
              // on the product must not rewrite a past order. Live data only fills gaps.
              const productName = item.name || product?.name || 'Unknown Product';
              const productImage = item.image || product?.images?.[0]?.url;
              return (
                <div key={item._id || index} className="flex gap-4 border-b border-hairline pb-4 last:border-b-0">
                  <div className="w-20 h-20 bg-obsidian-raised border border-hairline rounded-lg overflow-hidden shrink-0">
                    {productImage ? (
                      <img {...r2ImgProps(productImage, '96px')} onError={(e) => { retryWithoutSrcSet(e.currentTarget); }} alt={productName} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Package className="h-8 w-8 text-ink-muted" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    {product?._id ? (
                      <Link href={productUrl(product, '/products') || '/products'} className="font-display text-ink tracking-[-0.01em] hover:text-gold transition-colors line-clamp-2">
                        {productName}
                      </Link>
                    ) : (
                      <p className="font-display text-ink tracking-[-0.01em]">{productName}</p>
                    )}
                    {/*
                      WHICH MODEL they bought. Styled exactly as on /cart and
                      /checkout so one string follows the customer from cart to
                      order history and never appears to change. Snapshot only —
                      re-deriving it from the live product would let a later
                      variant rename rewrite a historical order.
                    */}
                    {item.variantLabel && (
                      <p className="text-[12px] uppercase tracking-[0.12em] text-gold mt-1 font-semibold">{item.variantLabel}</p>
                    )}
                    {(order.productChanges ?? []).filter((c) => c.lineId === String(item._id)).map((c) => (
                      <p key={c.at} className="text-ink-muted font-display text-xs mt-1">Changed from {c.from}, as agreed with you</p>
                    ))}
                    <p className="text-ink-muted font-display text-xs mt-1">Qty: {item.quantity}</p>
                    {priceByLine.get(String(item._id)) ? (
                      <>
                        <p className="text-ink-muted font-display text-xs">{formatRupees(priceByLine.get(String(item._id))!.unitPrice, { exact: true })} each</p>
                        <p className="text-ink-muted font-display text-[11px]">Updated price (was {formatRupees((item.price || 0), { exact: true })} each)</p>
                      </>
                    ) : (
                      <p className="text-ink-muted font-display text-xs">{formatRupees((item.price || 0), { exact: true })} each</p>
                    )}
                    {/*
                      Cancelled units on this line.

                      The row STAYS, with its original quantity and price. An order is
                      the record of what was bought and charged — hiding the line would
                      make the totals below unexplainable, since they are never rewritten
                      when something is cancelled. The refund is the adjustment, and it
                      is stated alongside.
                    */}
                    {(() => {
                      const cancelled = cancelledQuantityForItem(order, String(item._id));
                      if (!cancelled) return null;
                      const whole = cancelled >= (item.quantity || 0);
                      return (
                        <span className="mt-1.5 inline-block px-2 py-0.5 border border-red-500/40 text-red-600 rounded-full font-display font-bold text-[15px]">
                          {whole ? 'Cancelled' : `${cancelled} of ${item.quantity} cancelled`}
                        </span>
                      );
                    })()}
                    {/*
                      Where THIS line has got to. Renders nothing on an order with no
                      parcels, so every historical order looks exactly as it did.
                      Suppressed for a fully cancelled line: "Not shipped yet" beside
                      "Cancelled" reads like something is still coming.
                    */}
                    {cancelledQuantityForItem(order, String(item._id)) < (item.quantity || 0) && (
                      <ItemFulfilmentChip
                        state={fulfilmentStateForItem(order, String(item._id), item.quantity)}
                        deliveredAt={deliveredAtForItem(order, String(item._id))}
                      />
                    )}
                  </div>
                  <div className="text-right flex flex-col items-end gap-2 shrink-0">
                    <p className="font-display font-bold text-gold">{formatRupees(((item.price || 0) * (item.quantity || 0)), { exact: true })}</p>
                    {product?._id && !order.preOrder && (
                      <button onClick={() => handleBuyAgain(item)} disabled={addingToCart === item._id} className="flex items-center gap-1 text-[15px] text-gold hover:text-obsidian hover:bg-gold border border-gold/30 px-2 py-1 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed font-display font-bold">
                        {addingToCart === item._id ? <div className="w-3 h-3 border border-current border-t-transparent rounded-full animate-spin" /> : <ShoppingCart className="h-3 w-3" />}
                        Buy Again
                      </button>
                    )}
                    {/*
                      Reviewable once THIS item has arrived — not once the order has.

                      Gating on `order.status` was the same mistake the return window
                      already fixed above: a split order sits at `shipped` until its
                      LAST parcel lands, so an item delivered two weeks ago could not be
                      reviewed until an unrelated box turned up. Derived from the same
                      helper as the Return button so the two can never disagree.

                      `returned` still qualifies wholesale: an approved return moves the
                      whole order onto that stage, but the items the customer kept are
                      still reviewable. Legacy orders (no parcels) get `null` from the
                      helper and fall through to the order-level status, unchanged.
                    */}
                    {(() => {
                      const state = fulfilmentStateForItem(order, String(item._id), item.quantity);
                      // Parcels exist → they are the truth for this line. Only a
                      // parcel-less (legacy) order falls back to the order status,
                      // which is also the only case where that status is honest about
                      // every line at once.
                      return state === null
                        ? ['delivered', 'returned'].includes(order.status)
                        : state === 'delivered';
                    })() && product?._id && (
                      <button onClick={() => handleWriteReview(item)} className="flex items-center gap-1 text-[15px] text-gold hover:text-obsidian hover:bg-gold border border-gold/30 px-2 py-1 rounded-full transition-colors font-display font-bold">
                        <Star className="h-3 w-3" />
                        Review
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {/*
              The gift, as a row in the same list — quantity 1, FREE. Display only:
              `spinReward` is stored beside the order and contributes ₹0, so the
              totals in the summary are untouched. It is deliberately not returnable
              and not reviewable — the customer was never charged for it.
            */}
            {giftLines.map((line) => (
              <div key="spin-reward" className="flex gap-4 border-b border-hairline pb-4 last:border-b-0">
                <div className="w-20 h-20 bg-gold/10 border border-gold/30 rounded-lg overflow-hidden shrink-0">
                  {line.image ? (
                    <img {...r2ImgProps(line.image, '96px')} onError={(e) => { retryWithoutSrcSet(e.currentTarget); }} alt={line.name ?? 'Free gift'} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-3xl">🎁</div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-display text-ink tracking-[-0.01em]">{line.name}</p>
                  <span className="inline-block mt-1 px-2 py-0.5 bg-gold/20 border border-gold/40 text-gold font-display font-bold text-[15px] rounded-full">
                    🎁 Goodie — free gift
                  </span>
                  <p className="text-ink-muted font-display text-xs mt-1">Qty: {line.quantity}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-display font-bold text-gold">FREE</p>
                  <p className="text-ink-muted font-display text-[12px] uppercase tracking-[0.12em] mt-1 font-semibold">You won this</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Status History */}
        {order.statusHistory && order.statusHistory.length > 0 && (
          <div className={cardClass}>
            <button
              type="button"
              onClick={() => setShowTimeline((v) => !v)}
              aria-expanded={showTimeline}
              className="w-full flex items-center justify-between gap-2 group"
            >
              <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">
                Order Timeline
                <span className="ml-2 text-ink/40 normal-case tracking-normal">({order.statusHistory.length})</span>
              </h3>
              <ChevronDown className={`w-4 h-4 text-ink-muted transition-transform ${showTimeline ? 'rotate-180' : ''}`} />
            </button>
            <div className={`space-y-4 ${showTimeline ? 'mt-6' : 'hidden'}`}>
              {order.statusHistory.map((history, index) => (
                <div key={index} className="flex gap-4">
                  <div className="flex flex-col items-center">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center border ${getStatusColor(history.status)}`}>
                      {getStatusIcon(history.status)}
                    </div>
                    {index < order.statusHistory!.length - 1 && (
                      <div className="w-px h-12 bg-obsidian-raised my-1" />
                    )}
                  </div>
                  <div className="flex-1 pb-6">
                    <p className="font-display text-ink tracking-[-0.01em] text-sm">
                      {history.status.charAt(0).toUpperCase() + history.status.slice(1)}
                    </p>
                    <p className="text-xs text-ink-muted font-display mt-0.5">
                      {formatLongDateTimeIST(history.timestamp)}
                    </p>
                    {history.reason && <p className="text-xs text-ink/70 font-display mt-1">Reason: {cancellationReasonLabel(history.reason)}</p>}
                    {history.notes && <p className="text-xs text-ink/70 font-display mt-1">Notes: {history.notes}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <FaqSection place="order" />

        {showCancelDialog && order && (
          <CancelOrderModal
            orderId={order._id}
            orderNumber={customerOrderRef(order._id)}
            totalAmount={order.totalAmount}
            /* `order.payment` exists as soon as checkout opened Razorpay, paid or not;
               only a captured payment is refunded. */
            hasPayment={order.paymentStatus === 'paid'}
            /* On a part-shipped order the modal must promise only what will happen:
               the un-shipped items go, the parcel in transit still arrives. */
            scope={cancelScope === 'partial' ? 'partial' : 'full'}
            cancellableUnits={cancellableUnits}
            onClose={() => setShowCancelDialog(false)}
            onSuccess={() => fetchOrderDetail()}
          />
        )}
        {showReturnDialog && order && (
          <ReturnRequestModal
            orderId={order._id}
            orderNumber={customerOrderRef(order._id)}
            /*
              Only lines that are actually returnable. On a split order each line's
              window runs from the parcel it arrived in, so offering the whole order
              would let the customer build a request the server then rejects — after
              they had already picked a reason and uploaded evidence.
            */
            items={returnableItems}
            // Products only: a service line (installation) is never offered, so it must not
            // count as "left out" (on a debit-card EMI order that would block the return).
            excludedCount={order.items.filter((i) => i.custom !== true).length - returnableItems.length}
            deliveredAt={oldestReturnableDelivery ?? ''}
            // Debit-card EMI is all-or-nothing at the bank; the form says so up front
            // rather than letting the customer find out after we've collected the goods.
            fullRefundOnly={(order.payment as OrderPaymentSummary)?.fullRefundOnly ?? false}
            paidByLabel={(order.payment as OrderPaymentSummary)?.emiPlanLabel ?? null}
            onClose={() => setShowReturnDialog(false)}
            onSuccess={() => {
              fetchOrderDetail();
              queryClient.invalidateQueries({ queryKey: customerReturnKeys.forOrder(order._id) });
            }}
          />
        )}
        {showReviewDialog && selectedItemForReview && order && (
          <WriteReviewModal productId={selectedItemForReview.product?._id || ''} productName={selectedItemForReview.product?.name || selectedItemForReview.name || ''} productImage={selectedItemForReview.product?.images?.[0]?.url || selectedItemForReview.image} orderId={order._id} onClose={() => setShowReviewDialog(false)} onSuccess={() => {}} />
        )}
      </div>
    </div>
  );
}
