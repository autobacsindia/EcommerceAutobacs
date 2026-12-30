/**
 * "Where is my parcel?" on the order page, display side.
 *
 * The SERVER records every parcel (GET /orders/:id/shipments): what is in it,
 * the courier, the tracking number, the expected date and the courier's steps.
 * These helpers only shape that for the screen. The app never moves a parcel
 * forward on its own, and never invents a date.
 *
 * Pure functions, no React, so they are unit-tested.
 */

export type ParcelStatus = 'packed' | 'shipped' | 'delivered';

export interface ParcelStep {
  text: string;
  note: string;
  at: string;
}

export interface Parcel {
  id: string;
  status: ParcelStatus;
  lines: { itemId: string; quantity: number }[];
  includesReward: boolean;
  trackingNumber: string;
  courier: string;
  /** The courier's own tracking page; '' unless it is a plain https link. */
  trackingUrl: string;
  estimatedDelivery: string;
  deliveredAt: string;
  /** Newest first. */
  steps: ParcelStep[];
}

export interface ParcelsView {
  parcels: Parcel[];
  /** Ordered but not in any parcel yet. */
  remaining: { key: string; label: string }[];
  /** The server's one-line summary, e.g. "2 of 3 items shipped". */
  label: string;
}

type Raw = Record<string, any>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Only a plain https link is opened; anything else is treated as no link. */
export function safeTrackingUrl(value: unknown): string {
  const raw = str(value);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : '';
  } catch {
    return '';
  }
}

/** How the customer reads each courier step (same words as the website). */
const STEP_COPY: Record<string, string> = {
  picked_up: 'Picked up by the courier',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivery_failed: 'Delivery attempt missed. The courier will try again',
};

export function stepText(status: string): string {
  return STEP_COPY[status] ?? (status ? status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Update');
}

const STATUS_COPY: Record<ParcelStatus, string> = {
  packed: 'Getting ready',
  shipped: 'On its way',
  delivered: 'Delivered',
};

export const parcelStatusText = (status: ParcelStatus): string => STATUS_COPY[status];

function toParcel(raw: Raw): Parcel | null {
  const status = str(raw?.status);
  // A parcel written off as lost is not shown: its items come back under "not shipped yet".
  if (status !== 'packed' && status !== 'shipped' && status !== 'delivered') return null;
  const steps = (Array.isArray(raw.trackingSteps) ? raw.trackingSteps : [])
    .filter((s: Raw | null) => s && str(s.at))
    .map((s: Raw) => ({ text: stepText(str(s.status)), note: str(s.note), at: str(s.at) }))
    .reverse();
  return {
    id: String(raw._id ?? raw.id ?? ''),
    status,
    lines: (Array.isArray(raw.lines) ? raw.lines : [])
      .map((l: Raw) => ({ itemId: String(l?.itemId ?? ''), quantity: Number(l?.quantity) || 0 }))
      .filter((l: { itemId: string; quantity: number }) => l.itemId && l.quantity > 0),
    includesReward: raw.includesReward === true,
    trackingNumber: str(raw.trackingNumber),
    courier: str(raw.carrier?.name),
    trackingUrl: safeTrackingUrl(raw.carrier?.trackingUrl),
    estimatedDelivery: str(raw.estimatedDelivery),
    deliveredAt: str(raw.deliveredAt),
    steps,
  };
}

/** Map GET /orders/:id/shipments. Missing pieces read as "nothing", never as a guess. */
export function toParcelsView(raw: Raw | null | undefined): ParcelsView {
  const parcels = (Array.isArray(raw?.shipments) ? raw.shipments : [])
    .map((s: Raw) => toParcel(s))
    .filter((p: Parcel | null): p is Parcel => p !== null);
  const remaining = (Array.isArray(raw?.remaining) ? raw.remaining : [])
    .filter((l: Raw | null) => l && Number(l.quantity) > 0)
    .map((l: Raw, i: number) => ({ key: String(l.itemId ?? i), label: `${str(l.name) || 'Item'} × ${Number(l.quantity)}` }));
  return { parcels, remaining, label: str(raw?.summary?.label) };
}

/**
 * An order from before parcels existed has only the flat tracking fields.
 * Show those as one parcel, so old orders still have their tracking number.
 */
export function legacyParcel(order: {
  status: string;
  trackingNumber: string;
  courier: string;
  trackingUrl: string;
  estimatedDelivery: string;
  deliveredAt: string | null;
}): Parcel | null {
  if (!order.trackingNumber) return null;
  const status = order.status.toLowerCase();
  if (status !== 'shipped' && status !== 'delivered') return null;
  return {
    id: 'order',
    status,
    lines: [],
    includesReward: false,
    trackingNumber: order.trackingNumber,
    courier: order.courier,
    trackingUrl: safeTrackingUrl(order.trackingUrl),
    estimatedDelivery: order.estimatedDelivery,
    deliveredAt: order.deliveredAt ?? '',
    steps: [],
  };
}

/** What is in this parcel, in the customer's words. */
export function parcelContents(parcel: Parcel, itemNames: Record<string, string>): { key: string; label: string }[] {
  return parcel.lines.map((l) => ({ key: l.itemId, label: `${itemNames[l.itemId] || 'Item'} × ${l.quantity}` }));
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * The moment shifted to India time, read back with the UTC getters. Written by
 * hand because phone JS engines word `toLocaleString` differently, and a date
 * the customer plans around must read the same on every phone.
 */
function inIndia(iso: string): Date | null {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? new Date(t + IST_OFFSET_MS) : null;
}

/** "Mon, 7 Dec 2026", or '' when the date is missing or unreadable. */
export function parcelDate(iso: string): string {
  const d = inIndia(iso);
  return d ? `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : '';
}

/** "7 Dec" in India, or ''. */
export function shortDay(iso: string): string {
  const d = inIndia(iso);
  return d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : '';
}

/** "7 Dec, 4:30 pm" for a courier step. */
export function stepTime(iso: string): string {
  const d = inIndia(iso);
  if (!d) return '';
  const h = d.getUTCHours();
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${h % 12 || 12}:${minutes} ${h < 12 ? 'am' : 'pm'}`;
}

/** The one date line under a parcel: delivered wins over expected; '' when neither is known. */
export function parcelDateLine(parcel: Parcel): string {
  const delivered = parcel.status === 'delivered' ? parcelDate(parcel.deliveredAt) : '';
  if (delivered) return `Delivered ${delivered}`;
  if (parcel.status === 'delivered') return '';
  const expected = parcelDate(parcel.estimatedDelivery);
  return expected ? `Expected ${expected}` : '';
}
