/**
 * Automatic "Check Razorpay" — the website asks Razorpay about unfinished refunds by
 * itself, so nobody has to remember to press the button.
 *
 * The case it exists for (order of 2026-12-08): the Refund press failed, the refund was
 * then made by hand in the Razorpay dashboard, and the order kept saying "Refund failed
 * — retry it" until a person opened the admin order page. A dashboard refund's webhook
 * carries no order note, so it cannot be relied on to clear that by itself.
 *
 * Every 30 minutes (cronService) this walks the orders that still have a refund
 * pending / processing / failed and runs the SAME routine the button runs
 * (refundReconcileService.reconcileOrderRefunds). So it inherits its guarantees:
 *   • it only READS Razorpay — it can never send money;
 *   • exact-amount matches only, keyed on the Razorpay refund id — a second run, or the
 *     webhook arriving as well, changes nothing more;
 *   • it sends the customer nothing.
 *
 * BOUNDED: orders from the last REFUND_SWEEP_MAX_AGE_DAYS only, at most MAX_PER_RUN per
 * run, and it stops early when Razorpay is not answering instead of hammering it.
 */

import orderRepository from '../repositories/orderRepository.js';
import { reconcileOrderRefunds } from './refundReconcileService.js';
import * as Sentry from '@sentry/node';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 20;
const MAX_PER_RUN = 60;
const MAX_GATEWAY_FAILURES = 3;
const DEFAULT_MAX_AGE_DAYS = 60;

const maxAgeDays = () => {
  const n = Number(process.env.REFUND_SWEEP_MAX_AGE_DAYS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_AGE_DAYS;
};

/**
 * @returns {Promise<{ scanned: number, recorded: number, settled: number, unmatched: number,
 *   skipped: number, failed: number, capped: boolean }>}
 */
export async function sweepOpenRefunds({ now = Date.now() } = {}) {
  const since = new Date(now - maxAgeDays() * DAY_MS);
  const out = { scanned: 0, recorded: 0, settled: 0, unmatched: 0, skipped: 0, failed: 0, capped: false };
  let afterId = null;
  let gatewayFailures = 0;

  while (out.scanned < MAX_PER_RUN) {
    const page = await orderRepository.findOpenRefundOrderIds({
      since, afterId, limit: Math.min(PAGE, MAX_PER_RUN - out.scanned),
    });
    if (!page.length) return out;

    for (const { _id } of page) {
      afterId = _id;
      out.scanned += 1;
      let result;
      try {
        result = await reconcileOrderRefunds(String(_id), { automatic: true });
      } catch (err) {
        // One bad order never stops the rest.
        out.failed += 1;
        console.error(`[RefundSweep] order ${_id} failed:`, err.message);
        Sentry.captureException(err, { tags: { area: 'refund_sweep' }, extra: { orderId: String(_id) } });
        continue;
      }
      if (!result.success) {
        // 422 = nothing to ask Razorpay about (bank transfer, split payment). Not an error.
        if (result.statusCode === 502) {
          out.failed += 1;
          gatewayFailures += 1;
          if (gatewayFailures >= MAX_GATEWAY_FAILURES) {
            console.error('[RefundSweep] Razorpay is not answering — stopping this run, nothing was changed for the rest.');
            return out;
          }
        } else {
          out.skipped += 1;
        }
        continue;
      }
      out.recorded += result.recorded.length;
      out.settled += result.settled.length;
      out.unmatched += result.unmatched.length;
      if (result.recorded.length || result.settled.length) {
        console.warn(`[RefundSweep] order ${_id}: ${result.message}`);
      }
    }
    if (page.length < PAGE) return out;
  }

  out.capped = true;
  // More unfinished refunds than one run looks at. They are not lost — the next run
  // starts from the oldest again — but that many open refunds needs a person.
  Sentry.captureMessage(`[RefundSweep] more than ${MAX_PER_RUN} orders have an unfinished refund`, 'warning');
  return out;
}

export default { sweepOpenRefunds };
