#!/usr/bin/env node
/**
 * Catch up the post-delivery review-request emails that never went out.
 *
 * DRY RUN BY DEFAULT: lists the delivered orders that have no reviewRequestedAt and
 * what WOULD happen to each; sends nothing and writes nothing.
 *
 * Why orders were missed (found 18 Dec 2026):
 *   - phone-only sales-panel customers carry an internal `…@phone.autobacs.invalid`
 *     address; emailHandler refuses `.invalid`, so the job failed on every retry and
 *     the order was never marked;
 *   - the ZeptoMail credit outage (30 Nov – 9 Dec) failed jobs that the outage
 *     resend did not reach.
 * reviewRequestService now marks the first kind "no-email" instead of failing. This
 * script runs the SAME routine (emailReviewRequest) over the backlog, so each order is
 * either emailed once or marked with the reason it cannot be — never double-sent:
 * the routine is idempotent on Order.reviewRequestedAt.
 *
 * Run (prod), from a folder WITHOUT a .env, so Railway's MONGO_URI is the only one:
 *   railway run --service EcommerceAutobacs node scripts/send-missed-review-requests.js           # dry run
 *   railway run --service EcommerceAutobacs node scripts/send-missed-review-requests.js --apply   # send
 * Options: --days=30 (look-back window)  --min-age-hours=24 (skip orders whose own
 * delayed job has not fired yet)
 *
 * --apply needs REVIEW_REQUEST_EMAILS=on (Railway supplies it) and the code that
 * marks "no-email" to be deployed first; otherwise phone-only orders would just fail.
 *
 * Rollback: none needed for a dry run. An email, once sent, cannot be unsent; the
 * "no-email" marks can be cleared with
 *   db.orders.updateMany({ reviewRequestOutcome: 'no-email', reviewRequestedAt: { $gte: <run time> } },
 *                        { $unset: { reviewRequestedAt: 1, reviewRequestOutcome: 1 } })
 */
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import '../models/User.js';
import '../models/Product.js';
import { orderUpdatesEmailTo, emailUpdatesOptedOut } from '../utils/orderUpdatesEmail.js';
import { isInternalEmail } from '../utils/customerContact.js';
import { customerOrderRef } from '../utils/invoiceFormat.js';

export function parseArgs(argv) {
  const get = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  const days = Number(get('days') ?? 30);
  const minAgeHours = Number(get('min-age-hours') ?? 24);
  if (!Number.isFinite(days) || days <= 0 || days > 365) throw new Error('--days must be between 1 and 365');
  if (!Number.isFinite(minAgeHours) || minAgeHours < 0) throw new Error('--min-age-hours must be 0 or more');
  return { apply: argv.includes('--apply'), days, minAgeHours };
}

/** The query for the backlog. Pure, so it is unit-tested. */
export function backlogFilter({ days, minAgeHours }, now = Date.now()) {
  return {
    status: 'delivered',
    deliveredAt: { $gte: new Date(now - days * 864e5), $lte: new Date(now - minAgeHours * 36e5) },
    reviewRequestedAt: null, // matches both "missing" and an explicit null
  };
}

/** What the routine will do with this order, for the dry-run list. Pure. */
export function plannedAction(order) {
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  if (emailUpdatesOptedOut(order)) return 'mark opted-out (chose WhatsApp only)';
  const to = orderUpdatesEmailTo(order, user);
  if (!to || isInternalEmail(to)) return 'mark no-email (phone-only customer, nothing to send to)';
  const reviewable = (order.items || []).some((i) => i.product && typeof i.product === 'object' && i.product.slug);
  if (!reviewable) return 'mark nothing-to-review (products deleted)';
  return 'SEND review email';
}

const maskEmail = (e) => {
  const [local, domain] = String(e || '').split('@');
  return domain ? `${local.slice(0, 2)}***@${domain}` : '-';
};

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI is not set');

  // autoIndex: false — connecting must never build indexes on the target cluster.
  await mongoose.connect(uri, { autoIndex: false });
  const host = new URL(uri.replace(/^mongodb(\+srv)?:\/\//, 'https://')).host;
  console.log(`Target: ${host} / ${mongoose.connection.db.databaseName}`);
  console.log(`Mode: ${opts.apply ? 'APPLY (sends emails)' : 'dry run (nothing is sent or written)'}`);
  console.log(`Window: delivered in the last ${opts.days} days, at least ${opts.minAgeHours}h ago, no review request yet\n`);

  const orders = await Order.find(backlogFilter(opts))
    .populate({ path: 'user', select: 'name email' })
    .populate({ path: 'items.product', select: 'name slug' })
    .sort({ deliveredAt: 1 })
    .lean();

  const counts = {};
  for (const o of orders) {
    const action = plannedAction(o);
    counts[action] = (counts[action] || 0) + 1;
    const to = orderUpdatesEmailTo(o, o.user && typeof o.user === 'object' ? o.user : null);
    console.log(`${customerOrderRef(o).padEnd(12)} ${String(o.source || '-').padEnd(8)} delivered ${o.deliveredAt.toISOString().slice(0, 10)}  ${isInternalEmail(to) ? 'phone-only' : maskEmail(to)}  → ${action}`);
  }
  console.log(`\n${orders.length} order(s) without a review request:`);
  for (const [action, n] of Object.entries(counts)) console.log(`  ${n} × ${action}`);

  if (!opts.apply) {
    console.log('\nDry run only. Re-run with --apply to send.');
    return;
  }

  const { emailReviewRequest, reviewRequestsEnabled } = await import('../services/reviewRequestService.js');
  if (!reviewRequestsEnabled()) throw new Error('REVIEW_REQUEST_EMAILS is not "on" here; refusing to run --apply');

  const outcomes = {};
  for (const o of orders) {
    try {
      const { status } = await emailReviewRequest(o._id.toString());
      outcomes[status] = (outcomes[status] || 0) + 1;
      console.log(`${customerOrderRef(o)} → ${status}`);
    } catch (err) {
      outcomes.failed = (outcomes.failed || 0) + 1;
      console.log(`${customerOrderRef(o)} → FAILED: ${err.message}`);
    }
  }
  console.log('\nResult:', JSON.stringify(outcomes));
}

// Run only when executed directly, so the pure helpers can be imported by tests.
if (import.meta.url === `file://${process.argv[1]}`) {
  main()
    .catch((err) => { console.error(err.message || err); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}
