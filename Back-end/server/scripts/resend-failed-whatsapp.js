#!/usr/bin/env node
/**
 * Re-send the customer WhatsApp order messages that Waplify refused because the
 * template "is not approved. Status: DRAFT".
 *
 * Why they failed: the templates ARE approved at Meta, but as English (US) `en_US`,
 * and the backend asked for `en` until WHATSAPP_TEMPLATE_LANGUAGE=en_US was set on
 * Railway (2026-12-11). New sends work; the ones that already failed never re-send
 * by themselves.
 *
 * Why a plain re-enqueue would do nothing: a PERMANENT send failure keeps the
 * Order.whatsappNotified claim (orderWhatsAppService: "a later re-run must not send
 * it after all"), so the worker would skip it as "already sent". And the completed
 * job keeps its deterministic jobId for 24 h, so BullMQ would drop a re-add as a
 * duplicate. This script therefore, per message:
 *   1. checks the message is still TRUE today (stricter than stillRelevant: no
 *      "Order confirmed" for an order that has since shipped, delivered, cancelled…)
 *      and that the customer still wants WhatsApp (opt-in, no STOP);
 *   2. flips the log row failed → retrying with a CONDITIONAL update — of two runs
 *      only one wins, so the same row is never queued twice;
 *   3. gives back the whatsappNotified claim for exactly that key;
 *   4. queues the normal `send-order-whatsapp` job under a resend jobId. The worker
 *      then runs every usual check again (opt-in, STOP, daily cap, stillRelevant,
 *      claim-first) and writes the result onto the same log row (Sent / failed).
 *
 * DRY RUN BY DEFAULT: prints counts by event and, per message, what would be sent
 * or skipped and why. Phone numbers show the last 4 digits only. Nothing is written.
 *
 * Run (prod). The queue's Redis is on Railway's private network, so run it INSIDE
 * the backend container, after this file is deployed:
 *   railway ssh -- node scripts/resend-failed-whatsapp.js            # dry run
 *   railway ssh -- node scripts/resend-failed-whatsapp.js --apply    # re-send
 * Options: --since=<ISO> (default 2026-12-01T00:00:00Z)  --until=<ISO> (default now)
 *
 * Rollback: none needed for a dry run. With --apply, a message once delivered cannot
 * be taken back — which is why --apply needs the owner's explicit go-ahead. If the
 * queue add fails, the row is put back to `failed` with its old error and the claim
 * is re-taken, so the order is left exactly as it was.
 */
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import NotificationLog from '../models/NotificationLog.js';
import { stillRelevant } from '../services/orderNotificationRules.js';
import { isOptedOut } from '../services/whatsapp/optOutService.js';
import { WHATSAPP_JOB } from '../services/whatsapp/orderWhatsAppService.js';

/** The error Waplify gave for the en vs en_US mismatch. */
export const TEMPLATE_ERROR_RE = /not approved|Status:\s*DRAFT/i;

/** NotificationLog.event → our event name (the inverse of orderWhatsAppService LOG_EVENT). */
const EVENT_OF_LOG = Object.freeze({
  order_confirmed: 'confirmed',
  order_shipped: 'shipped',
  order_out_for_delivery: 'out_for_delivery',
  order_delivery_failed: 'delivery_failed',
  order_delivered: 'delivered',
  order_cancelled: 'cancelled',
  payment_failed: 'payment_failed',
  order_preparing: 'preparing',
  order_packed: 'packed',
  order_courier_booked: 'courier_booked',
  order_still_on_it: 'still_on_it',
});

/**
 * Events this script will NOT re-send: their message carries a value the log row did
 * not keep (refund amount, extra-charge amount, invoice number, the return), and
 * guessing it could tell a customer the wrong amount. Reported, never sent.
 */
const NEEDS_DATA = new Set([
  'refund_started', 'refund_processed', 'order_extra_payment_received', 'gst_invoice_sent',
  'return_requested', 'return_approved', 'return_pickup_booked', 'return_rejected',
  'return_cancelled', 'return_refunded',
]);

const LATER = new Set(['shipped', 'delivered', 'returned', 'cancelled']);

