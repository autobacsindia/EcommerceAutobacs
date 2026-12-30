/**
 * Payment reconciliation sweep.
 *
 * The Razorpay webhook is our primary confirmation path, but a webhook can be
 * missed: a misconfigured Live-mode webhook URL/secret at cutover, a delivery
 * outage, or the endpoint being briefly unreachable. When that happens the money
 * is captured at the gateway while our order sits in `awaiting_payment` forever —
 * a silent "took the payment, no order" incident.
 *
 * This sweep closes that gap. It periodically asks Razorpay, for every stuck
 * order, "was this actually paid?" and drives genuinely-captured ones through the
 * SAME idempotent success path the webhook uses. The webhook becomes an
 * optimisation (fast path), not a single point of failure.
 *
 * It is also the liveness signal for webhook health: recovering an order means a
 * webhook was missed, and finding UNRESOLVED orders while no webhook has been seen
 * for a while means webhooks may be down entirely. Both are surfaced to Sentry.
 *
 * ⚠️ "Unresolved" is narrower than "stuck", and the difference is the whole reason
 * this alert used to be noise — see maybeAlertWebhooksDown() below.
 */

import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import { sweepExtrasOnClosedOrders } from './extraChargeEffects.js';
import orderRepository from '../repositories/orderRepository.js';
import razorpayService from './razorpayService.js';
import { getRedisClient } from './redisClient.js';
import * as Sentry from '@sentry/node';

// Only reconcile orders old enough that a webhook would normally have arrived...
const MIN_AGE_MS = Number(process.env.PAYMENT_RECONCILE_MIN_AGE_MS) || 10 * 60 * 1000; // 10 min
// ...and young enough to still be worth chasing (beyond this a human should look).
const MAX_AGE_MS = Number(process.env.PAYMENT_RECONCILE_MAX_AGE_MS) || 24 * 60 * 60 * 1000; // 24 h
const BATCH = Number(process.env.PAYMENT_RECONCILE_BATCH) || 50;
// If we find stuck orders but no webhook has been seen in this long, webhooks are
// likely down/misconfigured — escalate louder than a per-order "missed" warning.
const WEBHOOK_SILENCE_ALERT_MS = Number(process.env.PAYMENT_WEBHOOK_SILENCE_ALERT_MS) || 60 * 60 * 1000; // 1 h

// Redis key the webhook stamps on every successful delivery (see razorpayWebhook.js).
export const WEBHOOK_LAST_SEEN_KEY = 'razorpay:webhook:last_seen';

/**
 * Run one reconciliation pass. Best-effort and idempotent: any per-order failure is
 * logged and the sweep continues. Returns a summary for logs/metrics.
 * @returns {Promise<{scanned:number, unresolved:number, abandoned:number, recovered:number, failed:number}>}
 *   `unresolved` = of those scanned, how many were still at paymentStatus 'pending'
 *   AND had a payment attempt at Razorpay (or Razorpay could not be asked). That,
 *   not `scanned`, is what makes webhook silence meaningful.
 *   `abandoned` = pending orders with no payment attempt at all (no webhook owed).
 */
export async function reconcileStuckPayments({ batch = BATCH } = {}) {
  const now = Date.now();
  const minCutoff = new Date(now - MIN_AGE_MS);
  const maxCutoff = new Date(now - MAX_AGE_MS);

  const stuck = await orderRepository.findStuckAwaitingPayment({ minCutoff, maxCutoff, limit: batch });
  if (stuck.length === 0) {
    // Shape must match the full-sweep return, including `unresolved` — callers and
    // dashboards read that field to decide whether webhook silence is meaningful.
    return { scanned: 0, unresolved: 0, abandoned: 0, recovered: 0, failed: 0 };
  }

  // Liveness input. An order is UNRESOLVED — evidence that a webhook may be owed
  // and missing — only when BOTH hold:
  //   1. its paymentStatus is still 'pending' (snapshotted from the fetched doc,
  //      before any recovery runs: the question is "what did we find?", not "what
  //      did the sweep then do?"), and
  //   2. Razorpay reports at least one payment attempt on its order — or we could
  //      not ask (an API error stays conservative and counts).
  // A pending order with ZERO attempts is a customer who opened checkout and left
  // without paying. Razorpay has no event to send for it, so webhook silence says
  // nothing. Counting those made this alert fire every 10 minutes on 2026-12-10
  // (4 abandoned checkouts, 0 attempts each, webhooks healthy — the last paid
  // order had arrived by webhook at 08:07Z).
  let unresolved = 0;
  let abandoned = 0;
  let recovered = 0;
  let failed = 0;

  for (const order of stuck) {
    const wasPending = order.paymentStatus === 'pending';
    try {
      const result = await razorpayService.reconcileOrder(order);
      if (wasPending) {
        // `attempts` missing = an older/unknown result shape — stay conservative.
        if (result.attempts === 0) abandoned += 1;
        else unresolved += 1;
      }
      if (result.recovered) {
        recovered += 1;
        // A recovered order is proof a webhook was missed. Warn (not error): the
        // customer is now correctly served, but delivery health needs attention.
        console.warn(
          `[Reconcile] Recovered stuck payment | order: ${order._id} | payment: ${result.paymentId} — webhook was missed`
        );
        Sentry.captureMessage('Recovered stuck Razorpay payment via reconciliation (webhook missed)', {
          level: 'warning',
          extra: { orderId: String(order._id), paymentId: result.paymentId, razorpayOrderId: order.razorpayOrderId },
        });
      }
    } catch (err) {
      failed += 1;
      if (wasPending) unresolved += 1;
      // Amount/currency mismatch or a processing error — never fatal to the sweep.
      console.error(`[Reconcile] Failed to reconcile order ${order._id}:`, err.message);
      Sentry.withScope((scope) => {
        scope.setContext('payment_reconciliation', {
          orderId: String(order._id),
          razorpayOrderId: order.razorpayOrderId,
        });
        scope.setTag('payment_action', 'reconcile_order');
        Sentry.captureException(err);
      });
    }
    // Checked (whatever the outcome): move it to the back of the queue. A stamp
    // failure only costs fairness, never correctness, so it must not stop the sweep.
    await orderRepository.markPaymentSweepChecked(order._id).catch((err) =>
      console.error(`[Reconcile] Could not stamp sweep check on ${order._id}:`, err.message)
    );
  }

  // Liveness escalation keys off UNRESOLVED orders only (snapshotted above) — see
  // the note on maybeAlertWebhooksDown. `pending` means we never heard an outcome
  // for this payment; `failed`/`cancelled` mean we did.
  await maybeAlertWebhooksDown(unresolved, now);

  console.log(
    `[Reconcile] Sweep complete | scanned: ${stuck.length} | unresolved: ${unresolved} | abandoned: ${abandoned} | recovered: ${recovered} | failed: ${failed}`
  );
  return { scanned: stuck.length, unresolved, abandoned, recovered, failed };
}

