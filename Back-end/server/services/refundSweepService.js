/**
 * Automatic "Check Razorpay" — the website asks Razorpay about unfinished refunds by
 * itself, so nobody has to remember to press the button.
 *
 * The case it exists for (order of 2026-12-08): the Refund press failed, the refund was
 * then made by hand in the Razorpay dashboard, and the order kept saying "Refund failed
 * — retry it" until a person opened the admin order page. A dashboard refund's webhook
 * carries no order note, so it cannot be relied on to clear that by itself.
 *
 * Every 30 minutes (cronService) this walks two sets:
 *   1. ORDERS with a cancellation/order refund still pending / processing / failed, and
 *      runs the SAME routine the button runs (refundReconcileService.reconcileOrderRefunds);
 *   2. RETURNS whose Razorpay refund was sent but has not settled (`processing` with a
 *      refund id). It reads that one refund from Razorpay and, once Razorpay says it is
 *      processed or failed, applies the SAME routine the refund webhook runs — so a lost
 *      webhook no longer leaves the customer reading "Refund sent — on its way" for ever.
 *      A return refund that FAILED at Razorpay is left to a person: it is owed again, and
 *      only a person can decide to resend it or pay it another way.
 *
 * Guarantees it inherits from those routines:
 *   • it only READS Razorpay — it can never send money;
 *   • keyed on the Razorpay refund id — a second run, or the webhook arriving as well,
 *     changes nothing more;
 *   • it sends the customer nothing.
 *
 * BOUNDED: records from the last REFUND_SWEEP_MAX_AGE_DAYS only, at most MAX_PER_RUN
 * orders and MAX_RETURNS_PER_RUN returns per run, and a walk stops early after
 * MAX_GATEWAY_FAILURES "Razorpay is not answering" errors IN A ROW instead of hammering
 * it. A permanent refusal (a 4xx such as an unknown payment id) is not "not answering":
 * that one record is logged and skipped, and the walk carries on — otherwise three bad
 * records would end every run before anything after them was ever checked.
 *
 * FAIR: each walk keeps its place (a cursor in Redis). A run that hits the cap carries on
 * from where the last one stopped and wraps round to the oldest, so with a backlog
 * bigger than one run every open refund is still reached within a few runs — instead of
 * the oldest 60 being asked about for ever while newer ones are never looked at.
 */

import orderRepository from '../repositories/orderRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import razorpayService from './razorpayService.js';
import { reconcileOrderRefunds } from './refundReconcileService.js';
import { getRedisClient } from './redisClient.js';
import { gatewayDescription, isTransientGatewayError } from '../utils/gatewayRefundErrors.js';
import * as Sentry from '@sentry/node';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 20;
export const MAX_PER_RUN = 60;
export const MAX_RETURNS_PER_RUN = 40;
const MAX_GATEWAY_FAILURES = 3;
const DEFAULT_MAX_AGE_DAYS = 60;
// The "too many open refunds" warning goes to Sentry at most once a day, not every
// 30-minute run for the same backlog.
const BACKLOG_WARNING_TTL_SECONDS = 24 * 60 * 60;

const KEYS = {
  orderCursor: 'refundSweep:cursor:orders',
  returnCursor: 'refundSweep:cursor:returns',
  backlogWarned: 'refundSweep:backlogWarned',
};