/**
 * Is this message still true TODAY? Stricter than stillRelevant (which the worker
 * also applies): a message days late must not contradict where the order is now.
 * @returns {string|null} why it is stale, or null when it is still true
 */
export function staleReason(order, status, shipment) {
  const s = order.status;
  switch (status) {
    case 'confirmed':
    case 'preparing':
    case 'packed':
    case 'courier_booked':
    case 'still_on_it':
      if (LATER.has(s)) return `order is now ${s}`;
      break;
    case 'shipped':
      if (shipment && shipment.status !== 'shipped') return `parcel is now ${shipment.status}`;
      if (!shipment && s !== 'shipped') return `order is now ${s}`;
      break;
    case 'delivered':
      if (s === 'returned' || s === 'cancelled') return `order is now ${s}`;
      break;
    case 'cancelled':
      if (s !== 'cancelled') return `order is now ${s}`;
      break;
    default:
      break;
  }
  if (!stillRelevant(order, status, shipment, null)) {
    return status === 'payment_failed' ? `customer has since paid (order is ${s})` : 'no longer true';
  }
  return null;
}

/** "•••3210" — never the whole number in a log. */
export const redactPhone = (p) => {
  const digits = String(p || '').replace(/\D/g, '');
  return digits.length >= 4 ? `•••${digits.slice(-4)}` : '(none)';
};

export function parseArgs(argv) {
  const get = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
  const since = new Date(get('since') || '2026-12-01T00:00:00Z');
  const until = new Date(get('until') || Date.now());
  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || since >= until) {
    throw new Error('--since/--until must be valid ISO dates with since < until');
  }
  return { apply: argv.includes('--apply'), since, until };
}

/**
 * Split the stored key back into the job's shipmentId / occurrence. The key is
 * status[:shipmentId][:occurrence]; a part is the shipmentId only when the order
 * really has that parcel.
 */
export function jobFromKey(order, key, status) {
  const rest = String(key || '').split(':').slice(1);
  let shipmentId = null;
  if (rest.length && (order.shipments || []).some((sh) => String(sh._id) === rest[0])) {
    shipmentId = rest.shift();
  }
  const occurrence = rest.length ? rest.join(':') : null;
  return { orderId: String(order._id), status, ...(shipmentId ? { shipmentId } : {}), ...(occurrence != null ? { occurrence } : {}) };
}

/** BullMQ refuses ':' in a custom job id. A distinct prefix from the original job. */
export const resendJobId = (row) => `wa-resend|${String(row._id)}`;

/** Decide one failed row. Reads only. */
export async function planRow(row, { optedOut = isOptedOut } = {}) {
  const base = { rowId: String(row._id), event: row.event, orderId: row.orderId ? String(row.orderId) : null, phone: redactPhone(row.recipient) };
  const skip = (reason) => ({ ...base, action: 'skip', reason });

  if (NEEDS_DATA.has(row.event)) return skip('message needs an amount/return the log did not keep — not re-sent');
  const status = EVENT_OF_LOG[row.event];
  if (!status) return skip(`unknown event ${row.event}`);
  if (!row.orderId) return skip('no order on the row');

  const order = await Order.findById(row.orderId)
    .select('status paymentStatus whatsappOptIn whatsappNotified shippingAddress.phone shipments._id shipments.status')
    .lean();
  if (!order) return skip('order not found');

  const key = row.metadata?.key || status;
  if (key.split(':')[0] !== status) return skip(`key ${key} does not match event`);
  const job = jobFromKey(order, key, status);
  const shipment = job.shipmentId ? order.shipments.find((sh) => String(sh._id) === job.shipmentId) : null;

  const stale = staleReason(order, status, shipment);
  if (stale) return skip(`stale: ${stale}`);
  if (order.whatsappOptIn !== true) return skip('customer did not agree to WhatsApp for this order');
  if (row.recipient && await optedOut(row.recipient)) return skip('customer replied STOP');

  return { ...base, action: 'resend', key, job };
}

/**
 * Queue one planned re-send. Idempotent: the conditional failed → retrying flip means
 * a second run (or a concurrent one) finds nothing to do for this row.
 * @returns {Promise<'queued'|'already-taken'|'error'>}
 */