/**
 * If we found UNRESOLVED orders and the last webhook we saw is older than the
 * silence threshold (or we've never seen one), raise a loud alert. Best-effort on
 * Redis.
 *
 * ⚠️ `unresolvedCount`, NOT the sweep's scan count. The sweep deliberately chases
 * `failed` and `cancelled` orders too, because a client-reported failure can sit
 * on top of a payment the gateway actually captured — that is worth an API call.
 * It is NOT worth an alert: a terminal paymentStatus means we DID hear an outcome
 * for that order, so it is evidence of an abandoned checkout, not of a dead
 * webhook pipeline.
 *
 * Conflating the two made this alert fire on ordinary abandoned carts. Measured on
 * production 2026-08-22: over 30 days the old signal had 39 qualifying orders and
 * the new one had 0 — and there was no webhook outage in that window, so 0 is the
 * correct answer. At ~2 orders/day "no webhook in an hour" is otherwise
 * indistinguishable from "nobody paid in an hour", and the alert would have fired
 * most nights until someone learned to ignore it.
 *
 * The dangerous case this still catches is exactly the one worth paging for: a
 * customer pays, the callback never lands (closed tab / dead network) AND the
 * webhook never arrives, so the order sits at `pending` past MIN_AGE_MS with money
 * captured at the gateway.
 */
async function maybeAlertWebhooksDown(unresolvedCount, now) {
  // Nothing unresolved ⇒ every order we scanned already has an outcome ⇒ webhook
  // silence tells us nothing.
  if (unresolvedCount === 0) return;

  try {
    const redis = getRedisClient();
    if (!redis) return;
    const lastSeenRaw = await redis.get(WEBHOOK_LAST_SEEN_KEY);
    const lastSeen = lastSeenRaw ? Number(lastSeenRaw) : 0;
    const silentFor = now - lastSeen;

    if (silentFor > WEBHOOK_SILENCE_ALERT_MS) {
      const ageMsg = lastSeen ? `${Math.round(silentFor / 60000)} min ago` : 'never';
      console.error(
        `[Reconcile] Razorpay webhooks may be DOWN — ${unresolvedCount} order(s) awaiting an outcome, last webhook seen: ${ageMsg}`
      );
      Sentry.captureMessage('Razorpay webhooks appear DOWN — orders awaiting an outcome with no recent webhook', {
        level: 'error',
        extra: { unresolvedCount, lastWebhookSeen: lastSeen ? new Date(lastSeen).toISOString() : 'never' },
      });
    }
  } catch (err) {
    console.warn('[Reconcile] webhook-liveness check skipped:', err.message);
  }
}

export default { reconcileStuckPayments };

/**
 * GTM payment links — the safety net for a payment_link.paid webhook that never
 * arrived. Two kinds, both bounded and replayed through the SAME code the webhook
 * runs (so all of its amount and idempotency guards apply):
 *   - payment PARTS of quotation-first orders → razorpayService.processPaymentPart
 *   - the older single link per sales order (paymentLinkId) → the whole-order path
 * A part whose link expired or was cancelled without a payment is marked so.
 */
