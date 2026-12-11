/**
 * The delivery-estimate sentence for customer emails. FORMATTING ONLY: the estimate
 * itself comes from services/deliveryEstimateService.js orderDeliveryEstimate().
 *
 * Same words and dates the order page prints
 * (Front-end/web/src/components/orders/CustomerOrderProgress.tsx + lib/deliveryWindow.ts):
 *   courier date → "Expected by Thu 18 Dec"
 *   window       → "Expected delivery: Wed 17 Dec – Sat 20 Dec"
 * Days are India calendar days, pushed past a Sunday (utils/orderMoment.js istDayPlus),
 * so the email never shows an earlier date than the page.
 *
 * Returns null for anything it cannot print honestly; the caller then prints nothing.
 */
import { istDayPlus } from './orderMoment.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const fmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** 'YYYY-MM-DD' → "Thu 18 Dec" */
const dayLabel = (day) => fmt.format(new Date(`${day}T00:00:00Z`)).replace(',', '');

/**
 * @param {null | { kind: 'courier', day: string }
 *   | { kind: 'window', from: string, minDays: number, maxDays: number }} estimate
 * @returns {string|null}
 */
export function deliveryEstimateText(estimate) {
  if (!estimate) return null;
  if (estimate.kind === 'courier') {
    return DAY_RE.test(String(estimate.day || '')) ? `Expected by ${dayLabel(estimate.day)}` : null;
  }
  if (estimate.kind === 'window') {
    const from = Date.parse(estimate.from);
    const { minDays, maxDays } = estimate;
    if (!Number.isFinite(from) || !Number.isInteger(minDays) || !Number.isInteger(maxDays)
      || minDays < 0 || maxDays < minDays) return null;
    return `Expected delivery: ${dayLabel(istDayPlus(from, minDays))} – ${dayLabel(istDayPlus(from, maxDays))}`;
  }
  return null;
}

export default { deliveryEstimateText };