export async function applyRow(row, plan, { add }) {
  const took = await NotificationLog.updateOne(
    { _id: row._id, status: 'failed', errorMessage: row.errorMessage },
    { $set: { status: 'retrying', errorMessage: 'Re-sending after the template language fix (en_US)' } },
  );
  if (took.modifiedCount !== 1) return 'already-taken';

  await Order.updateOne({ _id: plan.job.orderId }, { $pull: { whatsappNotified: plan.key } });
  try {
    await add(WHATSAPP_JOB, plan.job, {
      jobId: resendJobId(row),
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
    });
    return 'queued';
  } catch (err) {
    // Put the order and row back exactly as they were.
    await Order.updateOne({ _id: plan.job.orderId }, { $addToSet: { whatsappNotified: plan.key } });
    await NotificationLog.updateOne({ _id: row._id }, { $set: { status: 'failed', errorMessage: row.errorMessage } });
    console.error(`  ✗ could not queue ${row.event} for order ${plan.job.orderId}: ${err.message}`);
    return 'error';
  }
}

/** The whole run. Mongo must be connected; `add` is the queue's add (apply only). */
export async function run({ apply, since, until }, { add = null, optedOut } = {}) {
  const rows = await NotificationLog.find({
    type: 'whatsapp',
    status: 'failed',
    errorMessage: TEMPLATE_ERROR_RE,
    updatedAt: { $gte: since, $lte: until },
  }).sort({ updatedAt: 1 }).lean();

  const plans = [];
  for (const row of rows) plans.push({ row, plan: await planRow(row, optedOut ? { optedOut } : {}) });

  const byEvent = {};
  for (const { plan } of plans) {
    const e = (byEvent[plan.event] ||= { resend: 0, skip: 0 });
    e[plan.action] += 1;
  }
  console.log(`\n${rows.length} failed WhatsApp message(s) with the template error in the window.`);
  for (const [event, c] of Object.entries(byEvent)) {
    console.log(`  ${event.padEnd(30)} re-send ${c.resend}, skip ${c.skip}`);
  }
  console.log('');
  for (const { row, plan } of plans) {
    const when = new Date(row.updatedAt).toISOString();
    const line = `${when}  ${plan.event}  order=${plan.orderId ?? '-'}  to=${plan.phone}`;
    console.log(plan.action === 'resend' ? `  RESEND  ${line}` : `  skip    ${line}  — ${plan.reason}`);
  }

  const result = { found: rows.length, resend: plans.filter((p) => p.plan.action === 'resend').length, queued: 0, alreadyTaken: 0, errors: 0 };
  if (!apply) return result;

  for (const { row, plan } of plans) {
    if (plan.action !== 'resend') continue;
    const out = await applyRow(row, plan, { add });
    if (out === 'queued') result.queued += 1;
    else if (out === 'already-taken') result.alreadyTaken += 1;
    else result.errors += 1;
  }
  console.log(`\nAPPLIED: ${result.queued}/${result.resend} queued`
    + `${result.alreadyTaken ? `, ${result.alreadyTaken} already being re-sent by another run` : ''}`
    + `${result.errors ? `, ${result.errors} could not be queued (left as they were)` : ''}.`
    + ' The worker sends them in the next few seconds; each order\'s WhatsApp box shows the result.');
  return result;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} — window ${opts.since.toISOString()} → ${opts.until.toISOString()}`);
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI not set');
  // autoIndex off: this script imports models, and must never build indexes on prod.
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false });
  let closeQueues = null;
  try {
    let add = null;
    if (opts.apply) {
      const queues = await import('../queue/queues.js');
      closeQueues = queues.closeQueues;
      const q = queues.getNotificationsQueue();
      add = (name, data, jobOpts) => q.add(name, data, jobOpts);
    }
    await run(opts, { add });
    if (!opts.apply) console.log('\nDry run: nothing was sent or changed. Re-run with --apply only after the owner says "run it".');
  } finally {
    await closeQueues?.().catch(() => {});
    await mongoose.disconnect();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(() => process.exit(0)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