export async function reconcileSalesLinks({ now = Date.now() } = {}) {
  const settled = new Date(now - MIN_AGE_MS);
  let recovered = 0;
  let failed = 0;
  let closed = 0;

  const partOrders = await orderRepository.find(
    {
      // `processing` too: a pre-order's balance link, opened after its token was paid.
      status: { $in: ['awaiting_payment', 'processing'] },
      paymentStatus: 'pending',
      paymentParts: { $elemMatch: { status: 'pending', createdAt: { $lt: settled } } },
    },
    { limit: BATCH, select: '_id paymentParts', sort: { _id: 1 } },
  );
  for (const order of partOrders) {
    for (const part of order.paymentParts || []) {
      if (part.status !== 'pending' || new Date(part.createdAt) >= settled) continue;
      try {
        const { status, payments } = await razorpayService.fetchPaymentLinkCaptures(part.linkId);
        for (const payment of payments) {
          const r = await razorpayService.processPaymentPart(String(order._id), part.linkId, payment);
          if (r.partPaid) {
            recovered += 1;
            console.warn(`[Reconcile] Recovered payment part | order: ${order._id} | link: ${part.linkId} — webhook was missed`);
          }
        }
        if (payments.length === 0 && (status === 'expired' || status === 'cancelled')) {
          await orderRepository.model.updateOne(
            { _id: order._id, paymentParts: { $elemMatch: { _id: part._id, status: 'pending' } } },
            { $set: { 'paymentParts.$.status': status } },
          );
          closed += 1;
        }
      } catch (err) {
        failed += 1;
        console.error(`[Reconcile] Payment part ${part.linkId} of order ${order._id}:`, err.message);
        Sentry.captureException(err, { extra: { orderId: String(order._id), linkId: part.linkId } });
      }
    }
  }

  const linkOrders = await orderRepository.find(
    {
      salesUser: { $type: 'objectId' },
      paymentLinkId: { $type: 'string' },
      status: 'awaiting_payment',
      paymentStatus: 'pending',
      createdAt: { $lt: settled, $gt: new Date(now - 7 * 24 * 60 * 60 * 1000) },
    },
    { limit: BATCH, select: '_id user totalAmount paymentLinkId', sort: { _id: 1 } },
  );
  for (const order of linkOrders) {
    try {
      const { payments } = await razorpayService.fetchPaymentLinkCaptures(order.paymentLinkId);
      const captured = payments[0];
      if (!captured) continue;
      const { alreadyProcessed, gatewayOffer } = await razorpayService._validatePaymentAgainstOrder(order, captured);
      if (alreadyProcessed) continue;
      await razorpayService.processPaymentSuccess(String(order._id), captured, order.user ? String(order.user) : undefined, { gatewayOffer });
      recovered += 1;
      console.warn(`[Reconcile] Recovered sales payment link | order: ${order._id} | link: ${order.paymentLinkId} — webhook was missed`);
    } catch (err) {
      failed += 1;
      console.error(`[Reconcile] Sales link of order ${order._id}:`, err.message);
      Sentry.captureException(err, { extra: { orderId: String(order._id), linkId: order.paymentLinkId } });
    }
  }

  // Extra charges on paid orders: the same replay, through the same routine as the webhook.
  const extras = await orderExtraChargeRepository.model.find({ 'links.status': 'pending', links: { $elemMatch: { status: 'pending', createdAt: { $lt: settled } } } })
    .sort({ _id: 1 }).limit(BATCH).select('_id links').lean();
  for (const extra of extras) {
    for (const link of extra.links) {
      if (link.status !== 'pending' || new Date(link.createdAt) >= settled) continue;
      try {
        const { status, payments } = await razorpayService.fetchPaymentLinkCaptures(link.id);
        for (const payment of payments) {
          const r = await razorpayService.processExtraPayment(String(extra._id), link.id, payment);
          if (r.paid) {
            recovered += 1;
            console.warn(`[Reconcile] Recovered extra charge | extra: ${extra._id} | link: ${link.id} — webhook was missed`);
          }
        }
        if (payments.length === 0 && (status === 'expired' || status === 'cancelled')) {
          await orderExtraChargeRepository.model.updateOne(
            { _id: extra._id, links: { $elemMatch: { id: link.id, status: 'pending' } } },
            { $set: { 'links.$.status': status } },
          );
          closed += 1;
        }
      } catch (err) {
        failed += 1;
        console.error(`[Reconcile] Extra charge link ${link.id} of ${extra._id}:`, err.message);
        Sentry.captureException(err, { extra: { extraId: String(extra._id), linkId: link.id } });
      }
    }
  }
  // Backstop: a hook that failed when an order was cancelled or returned.
  await sweepExtrasOnClosedOrders().catch((err) => {
    failed += 1;
    console.error('[Reconcile] Extra charges on closed orders:', err.message);
    Sentry.captureException(err);
  });

  if (recovered || failed || closed) {
    console.log(`[Reconcile] Sales links | recovered: ${recovered} | closed: ${closed} | failed: ${failed}`);
  }
  return { recovered, failed, closed };
}