const maxAgeDays = () => {
  const n = Number(process.env.REFUND_SWEEP_MAX_AGE_DAYS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_AGE_DAYS;
};

/**
 * Where each walk stopped, and the once-a-day warning claim. In Redis so every
 * instance shares it (the cron already holds a distributed lock, so only one runs at a
 * time). Without Redis it falls back to this process's memory — still fair inside one
 * process; a restart simply starts from the oldest again.
 */
export function createSweepState(redis = getRedisClient()) {
  const memory = new Map();
  const usable = () => redis && typeof redis.get === 'function';

  return {
    async getCursor(key) {
      if (usable()) {
        try { return (await redis.get(key)) || null; } catch { /* fall through */ }
      }
      return memory.get(key) || null;
    },
    async setCursor(key, id) {
      const value = id ? String(id) : null;
      if (value) memory.set(key, value); else memory.delete(key);
      if (!usable()) return;
      try {
        if (value) await redis.set(key, value, 'EX', 7 * 24 * 60 * 60);
        else await redis.del(key);
      } catch { /* the memory copy stands */ }
    },
    /** true the first time in `ttlSeconds`, false after that. */
    async claimWarning(key, ttlSeconds) {
      if (usable()) {
        try { return Boolean(await redis.set(key, '1', 'NX', 'EX', ttlSeconds)); } catch { /* fall through */ }
      }
      const until = memory.get(key);
      if (until && Number(until) > Date.now()) return false;
      memory.set(key, String(Date.now() + ttlSeconds * 1000));
      return true;
    },
  };
}

let defaultState = null;
const sharedState = () => {
  if (!defaultState) defaultState = createSweepState();
  return defaultState;
};

/**
 * Walk one candidate set from its saved cursor, wrapping round to the oldest once.
 * `visit` returns 'stop' to end the walk early (Razorpay not answering). The cursor is
 * still moved past the records already visited, so the next run carries on from there
 * rather than re-asking the same ones first; the records that failed are reached again
 * on the next lap.
 * @returns {Promise<{ visited: number, capped: boolean, stopped: boolean }>}
 */
async function walk({ state, key, max, fetchPage, visit }) {
  const start = await state.getCursor(key);
  let afterId = start;
  let wrapped = !start;
  let visited = 0;

  while (visited < max) {
    const page = await fetchPage({ afterId, limit: Math.min(PAGE, max - visited) });
    if (!page.length) {
      if (wrapped) break;
      wrapped = true;
      afterId = null;
      continue;
    }
    for (const row of page) {
      // Full circle: back at where this run started — everything has been seen once.
      if (wrapped && start && String(row._id) > start) {
        await state.setCursor(key, null);
        return { visited, capped: false, stopped: false };
      }
      afterId = row._id;
      visited += 1;
      if (await visit(row) === 'stop') {
        await state.setCursor(key, afterId);
        return { visited, capped: false, stopped: true };
      }
      if (wrapped && start && String(row._id) === start) {
        await state.setCursor(key, null);
        return { visited, capped: false, stopped: false };
      }
    }
  }

  const capped = visited >= max;
  await state.setCursor(key, capped ? afterId : null);
  return { visited, capped, stopped: false };
}

/**
 * @param {object} [opts]
 * @param {number} [opts.now]
 * @param {ReturnType<typeof createSweepState>} [opts.state] - cursor + warning store
 * @returns {Promise<{ scanned: number, recorded: number, settled: number, unmatched: number,
 *   skipped: number, failed: number, permanentFailures: number, stopped: boolean, capped: boolean,
 *   returnsScanned: number, returnsSettled: number, returnsCapped: boolean }>}
 */
export async function sweepOpenRefunds({ now = Date.now(), state = sharedState() } = {}) {
  const since = new Date(now - maxAgeDays() * DAY_MS);
  const out = {
    scanned: 0, recorded: 0, settled: 0, unmatched: 0, skipped: 0, failed: 0,
    permanentFailures: 0, stopped: false, capped: false,
    returnsScanned: 0, returnsSettled: 0, returnsCapped: false,
  };
  // Consecutive "not answering" errors in the current walk. Any record Razorpay DID
  // answer for — a result, or a permanent refusal — resets it.
  let inARow = 0;
  const answered = () => { inARow = 0; };
  const gatewayFailed = (transient, what, desc) => {
    out.failed += 1;
    if (!transient) {
      // Razorpay answered and said no (e.g. unknown id). Asking again will not help, and
      // it says nothing about the other records: skip this one, keep going.
      out.permanentFailures += 1;
      inARow = 0;
      console.error(`[RefundSweep] ${what}: Razorpay refused (permanent, skipped) — ${desc}`);
      return undefined;
    }
    inARow += 1;
    if (inARow >= MAX_GATEWAY_FAILURES) {
      out.stopped = true;
      console.error(`[RefundSweep] Razorpay is not answering (${inARow} in a row) — stopping this walk; nothing was changed for the rest.`);
      return 'stop';
    }
    return undefined;
  };

  // ── 1. Orders: cancellation and whole-order refunds ──────────────────────────
  const orders = await walk({
    state,
    key: KEYS.orderCursor,
    max: MAX_PER_RUN,
    fetchPage: ({ afterId, limit }) => orderRepository.findOpenRefundOrderIds({ since, afterId, limit }),
    visit: async ({ _id }) => {
      out.scanned += 1;
      let result;
      try {
        result = await reconcileOrderRefunds(String(_id), { automatic: true });
      } catch (err) {
        // One bad order never stops the rest.
        out.failed += 1;
        console.error(`[RefundSweep] order ${_id} failed:`, err.message);
        Sentry.captureException(err, { tags: { area: 'refund_sweep' }, extra: { orderId: String(_id) } });
        return undefined;
      }
      if (!result.success) {
        if (result.statusCode === 502) {
          return gatewayFailed(result.transient !== false, `order ${_id}`, result.message);
        }
        // 422 = nothing to ask Razorpay about (bank transfer, split payment). Not an error,
        // and Razorpay was not asked, so it neither adds to nor clears the streak.
        out.skipped += 1;
        return undefined;
      }
      answered();
      out.recorded += result.recorded.length;
      out.settled += result.settled.length;
      out.unmatched += result.unmatched.length;
      if (result.recorded.length || result.settled.length) {
        console.warn(`[RefundSweep] order ${_id}: ${result.message}`);
      }
      return undefined;
    },
  });
  out.capped = orders.capped;
  // Even if the order walk stopped, the returns walk still runs: it makes its own,
  // separately bounded calls (and stops itself after three in a row if Razorpay is
  // really down), and the backlog warning below must not be skipped either.
  inARow = 0;

  // ── 2. Returns: Razorpay refunds sent but not yet settled ────────────────────
  const returns = await walk({
    state,
    key: KEYS.returnCursor,
    max: MAX_RETURNS_PER_RUN,
    fetchPage: ({ afterId, limit }) => returnRequestRepository.findUnsettledGatewayRefunds({ since, afterId, limit }),
    visit: async (rr) => {
      out.returnsScanned += 1;
      const refundId = rr.refund?.razorpayRefundId;
      let entity;
      try {
        entity = await razorpayService.fetchRefund(refundId);
      } catch (err) {
        return gatewayFailed(isTransientGatewayError(err), `return ${rr._id} refund ${refundId}`, gatewayDescription(err));
      }
      answered();
      const finalStatus = entity?.status === 'processed' ? 'completed'
        : entity?.status === 'failed' ? 'failed' : null;
      if (!finalStatus) return undefined; // still settling at Razorpay
      try {
        // The webhook's own routine: keyed on the refund id, a no-op if the webhook
        // already did it, and it refuses a refund id that is not this return's.
        await razorpayService.applyReturnRefundWebhook(refundId, String(rr._id), entity, finalStatus);
        out.returnsSettled += 1;
        console.warn(`[RefundSweep] return ${rr._id}: refund ${refundId} is ${finalStatus} at Razorpay — recorded`);
      } catch (err) {
        out.failed += 1;
        console.error(`[RefundSweep] return ${rr._id} failed:`, err.message);
        Sentry.captureException(err, { tags: { area: 'refund_sweep' }, extra: { returnId: String(rr._id) } });
      }
      return undefined;
    },
  });
  out.returnsCapped = returns.capped;

  if ((out.capped || out.returnsCapped) && await state.claimWarning(KEYS.backlogWarned, BACKLOG_WARNING_TTL_SECONDS)) {
    // More unfinished refunds than one run looks at. None is lost — the next run carries
    // on from here — but a backlog that size needs a person. Once a day, not every run.
    Sentry.captureMessage(
      `[RefundSweep] more than ${out.capped ? `${MAX_PER_RUN} orders` : `${MAX_RETURNS_PER_RUN} returns`} have an unfinished refund`,
      'warning',
    );
  }
  return out;
}

export default { sweepOpenRefunds };
