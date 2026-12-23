'use client';

import type { ShipsFromInfo } from '@/components/orders/ShipsFromCard';
import { useEffect, useRef, useState } from 'react';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { isValidPinCode } from '@/lib/utils';

export interface CheckoutQuote {
  /** GST-inclusive goods subtotal (what the line prices add up to). */
  subtotal: number;
  /**
   * What a summary's "Subtotal" row prints: the subtotal before the GST inside it,
   * so Subtotal − discounts + GST + shipping = total. Server-computed; optional only
   * so a page served while the API is mid-deploy shows "—" instead of a wrong sum.
   */
  subtotalBeforeTax?: number;
  couponDiscount: number;
  /** The account type the server priced this for (absent from an older API). */
  accountType?: 'individual' | 'enterprise';
  /** false = business (B2B) buyer: no coupons, festival offer, karma or ₹0-delivery offer. */
  offersAllowed?: boolean;
  freeShippingApplied: boolean;
  karmaDiscount: number;
  discount: number;
  /** Delivery fees CHARGED (0 when waived, or while fees are switched off). */
  shippingCost: number;
  /**
   * Itemised delivery fees + the Black Friday offer, server-computed. null while the
   * shop has fees switched off (then no delivery fee is charged; nothing is collected at the door).
   * Optional so a page served mid-deploy still type-checks the old shape.
   */
  deliveryFees?: DeliveryFeesQuote | null;
  /** Ships from / to, and why delivery costs what it does (server's words). Absent before a PIN or while switched off. */
  shipsFrom?: ShipsFromInfo | null;
  tax: number;
  totalAmount: number;
  appliedCoupon: { code: string; type: string; value: number } | null;
  /** Present only when the applied coupon is a campaign's managed coupon. */
  appliedCampaign: {
    id: string; slug: string; name: string;
    /** All three are null under the PER-PRODUCT ladder — there is no single cart-wide
     *  rung there; each line carries its own rate in `discountLines`. */
    tierId: string | null; tierLabel: string | null; percent: number | null;
  } | null;
  /**
   * Per-line discount breakdown — present only when the applied coupon is priced by a
   * campaign's PER-PRODUCT tier ladder, null otherwise. Server-computed: the browser
   * displays these numbers and never derives them, because money is confirmed by the
   * server before the UI commits to it.
   */
  discountLines: {
    product: string;
    variantId: string | null;
    name: string;
    quantity: number;
    linePaise: number;
    tierCode: string | null;
    tierLabel: string | null;
    percent: number;
    /** The product was already sold below its MRP when the cart was priced. */
    alreadyOnSale: boolean;
    /** True only when being on offer actually REDUCED this line's rate. */
    onSaleCapped: boolean;
    discountPaise: number;
  }[] | null;
  /**
   * What to celebrate, resolved server-side. `catalog` is what the buyer already saves
   * against MRP before any code is typed; `coupon` and `karma` are what the code and
   * their points added. The browser renders these; it never adds them up itself.
   */
  savings: {
    catalog: number;
    /** What the festival (Diwali) offer saved beyond any existing sale. Optional only
     *  so a page served while the API is mid-deploy still type-checks the old shape. */
    festival?: number;
    coupon: number;
    karma: number;
    /** Goods discount: MRP − price + festival + coupon + karma (server). */
    discount?: number;
    /** Delivery fees the Black Friday offer / a free-delivery coupon waived (server). */
    deliveryFees?: number;
    total: number;
  };
  /**
   * Lines the festival (Diwali) price offer applied to — server-computed. The cart and
   * checkout render these figures; the browser never derives them. Empty/absent when
   * the offer is off. Prices are per unit, rupees; `finalPrice` is what is charged.
   */
  festivalOfferLines?: FestivalOfferQuoteLine[];
  /**
   * Every line as the server priced it — the unit price and line total `subtotal` is
   * the sum of. The cart and checkout print these rather than the price stored on the
   * cart line, which goes stale when the catalogue price is edited. Optional only so a
   * page served while the API is mid-deploy still type-checks the old shape.
   */
  lines?: QuoteLine[];
  couponError: string | null;
  /**
   * Machine key for the CLASS of coupon refusal — 'campaign' when the applied code
   * belongs to a promotional campaign this customer cannot use, null otherwise.
   *
   * Branch on this, never on `couponError`, which is finished prose. It exists so the
   * cart can tell a refusal the customer can act on (below the minimum, cart too small)
   * from one they cannot — an offer that was never theirs — and quietly drop the latter
   * instead of parking a permanent red error under the promo box.
   */
  couponErrorCode: string | null;
  /**
   * An affiliate discount available to this buyer but NOT applied.
   *
   * Present only when they arrived on a referral link (`?ref=`), have typed no code, and
   * that affiliate's coupon would actually discount this cart. Server-computed — the
   * figure is produced by the same function that would price it for real, so what is
   * offered is what they would get.
   *
   * NEVER auto-applied. There is one coupon slot, and silently spending it on a code the
   * buyer did not ask for could displace a better one they were about to type.
   */
  suggestedCoupon: { code: string; estimatedDiscount: number; freeShipping: boolean } | null;
  karmaPointsUsed: number;
  karmaPointValue: number;
  maxRedeemablePoints: number;
}

