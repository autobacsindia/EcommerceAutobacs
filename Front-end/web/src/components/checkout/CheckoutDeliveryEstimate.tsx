'use client';

import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { cn, isValidPinCode } from '@/lib/utils';
import { useDeliveryEstimates } from '@/hooks/queries/useDeliveryEstimates';
import { windowDates, windowDays, type DeliveryWindow } from '@/lib/deliveryWindow';

/**
 * "Expected delivery: Fri 18 Dec – Mon 21 Dec" at checkout, next to the delivery fee
 * (pilot order #C969B00F review, 2026-12-11). Same words and dates as the order page
 * (components/orders/CustomerOrderProgress.tsx), counted from today, because the order
 * is placed today.
 *
 * The window is the server's (GET /delivery-fees/estimates — Back-end/server/utils/
 * deliveryWindow.js, the ONE estimator); the slowest item sets the pace, exactly as the
 * order page and the confirmation email do. Display only: nothing here prices anything.
 *
 * Shows NOTHING — never a guessed date — until a valid PIN is known, while the
 * estimates load, when the request fails, or when any item has no estimate (a product
 * we cannot time might be heavy). Dates are computed after mount, so the server HTML
 * never carries a stale day.
 */
export function slowestWindow(
  productIds: string[],
  estimates: Record<string, DeliveryWindow> | null,
): DeliveryWindow | null {
  if (!estimates || productIds.length === 0) return null;
  let slowest: DeliveryWindow | null = null;
  for (const id of productIds) {
    const w = estimates[id];
    if (!w) return null;
    if (!slowest || w.maxDays > slowest.maxDays || (w.maxDays === slowest.maxDays && w.minDays > slowest.minDays)) {
      slowest = w;
    }
  }
  return slowest;
}

export default function CheckoutDeliveryEstimate({
  productIds,
  pin,
  className,
}: {
  productIds: string[];
  pin: string | null | undefined;
  className?: string;
}) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); }, []);
  const ids = [...new Set(productIds.filter(Boolean))];
  const pinKnown = isValidPinCode(pin);
  // Asked only once the PIN is known: no PIN, no estimate, no request.
  const { estimates } = useDeliveryEstimates(pinKnown ? ids : []);
  const w = pinKnown ? slowestWindow(ids, estimates) : null;
  if (!w || now == null) return null;

  return (
    <div
      className={cn('flex items-start gap-2 text-sm', className)}
      data-testid="checkout-delivery-estimate"
    >
      <Truck className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
      <div className="min-w-0">
        <p className="font-display font-semibold text-ink">Expected delivery: {windowDates(w, now)}</p>
        <p className="font-display text-xs text-ink-muted">
          {w.heavy ? `Heavy item · usually ${windowDays(w)}` : `Usually ${windowDays(w)}`}
        </p>
      </div>
    </div>
  );
}
