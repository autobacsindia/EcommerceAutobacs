/**
 * Delivery wording for the product page, cards and cart — FORMATTING ONLY.
 *
 * Every number comes from the server: the delivery window per product from
 * GET /delivery-fees/estimates (Back-end/server/utils/deliveryWindow.js), whether
 * fees are charged from GET /delivery-fees/public, the ₹0-delivery card waivers from
 * GET /delivery-fees/card-waivers, and the cart's actual fee from the checkout quote.
 * Mirrors the website's lib/deliveryWindow.ts, lib/storePolicies.ts and
 * hooks/queries/useDeliveryFeesPublic.ts.
 *
 * Pure: no React, the clock is passed in.
 */

export interface DeliveryWindow {
  minDays: number;
  maxDays: number;
  heavy: boolean;
}

/** Mirrors MAX_DELIVERY_ESTIMATE_IDS / MAX_CARD_FEE_IDS on the server. */
export const MAX_DELIVERY_IDS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** "7–10 days" */
export function windowDays(w: Pick<DeliveryWindow, 'minDays' | 'maxDays'>): string {
  return w.minDays === w.maxDays ? `${w.maxDays} days` : `${w.minDays}–${w.maxDays} days`;
}

/**
 * The calendar day in India `days` after `now`, pushed past a Sunday (couriers do
 * not deliver then), as a UTC-midnight Date of that India day.
 */
export function istDayPlus(now: number, days: number): Date {
  const ist = new Date(now + IST_OFFSET_MS);
  const day = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) + days * DAY_MS);
  return day.getUTCDay() === 0 ? new Date(day.getTime() + DAY_MS) : day;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Wed 2 Dec" — built by hand: Hermes' Intl support varies by build. */
export const dayLabel = (d: Date) => `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;

/** "Wed 2 Dec – Sat 5 Dec" for an order placed at `now`. */
export function windowDates(w: Pick<DeliveryWindow, 'minDays' | 'maxDays'>, now: number): string {
  return `${dayLabel(istDayPlus(now, w.minDays))} – ${dayLabel(istDayPlus(now, w.maxDays))}`;
}

/** A server window, or null for anything malformed (never a guessed window). */
export function toWindow(raw: unknown): DeliveryWindow | null {
  const r = raw as { minDays?: unknown; maxDays?: unknown; heavy?: unknown } | null;
  const min = Number(r?.minDays);
  const max = Number(r?.maxDays);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) return null;
  return { minDays: Math.round(min), maxDays: Math.round(max), heavy: r?.heavy === true };
}

/** GET /delivery-fees/public, trimmed. */
export interface PublicDeliveryFees {
  /** Fees are charged online at checkout; false = no delivery fee at all. */
  chargeAtCheckout: boolean;
  offer: { code: string; live: boolean; endsAt: string | null };
}

export function toPublicDeliveryFees(raw: unknown): PublicDeliveryFees | null {
  const r = raw as { chargeAtCheckout?: unknown; offer?: { code?: unknown; live?: unknown; endsAt?: unknown } } | null;
  if (!r || typeof r !== 'object') return null;
  return {
    chargeAtCheckout: r.chargeAtCheckout === true,
    offer: {
      code: typeof r.offer?.code === 'string' ? r.offer.code : '',
      live: r.offer?.live === true,
      endsAt: typeof r.offer?.endsAt === 'string' ? r.offer.endsAt : null,
    },
  };
}

/** The ₹0-delivery offer is on right now (fees on, switch on, not past its end). */
export function deliveryOfferLive(fees: PublicDeliveryFees | null | undefined, now: number = Date.now()): boolean {
  return Boolean(
    fees?.chargeAtCheckout && fees.offer.live && (!fees.offer.endsAt || Date.parse(fees.offer.endsAt) > now),
  );
}

/** "Delivery fees shown at checkout" / "No delivery fee" (website shippingStatement). */
export function shippingStatement(chargeAtCheckout: boolean): string {
  return chargeAtCheckout ? 'Delivery fees shown at checkout' : 'No delivery fee';
}

/**
 * Product ids the server says get ₹0 delivery right now. The server only sends a
 * waiver for products orderable now while the offer is live; anything else is ignored.
 */
export function zeroDeliveryIds(raw: unknown): Set<string> {
  const r = raw as { live?: unknown; products?: Record<string, { total?: unknown }> } | null;
  const out = new Set<string>();
  if (!r || r.live !== true || !r.products || typeof r.products !== 'object') return out;
  for (const [id, w] of Object.entries(r.products)) {
    if (w && typeof w === 'object') out.add(id);
  }
  return out;
}

/** Unique, non-empty ids capped at the server's limit — one request per list. */
export function idsForRequest(ids: string[]): string[] {
  return [...new Set(ids.filter(Boolean))].slice(0, MAX_DELIVERY_IDS);
}
