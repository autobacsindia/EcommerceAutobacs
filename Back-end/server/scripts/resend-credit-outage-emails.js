#!/usr/bin/env node
/**
 * Re-send the customer emails that failed while ZeptoMail was out of credit.
 *
 * DRY RUN BY DEFAULT: lists what failed and what WOULD be re-sent; sends nothing.
 *
 * Two sources:
 *   1. The `notifications` BullMQ queue's FAILED set (kept 7 days). A failed
 *      order-progress / review-request / order-status job whose reason is "credit
 *      exhausted" is retried with job.retry() — the same handler, which is
 *      idempotent on the order's own stamps (Order.notifiedStatuses etc.), so a job
 *      whose email already went out some other way sends nothing.
 *   2. NotificationLog (the admin "Messages sent to customers" page): failed email
 *      rows in the window, counted by kind. REPORT ONLY — these are often sent
 *      outside the queue (sign-up verification, password reset, login link), and
 *      those links have expired: people request a new one instead.
 *
 * Never re-sent: login links, password resets, verification links (expired), and
 * internal staff alerts (the next scheduled run covers them).
 *
 * Run (prod). The queue's Redis is on Railway's private network, so run it INSIDE
 * the backend container, after this file is deployed:
 *   railway ssh -- node scripts/resend-credit-outage-emails.js            # dry run
 *   railway ssh -- node scripts/resend-credit-outage-emails.js --apply    # re-send
 * NotificationLog part only, from a laptop (Mongo is reachable, the queue is not):
 *   railway run node scripts/resend-credit-outage-emails.js --skip-queue
 * Options: --since=<ISO> (default 2026-12-09T18:00:00Z)  --until=<ISO> (default now)
 *
 * Rollback: none needed for a dry run. --apply only moves failed jobs back to
 * "waiting"; there is no undo for an email once sent, which is why --apply needs
 * the owner's explicit go-ahead.
 */
import mongoose from 'mongoose';
import { Queue } from 'bullmq';
import NotificationLog from '../models/NotificationLog.js';
import { createConnection } from '../queue/connection.js';

/** Customer-facing jobs worth re-sending. Everything else is reported, not retried. */
export const RESENDABLE_JOBS = new Set([
  'send-order-progress-email',
  'send-review-request',
  'send-order-status-email',
  'send-shipment-email',
  'send-order-invoice',
  'send-delivery-update-email',
  'send-extra-charge-receipt',
  'send-spin-prize-email',
]);

const CREDIT_RE = /credit exhausted|TM_5001/i;

export function parseArgs(argv) {
  const get = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
  const since = new Date(get('since') || '2026-12-09T18:00:00Z');
  const until = new Date(get('until') || Date.now());
  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || since >= until) {
    throw new Error('--since/--until must be valid ISO dates with since < until');
  }
  const skipQueue = argv.includes('--skip-queue');
  if (skipQueue && argv.includes('--apply')) throw new Error('--apply needs the queue; drop --skip-queue');
  return { apply: argv.includes('--apply'), skipQueue, since, until };
}

/** Split failed jobs into re-send / skip. Pure, so it is unit-tested. */
export function classifyFailedJobs(jobs, { since, until }) {
  const resend = [];
  const skip = [];
  for (const job of jobs) {
    const at = job.finishedOn || job.processedOn || job.timestamp;
    if (!at || at < since.getTime() || at > until.getTime()) continue;
    if (!CREDIT_RE.test(String(job.failedReason || ''))) continue;
    const row = {
      id: job.id,
      name: job.name,
      orderId: job.data?.orderId ? String(job.data.orderId) : null,
      failedAt: new Date(at).toISOString(),
    };
    (RESENDABLE_JOBS.has(job.name) ? resend : skip).push(row);
  }
  return { resend, skip };
}

async function queueReport({ apply, since, until }) {
  let queue;
  try {
    queue = new Queue('notifications', { connection: createConnection() });
    const jobs = await queue.getFailed(0, 999);
    const { resend, skip } = classifyFailedJobs(jobs, { since, until });

    console.log(`\nQueue: ${resend.length} customer email job(s) to re-send, ${skip.length} not re-sent`);
    for (const r of resend) console.log(`  RESEND  ${r.failedAt}  ${r.name}  order=${r.orderId ?? '-'}  job=${r.id}`);
    for (const r of skip) console.log(`  skip    ${r.failedAt}  ${r.name}  (internal or expired)`);

    if (apply) {
      let ok = 0;
      for (const r of resend) {
        const job = jobs.find((j) => j.id === r.id);
        try {
          await job.retry('failed');
          ok += 1;
        } catch (err) {
          console.error(`  ✗ could not retry job ${r.id}: ${err.message}`);
        }
      }
      console.log(`\nAPPLIED: ${ok}/${resend.length} job(s) moved back to the queue.`);
    }
  } catch (err) {
    console.log(`\nQueue: not reachable from here (${err.message}). Run inside the container: railway ssh -- node scripts/...`);
  } finally {
    await queue?.close().catch(() => {});
  }
}

async function logReport({ since, until }) {
  if (!process.env.MONGO_URI) {
    console.log('\nNotificationLog: MONGO_URI not set — skipped.');
    return;
  }
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false });
  try {
    const rows = await NotificationLog.aggregate([
      { $match: { type: 'email', status: 'failed', createdAt: { $gte: since, $lte: until } } },
      { $group: { _id: '$event', count: { $sum: 1 }, credit: { $sum: { $cond: [{ $regexMatch: { input: { $ifNull: ['$errorMessage', ''] }, regex: 'credit exhausted|TM_5001', options: 'i' } }, 1, 0] } } } },
      { $sort: { count: -1 } },
    ]);
    console.log('\nNotificationLog (customer emails that failed in the window; report only):');
    if (rows.length === 0) console.log('  none');
    for (const r of rows) console.log(`  ${String(r._id).padEnd(28)} ${r.count} failed (${r.credit} for credit)`);
  } finally {
    await mongoose.disconnect();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} — window ${opts.since.toISOString()} → ${opts.until.toISOString()}`);
  if (opts.skipQueue) console.log('\nQueue: skipped (--skip-queue).');
  else await queueReport(opts);
  await logReport(opts);
  if (!opts.apply) console.log('\nDry run: nothing was sent. Re-run with --apply only after the owner says "run it".');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(() => process.exit(0)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
