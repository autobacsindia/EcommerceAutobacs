import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import ShipsFromCard, { type ShipsFromInfo } from '@/components/orders/ShipsFromCard';
import { CheckCircle, Package, Truck } from 'lucide-react';
import { serverFetch } from '@/lib/server-api';
import { formatPriceINR } from '@/utils/priceFormatter';
import { GOOGLE_ADS_PURCHASE_SEND_TO } from '@/lib/googleAds';
import { buildPurchasePayload, itemName } from './purchase';
import PurchaseTracker from './PurchaseTracker';
import SpinSection from '@/components/spin/SpinSection';
import ConversionFallback from './ConversionFallback';
import OrderCelebration from '@/components/festival/OrderCelebration';
import { formatLongDateIST } from '@/lib/datetime';
import { GENERAL_DELIVERY_COPY } from '@/lib/deliveryWindow';
import OrderMoment from '@/components/orders/OrderMoment';
import type { OrderMomentData } from '@/components/orders/orderMomentCopy';
import { customerOrderRef } from '@/lib/orderRef';

// Transactional, per-user page — never index it.
export const metadata: Metadata = {
  title: 'Order Confirmed',
  robots: { index: false, follow: false },
};

// Order details change (payment confirmation lands async via webhook), so this
// page must render per-request with the live auth cookie — never statically.
export const dynamic = 'force-dynamic';

// ── Minimal shape of GET /orders/:id we rely on here ────────────────────────
// NOTE: all money fields are in RUPEES (not paise) — see Order model. The gtag
// value therefore uses the amounts as-is, with NO /100 conversion.
interface OrderItem {
  _id?: string;
  product?: { _id?: string; name?: string; images?: Array<{ url: string }> } | string | null;
  name?: string;
  image?: string;
  price: number; // rupees
  quantity: number;
  /** Meta catalogue content_id (backend-computed, matches the feed). */
  metaContentId?: string;
}

interface OrderResponse {
  success: boolean;
  order: {
    _id: string;
    orderNumber?: string;
    status: string;
    paymentStatus?: string;
    totalAmount: number; // rupees
    items: OrderItem[];
    estimatedDelivery?: string;
    createdAt: string;
    /** Server-chosen from confirmed state (Back-end utils/orderMoment.js); null while payment is unconfirmed. */
    moment?: OrderMomentData | null;
    /** Ships from / to (server's words). Absent while switched off. */
    shipsFrom?: ShipsFromInfo | null;
  };
}

