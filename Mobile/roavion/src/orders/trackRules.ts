/**
 * Track a parcel by its tracking number (GET /orders/track/:number) — the app
 * twin of the website's /track page. Public and privacy-limited on the server:
 * it answers with the status, the courier's scans and the destination town only.
 * Pure: no React Native imports.
 */
import { parseMoment } from './momentParse';
import type { OrderMomentData } from './momentCopy';
import { parseShipsFrom, type ShipsFromInfo } from './shipsFromInfo';

/** Same rule as the website's trackingService.validateTrackingNumber. Returns '' when fine. */
export function trackingNumberProblem(raw: string): string {
  const t = raw.trim();
  if (!t) return 'Enter your tracking number.';
  if (t.length < 3) return 'Tracking number is too short.';
  if (t.length > 80) return 'Tracking number is too long.';
  // Couriers use / and - too (Kallada: "KLPM001/524034"); the server decides the rest.
  if (!/[A-Z0-9]/i.test(t)) return 'Tracking number must contain letters or numbers.';
  return '';
}

export interface TrackEvent {
  status: string;
  location: string;
  description: string;
  at: string;
}

export interface TrackResult {
  trackingNumber: string;
  orderNumber: string;
  courier: string;
  courierUrl: string;
  status: string;
  estimatedDelivery: string | null;
  deliveredAt: string | null;
  destination: string;
  events: TrackEvent[];
  moment: OrderMomentData | null;
  shipsFrom: ShipsFromInfo | null;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function toTrackResult(res: Record<string, unknown> | null | undefined): TrackResult | null {
  const trackingNumber = str(res?.trackingNumber);
  if (!res || !trackingNumber) return null;
  const carrier = res.carrier && typeof res.carrier === 'object' ? (res.carrier as Record<string, unknown>) : {};
  const dest = res.destination && typeof res.destination === 'object' ? (res.destination as Record<string, unknown>) : {};
  const events = (Array.isArray(res.events) ? res.events : [])
    .map((e) => (e && typeof e === 'object' ? (e as Record<string, unknown>) : null))
    .filter((e): e is Record<string, unknown> => e !== null)
    .map((e) => ({ status: str(e.status), location: str(e.location), description: str(e.description), at: str(e.timestamp) }))
    // Newest first, whatever order the server used.
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  return {
    trackingNumber,
    orderNumber: str(res.orderNumber),
    courier: str(carrier.name),
    courierUrl: /^https:\/\//i.test(str(carrier.trackingUrl)) ? str(carrier.trackingUrl) : '',
    status: str(res.currentStatus) || 'processing',
    estimatedDelivery: str(res.estimatedDelivery) || null,
    deliveredAt: str(res.deliveredAt) || null,
    destination: [str(dest.city), str(dest.state), str(dest.postalCode)].filter(Boolean).join(', '),
    events,
    moment: parseMoment(res.moment),
    shipsFrom: parseShipsFrom(res.shipsFrom),
  };
}

/** What to say when the lookup fails. 404 = not found; 429 = slow down. */
export function trackErrorMessage(err: { status?: number; message?: string } | null | undefined): string {
  if (err?.status === 404) return 'Tracking number not found. Please check it and try again.';
  if (err?.status === 429) return 'Too many tracking attempts. Please wait a few minutes and try again.';
  return err?.message || 'Could not look up this parcel. Please try again.';
}
