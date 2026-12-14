/**
 * Backfill `PaymentRequest.payment.transactionAt` on old paid requests and build
 * the index the Paid tab now sorts on.
 *
 * Why: Accounts asked (2026-12-14) for paid payments listed by the LATEST PAYMENT
 * DONE. The Paid tab now opens on "latest payment first", which sorts on
 * payment.transactionAt — when the money moved. Every way of paying stamps it
 * (mark paid, batch pay, credit-settled, subscription already paid), but requests
 * paid before that field existed have none, and sort after every dated row until
 * this runs. For them the best known time is when it was recorded (payment.paidAt),
 * which is exactly what every screen already shows for them (transactionAt || paidAt).
 *
 * Safe to run more than once and while the site is live: it only touches paid
 * requests with no transactionAt, and the write is conditional on that, so a
 * payment edited meanwhile keeps its own time.
 *
 * Indexes: prod runs autoIndex off, so payment_request_status_txn is built here.
 * Order: deploy first or after — both are fine (old code never reads the index,
 * and new code lists un-backfilled rows last, just not in their right place).
 *
 * Usage (prod: through `railway run`, from a folder with no .env, without dotenv):
 *   node scripts/backfill-payment-transaction-at.js           # dry run: target, counts, sample
 *   node scripts/backfill-payment-transaction-at.js --apply   # write, then build the index
 *
 * Rollback:
 *   db.paymentrequests.dropIndex('payment_request_status_txn')
 *   (the copied times equal paidAt, which every screen already showed for these
 *   rows; the dry run's sample lists them if a full undo is ever wanted)
 */

import mongoose from 'mongoose';
import PaymentRequest from '../models/PaymentRequest.js';

const APPLY = process.argv.includes('--apply');

export const MISSING = Object.freeze({ status: 'paid', 'payment.transactionAt': null, 'payment.paidAt': { $type: 'date' } });
export const INDEX = [{ status: 1, 'payment.transactionAt': -1, _id: -1 }, { name: 'payment_request_status_txn' }];

/** Copies paidAt into transactionAt where it is missing; returns { missing, written }. */
export async function backfill({ apply = false, log = console.log } = {}) {
  const coll = PaymentRequest.collection;
  const missing = await coll.countDocuments(MISSING);
  const sample = await coll.find(MISSING, { projection: { number: 1, 'payment.paidAt': 1 } }).limit(10).toArray();
  log(`[tx-at] paid requests with no transaction time: ${missing}`);
  log('[tx-at] sample:', JSON.stringify(sample.map((r) => ({ number: r.number, paidAt: r.payment?.paidAt })), null, 2));
  if (!apply || !missing) return { missing, written: 0 };
  const res = await coll.updateMany(MISSING, [{ $set: { 'payment.transactionAt': '$payment.paidAt' } }]);
  log(`[tx-at] written: ${res.modifiedCount}`);
  return { missing, written: res.modifiedCount };
}

export async function buildIndex({ apply = false, log = console.log } = {}) {
  const [keys, options] = INDEX;
  const existing = new Set((await PaymentRequest.collection.indexes()).map((i) => i.name));
  if (existing.has(options.name)) { log(`[tx-at] index ${options.name}: already there`); return 'exists'; }
  if (!apply) { log(`[tx-at] index ${options.name}: would build`); return 'would_build'; }
  await PaymentRequest.collection.createIndex(keys, options);
  log(`[tx-at] index ${options.name}: built`);
  return 'built';
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  const { host, name } = mongoose.connection;
  console.log(`[tx-at] target ${host} / ${name} — ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to write)'}`);
  await backfill({ apply: APPLY });
  await buildIndex({ apply: APPLY });
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[tx-at] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
