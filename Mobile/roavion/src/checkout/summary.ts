/**
 * Checkout money, display side only.
 *
 * THE MONEY RULE: the app never works out a price. It asks the server for a quote
 * (POST /checkout/quote) with the cart, the coupon on the cart, the Karma Points the
 * customer chose and the delivery PIN, and shows what comes back. Placing the order
 * sends the same coupon + points INTENT and the server prices it again from scratch
 * (services/orderService.js), rejecting a coupon that no longer applies.
 *
 * Everything here is a pure function so it can be unit-tested without React.
 */

import { parseShipsFrom, type ShipsFromInfo } from '../orders/shipsFromInfo';
import { pts } from '../account/karmaRules';

/** The server's quote, trimmed to what the app shows. Amounts are rupees. */
export interface CheckoutQuote {
  subtotalBeforeTax: number;
  couponDiscount: number;
  karmaDiscount: number;
  karmaPointsUsed: number;
  maxRedeemablePoints: number;
  tax: number;
  shippingCost: number;
  /** Delivery fees are on, but no PIN was given yet, so they are not known. */
  deliveryNeedsPin: boolean;
  /** Delivery fees the server waived (offer / free-delivery coupon). */
  deliveryWaived: number;
  totalAmount: number;
  appliedCoupon: string | null;
  couponError: string | null;
  /** Which refusal it is; 'affiliate_no_discount' is not one (see couponRefusal). */
  couponErrorCode: string | null;
  /** false = business (B2B) buyer: no coupons or points. */
  offersAllowed: boolean;
  /** Where it ships from and why delivery costs what it does (server's words); null before a PIN or while switched off. */
  shipsFrom: ShipsFromInfo | null;
}

type Num = number | null | undefined;
const n = (v: Num) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Map the raw server quote. Missing fields read as "nothing", never as a guess. */
export function toCheckoutQuote(raw: Record<string, unknown> | null | undefined): CheckoutQuote {
  const q = (raw ?? {}) as Record<string, any>;
  const fees = q.deliveryFees as { needsPin?: boolean } | null | undefined;
  return {
    subtotalBeforeTax: n(q.subtotalBeforeTax ?? q.subtotal),
    couponDiscount: n(q.couponDiscount),
    karmaDiscount: n(q.karmaDiscount),
    karmaPointsUsed: n(q.karmaPointsUsed),
    maxRedeemablePoints: n(q.maxRedeemablePoints),
    tax: n(q.tax),
    shippingCost: n(q.shippingCost),
    deliveryNeedsPin: Boolean(fees?.needsPin),
    deliveryWaived: n(q.savings?.deliveryFees),
    totalAmount: n(q.totalAmount),
    appliedCoupon: typeof q.appliedCoupon?.code === 'string' ? q.appliedCoupon.code : null,
    couponError: typeof q.couponError === 'string' && q.couponError ? q.couponError : null,
    couponErrorCode: typeof q.couponErrorCode === 'string' && q.couponErrorCode ? q.couponErrorCode : null,
    offersAllowed: q.offersAllowed !== false,
    shipsFrom: parseShipsFrom(q.shipsFrom),
  };
}

type CouponAnswer = Pick<CheckoutQuote, 'couponError' | 'couponErrorCode'> | null | undefined;

/**
 * Why the server refuses the coupon on the cart, or null (the website's couponRefusal).
 *
 * 'affiliate_no_discount' is not a refusal: the order goes through at full price and
 * the code still credits whoever referred the customer, so it must never stop checkout.
 */
export function couponRefusal(quote: CouponAnswer): string | null {
  if (!quote?.couponError || quote.couponErrorCode === 'affiliate_no_discount') return null;
  return quote.couponError;
}

/** The calm line for a referral code that gives no discount this time, or null. */
export function referralNote(quote: CouponAnswer, code: string | null): string | null {
  if (!code || !quote?.couponError || quote.couponErrorCode !== 'affiliate_no_discount') return null;
  return `${quote.couponError} — no discount on this order, but ${code} still credits whoever referred you.`;
}

export interface SummaryRow {
  key: string;
  label: string;
  /** Already formatted by the caller's `money`; `null` = show the note instead. */
  amount: number | null;
  note?: string;
  tone?: 'saving' | 'muted';
}

/** The rows under "Order summary", in the website's order, so they add up to the total. */
export function summaryRows(q: CheckoutQuote): SummaryRow[] {
  const rows: SummaryRow[] = [{ key: 'items', label: 'Items (before GST)', amount: q.subtotalBeforeTax }];
  if (q.couponDiscount > 0) {
    rows.push({ key: 'coupon', label: `Coupon (${q.appliedCoupon ?? 'applied'})`, amount: -q.couponDiscount, tone: 'saving' });
  }
  if (q.karmaDiscount > 0) {
    rows.push({ key: 'karma', label: `Karma Points (${pts(q.karmaPointsUsed)})`, amount: -q.karmaDiscount, tone: 'saving' });
  }
  rows.push({ key: 'gst', label: 'GST (18%)', amount: q.tax, tone: 'muted' });
  if (q.deliveryNeedsPin) {
    rows.push({ key: 'delivery', label: 'Delivery', amount: null, note: 'Enter your PIN code' });
  } else if (q.shippingCost > 0) {
    rows.push({ key: 'delivery', label: 'Delivery', amount: q.shippingCost });
  } else {
    rows.push({ key: 'delivery', label: 'Delivery', amount: null, note: q.deliveryWaived > 0 ? 'Free (offer)' : 'Free', tone: 'saving' });
  }
  return rows;
}

/** A PIN the server will price delivery for (Indian PINs never start with 0). */
export const isDeliveryPin = (pin: string): boolean => /^[1-9]\d{5}$/.test(pin.trim());

/**
 * How many points to ASK the server for. "Use my points" asks for the most the
 * server said this order can take; the server clamps again (balance, minimum,
 * % cap) when it prices, so a stale number can only ever be lowered, not raised.
 */
export function pointsToRequest(useKarma: boolean, maxRedeemable: number): number {
  if (!useKarma) return 0;
  return Math.max(0, Math.floor(n(maxRedeemable)));
}

/** The coupon box: normalise what was typed the way the server does. */
export function normaliseCoupon(input: string): string {
  return input.trim().toUpperCase();
}

/** The body for POST /checkout/quote (delivery fees are never sent, only the PIN). */
export function quoteBody(args: {
  items: { productId: string; variantId?: string | null; quantity: number }[];
  couponCode: string | null;
  redeemKarmaPoints: number;
  pin: string;
}): Record<string, unknown> {
  return {
    items: args.items.map((i) => ({
      product: i.productId,
      quantity: i.quantity,
      ...(i.variantId ? { variantId: i.variantId } : {}),
    })),
    ...(args.couponCode ? { couponCode: args.couponCode } : {}),
    redeemKarmaPoints: Math.max(0, Math.floor(args.redeemKarmaPoints || 0)),
    ...(isDeliveryPin(args.pin) ? { deliveryPin: args.pin.trim() } : {}),
  };
}

/**
 * Rupees with paise when there are any ("₹1,123.50"), so the rows add up to the
 * total exactly. A discount shows as "− ₹100".
 */
export function rupeesExact(amount: number): string {
  const v = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(v);
  const text = `₹${abs.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(abs) ? 0 : 2, maximumFractionDigits: 2 })}`;
  return v < 0 ? `− ${text}` : text;
}