export default async function OrderSuccessPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;

  // Auth is an httpOnly `accessToken` cookie. The backend's protect middleware
  // also accepts it as a Bearer token, which is how serverFetch forwards it.
  const accessToken = (await cookies()).get('accessToken')?.value;
  if (!accessToken) {
    redirect(`/login?redirect=/order/${orderId}/success`);
  }

  let data: OrderResponse;
  try {
    data = await serverFetch<OrderResponse>(`/orders/${orderId}`, {
      token: accessToken,
      // Never cache a user's order response.
      cache: 'no-store',
    });
  } catch {
    // SSR fetch failed — most often an access token that expired between payment
    // and this render, which a server component cannot refresh. Hand off to the
    // client, which re-fetches WITH token refresh and still fires the (payment-
    // gated) conversion — instead of redirecting away and silently losing it.
    return <ConversionFallback orderId={orderId} />;
  }

  const order = data.order;

  // Build the Google Ads purchase payload (rupee math + numeric guards live in
  // the shared builder) and hand it to the client tracker, which fires it once
  // for genuinely-paid orders only.
  const purchase = buildPurchasePayload(order, GOOGLE_ADS_PURCHASE_SEND_TO);

  // Meta Pixel Purchase line items — content_ids come from the backend so they
  // match the catalogue feed; only items with a resolved id are included.
  const metaItems = (order.items ?? [])
    .filter((item) => item.metaContentId)
    .map((item) => ({
      id: item.metaContentId as string,
      quantity: item.quantity ?? 1,
      item_price: Number(item.price) || 0,
    }));

  // Server-rendered: without an explicit IST zone this took the container's
  // timezone (UTC on Vercel) and showed the customer the wrong delivery day.
  const estimatedDelivery = formatLongDateIST(
    order.estimatedDelivery,
    GENERAL_DELIVERY_COPY
  );

  return (
    <div className="min-h-screen bg-obsidian-deep py-16">
      {/* Client child: fires gtag('event','purchase', …) once, for paid orders
          only. Keyed on the order id so a client-side nav to another success
          page remounts it and re-evaluates. */}
      <PurchaseTracker
        key={order._id}
        orderId={order._id}
        purchase={purchase}
        metaItems={metaItems}
        metaValue={order.totalAmount}
        paymentStatus={order.paymentStatus}
        orderStatus={order.status}
      />

      {/* Festival fireworks + greeting: once per order, only when the server says
          PAID. Null outside a festival. Never blocks the receipt below. */}
      <OrderCelebration
        key={`celebrate-${order._id}`}
        orderId={order._id}
        paymentStatus={order.paymentStatus}
        orderStatus={order.status}
      />

      <div className="max-w-2xl mx-auto px-4">
        {/* Header — the order-moment picture once the server has confirmed the order
            (or its payment failed); the plain header while confirmation is pending. */}
        {order.moment ? (
          <div className="mb-10">
            <OrderMoment orderId={order._id} moment={order.moment} replayable />
            <p className="mt-4 text-center text-ink/70 font-display">
              Order <span className="text-gold font-bold">{customerOrderRef(order._id)}</span>
            </p>
          </div>
        ) : (
        <div className="text-center mb-10">
          <div className="bg-green-500/10 border border-green-500/30 rounded-full w-24 h-24 flex items-center justify-center mx-auto mb-6">
            <CheckCircle className="h-12 w-12 text-green-700" />
          </div>
          <p className="font-display text-[12px] uppercase tracking-[0.12em] text-gold mb-2 font-semibold">Confirmed</p>
          <h1 className="text-3xl font-display font-bold text-ink tracking-[-0.01em] mb-3">
            Thank you for your order
          </h1>
          <p className="text-ink/70 font-display">
            Order <span className="text-gold font-bold">{customerOrderRef(order._id)}</span> is being processed.
          </p>
        </div>
        )}

        {/* Estimated delivery */}
        <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-6 flex items-center gap-3">
          <Truck className="h-5 w-5 text-gold shrink-0" />
          <div>
            <p className="text-[12px] text-ink-muted font-display uppercase tracking-[0.12em] mb-0.5 font-semibold">Estimated Delivery</p>
            <p className="text-ink/80 font-display font-bold text-sm">{estimatedDelivery}</p>
          </div>
        </div>

        {order.shipsFrom && (
          <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-6">
            <ShipsFromCard info={order.shipsFrom} />
          </div>
        )}

        {/* Items */}
        <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-6">
          <h2 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-5">
            Items ({order.items.length})
          </h2>
          <div className="space-y-4">
            {order.items.map((item, index) => {
              const name = itemName(item);
              const image =
                (typeof item.product === 'object' && item.product?.images?.[0]?.url) || item.image;
              return (
                <div
                  key={item._id || index}
                  className="flex gap-4 border-b border-hairline pb-4 last:border-b-0 last:pb-0"
                >
                  <div className="w-16 h-16 bg-obsidian-raised border border-hairline rounded-lg overflow-hidden shrink-0">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={image} alt={name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Package className="h-6 w-6 text-ink-muted" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-display text-ink tracking-[-0.01em] line-clamp-2">{name}</p>
                    <p className="text-ink-muted font-display text-xs mt-1">Qty: {item.quantity}</p>
                  </div>
                  <p className="font-display font-bold text-gold shrink-0">{formatPriceINR(item.price * item.quantity)}</p>
                </div>
              );
            })}
          </div>

          <div className="flex justify-between border-t border-hairline pt-4 mt-4">
            <span className="font-display text-ink tracking-[-0.01em]">Total Paid</span>
            <span className="text-xl font-display font-bold text-gold">{formatPriceINR(order.totalAmount)}</span>
          </div>
        </div>

        {/*
          Spin-to-Win. The CARD is mounted below the confirmation summary on purpose: the
          order confirmation is the job of this page, and the game must never displace the
          receipt the customer came for. The wheel itself opens in a dismissible dialog
          over the top — it was missed entirely down here — but the dialog is never gated:
          Escape, backdrop or close all return the customer to their order, and the card
          keeps the prize and its coupon code reachable afterwards.

          Renders nothing at all when there is no live campaign, when the order is not
          eligible, or on any error — a confirmation page must never show a broken widget
          over a successful order.
        */}
        <SpinSection orderId={order._id} />

        {/* Actions */}
        <div className="mt-8 flex flex-col sm:flex-row gap-4 justify-center">
          <Link
            href={`/orders/${order._id}`}
            className="bg-gold hover:opacity-90 text-white font-display font-bold px-6 py-3 rounded-full transition-colors text-center"
          >
            View Order Details
          </Link>
          <Link
            href="/products"
            className="bg-obsidian-raised border border-hairline text-ink/70 hover:text-ink font-display font-bold px-6 py-3 rounded-full transition-colors text-center"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    </div>
  );
}
