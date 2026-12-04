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
export type StepState = 'done' | 'current' | 'upcoming';
export interface TrackerStep { key: string; label: string; state: StepState }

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