export interface QuoteLine {
  product: string;
  variantId: string | null;
  quantity: number;
  /** Current price per unit, rupees — including any festival offer. */
  unitPrice: number;
  /** unitPrice × quantity, computed by the server. */
  lineTotal: number;
}

export interface FestivalOfferQuoteLine {
  product: string;
  variantId: string | null;
  quantity: number;
  percent: number;
  /** The price the % was taken from (MRP, or the selling price). */
  basePrice: number;
  priceBeforeOffer: number;
  discount: number;
  finalPrice: number;
  /** M.R.P. per unit when it is above the pre-Diwali price, else null. Display only. */
  mrp?: number | null;
}

export interface DeliveryFeeLine {
  // 'insurance' is no longer charged (2026-11-20) but orders placed before carry it.
  code: 'shipping' | 'packing' | 'handling' | 'docket' | 'fuel' | 'remote' | 'insurance' | 'payment' | 'gst';
  label: string;
  amount: number;
}

export interface DeliveryFeesQuote {
  /** No valid PIN yet: no fees are shown or charged until one is entered. */
  needsPin?: boolean;
  /** The PIN the fees were priced for. */
  pin: string | null;
  /** India Post place for the PIN; null when the PIN is not in the location table. */
  place?: { district: string | null; state: string | null } | null;
  /** Straight-line km from the dispatch point; null = unknown (highest band used). */
  distanceKm?: number | null;
  /** Dispatch point name, e.g. "Delhi". */
  origin?: string;
  /** true/false once a PIN is known; null = not known yet (remote fee not included). */
  remote: boolean | null;
  mode: 'courier' | 'freight' | null;
  chargedKg: number | null;
  /** A box size was not measured, so a standard box was used. */
  estimated: boolean;
  /** % GST added on the fees (0 = none). */
  gstOnFees: number;
  lines: DeliveryFeeLine[];
  /** All fees before any waiver. */
  total: number;
  offer: {
    code: string;
    /** The Black Friday offer is live right now (server clock). */
    available: boolean;
    /** This quote was asked for with the offer. */
    requested: boolean;
    /** Every fee is ₹0 on this quote. */
    applied: boolean;
    saving: number;
    /** 'offer_ended' when it was asked for but is no longer live. */
    error: string | null;
  };
}

export interface QuoteItem { product: string; quantity: number; variantId?: string | null }

/**
 * Debounced live price breakdown for the checkout (coupon + karma preview).
 * Mirrors the server's authoritative pricing — the order is recomputed server-side
 * at creation, so this drives display only. Stale responses are discarded by sequence.
 */
export interface QuoteDeliveryOptions {
  /** Delivery PIN — prices the remote-area fee. Omit on the cart page. */
  deliveryPin?: string;
  /** The customer tapped "Apply Black Friday offer". The server decides if it applies. */
  applyDeliveryFeeOffer?: boolean;
  /**
   * "Buying for a business" ticked on this order. Sent so the preview matches the
   * order: the server can only REMOVE offers for it, never add them. A business
   * ACCOUNT is read by the server from the database regardless.
   */
  buyerType?: 'individual' | 'enterprise';
}

export function useCheckoutQuote(
  items: QuoteItem[],
  couponCode: string | undefined,
  redeemKarmaPoints: number,
  { deliveryPin, applyDeliveryFeeOffer = false, buyerType }: QuoteDeliveryOptions = {},
) {
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  /*
    Which coupon code the CURRENT `quote` was actually priced with.

    Needed because `quote` is deliberately retained across a coupon change — it is not
    cleared while the 350 ms debounce and the request that follows it are in flight, so
    the totals on screen do not flicker to nothing on every keystroke. The consequence is
    that for a moment `quote.couponError` / `couponErrorCode` describe the PREVIOUS code,
    and a caller acting on them would act on the wrong coupon. Anything that makes a
    DECISION from the coupon fields must check this first.
  */
  const [quotedCouponCode, setQuotedCouponCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const itemsKey = JSON.stringify(items);

  useEffect(() => {
    if (!items.length) { setQuote(null); return; }
    const seq = ++seqRef.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await apiClient.post<{ success: boolean; quote: CheckoutQuote }>(
          API_ENDPOINTS.CHECKOUT_QUOTE,
          {
            items,
            couponCode: couponCode || undefined,
            redeemKarmaPoints,
            // Shipping is never sent: the server computes every delivery fee itself.
            ...(isValidPinCode(deliveryPin) ? { deliveryPin } : {}),
            applyDeliveryFeeOffer,
            ...(buyerType ? { buyer: { type: buyerType } } : {}),
          },
        );
        if (seq !== seqRef.current) return; // a newer request superseded this one
        setQuote(res.quote);
        setQuotedCouponCode(couponCode || null);
        setError(null);
      } catch (err: any) {
        if (seq !== seqRef.current) return;
        setError(err?.message || 'Failed to price cart');
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, couponCode, redeemKarmaPoints, deliveryPin, applyDeliveryFeeOffer, buyerType]);

  return { quote, quotedCouponCode, loading, error };
}
