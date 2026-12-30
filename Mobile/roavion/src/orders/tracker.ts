/**
 * The order progress line on the order screen (Ordered → Processing → Shipped →
 * Delivered), worked out ONLY from the server's order status. The app never
 * moves an order forward on its own.
 *
 * Cancelled / returned orders, and any status we don't recognise, get no line:
 * the status pill already says what happened, and a half-filled line would
 * suggest the parcel is still coming.
 *
 * Pure, so `npm test` checks it.
 */
import { dayLabel, toWindow, windowDates } from '../product/delivery';
import { shortDay } from './parcels';

export type StepState = 'done' | 'current' | 'upcoming';
export interface TrackerStep { key: string; label: string; state: StepState; note?: string }

const STEPS = [
  { key: 'ordered', label: 'Ordered' },
  { key: 'processing', label: 'Processing' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'delivered', label: 'Delivered' },
] as const;

/** How far along each status is (index into STEPS). */
const REACHED: Record<string, number> = {
  awaiting_payment: 0,
  processing: 1,
  shipped: 2,
  delivered: 3,
};

export function trackerSteps(status: string): TrackerStep[] | null {
  const at = REACHED[status];
  if (at === undefined) return null;
  // Delivered is the end: every step done, nothing "in progress".
  return STEPS.map((s, i) => ({
    ...s,
    state: i < at || (status === 'delivered' && i === at) ? 'done' : i === at ? 'current' : 'upcoming',
  }));
}

/** 0..1 — how much of the line is filled (to the current step). */
export function trackerProgress(steps: TrackerStep[]): number {
  if (steps.length < 2) return 0;
  const last = steps.reduce((acc, s, i) => (s.state !== 'upcoming' ? i : acc), 0);
  return last / (steps.length - 1);
}

// ── the server's own steps (GET /orders/:id → `progress`) ───────────────────

const KEYS = ['placed', 'preparing', 'packed', 'shipped', 'delivered'] as const;
type StepKey = (typeof KEYS)[number];

export interface OrderProgress {
  current: StepKey;
  onHold: boolean;
  steps: { key: StepKey; at: string; done: boolean }[];
  parcels: { total: number; shipped: number };
  fromAbroad: 'abroad' | 'customs' | null;
  estimate: { kind: 'courier'; day: string } | { kind: 'window'; from: string; minDays: number; maxDays: number } | null;
}

type Raw = Record<string, any>;
const isKey = (k: unknown): k is StepKey => KEYS.includes(k as StepKey);

function toEstimate(raw: Raw | null | undefined): OrderProgress['estimate'] {
  if (raw?.kind === 'courier' && /^\d{4}-\d{2}-\d{2}$/.test(String(raw.day))) return { kind: 'courier', day: raw.day };
  const w = raw?.kind === 'window' ? toWindow(raw) : null;
  return w && Number.isFinite(Date.parse(raw?.from)) ? { kind: 'window', from: raw?.from, minDays: w.minDays, maxDays: w.maxDays } : null;
}

/** null when the server sent none (cancelled, returned, unpaid) or a step this app does not know. */
export function toProgress(raw: unknown): OrderProgress | null {
  const r = raw as Raw | null | undefined;
  if (!r || !isKey(r.current) || !Array.isArray(r.steps) || r.steps.length < 2 || !r.steps.every((x: Raw) => isKey(x?.key))) return null;
  return {
    current: r.current,
    onHold: r.onHold === true,
    steps: r.steps.map((x: Raw) => ({ key: x.key, at: typeof x.at === 'string' ? x.at : '', done: x.done === true })),
    parcels: { total: Number(r.parcels?.total) || 0, shipped: Number(r.parcels?.shipped) || 0 },
    fromAbroad: r.fromAbroad === 'abroad' || r.fromAbroad === 'customs' ? r.fromAbroad : null,
    estimate: toEstimate(r.estimate),
  };
}

const LABEL: Record<StepKey, string> = { placed: 'Placed', preparing: 'Preparing', packed: 'Packed', shipped: 'Shipped', delivered: 'Delivered' };

export const isDelivered = (p: OrderProgress): boolean => p.steps[p.steps.length - 1].done;

/** The server's steps with the day each was done, for the progress line. */
export function progressSteps(p: OrderProgress): TrackerStep[] {
  return p.steps.map((x) => {
    const working = !x.done && x.key === p.current;
    return { key: x.key, label: LABEL[x.key], state: x.done ? 'done' : working ? 'current' : 'upcoming', note: x.done ? shortDay(x.at) : working ? 'Now' : '' };
  });
}

/** What is happening now, in one line (same words as the website). */
const NOW: Record<StepKey, string> = {
  placed: 'Your order is placed.',
  preparing: 'Our team is confirming your item.',
  packed: 'Your item is confirmed. We’re preparing it for dispatch.',
  shipped: 'Packed and waiting for the courier.',
  delivered: 'On its way to you.',
};

export function progressHeadline(p: OrderProgress): string {
  if (isDelivered(p)) return 'Delivered. We hope you love it.';
  if (p.onHold) return 'One item needs a quick word with you. Our team will be in touch.';
  if (p.parcels.shipped > 0 && p.parcels.total > p.parcels.shipped) return 'Part of your order is on its way; the rest follows separately.';
  return NOW[p.current];
}

/** "Expected by Fri 4 Dec", or ''. */
export function progressEstimate(p: OrderProgress): string {
  if (isDelivered(p) || !p.estimate) return '';
  if (p.estimate.kind === 'courier') return `Expected by ${dayLabel(new Date(`${p.estimate.day}T00:00:00Z`))}`;
  return `Expected delivery: ${windowDates(p.estimate, Date.parse(p.estimate.from))}`;
}

/** The one friendly line for an imported item. */
export function fromAbroadText(p: OrderProgress): string {
  if (isDelivered(p) || !p.fromAbroad) return '';
  return p.fromAbroad === 'abroad' ? 'Your item is on its way from abroad.' : 'Your item has reached India and is clearing customs.';
}
