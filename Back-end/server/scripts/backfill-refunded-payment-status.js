/**
 * Bring `paymentStatus` in line with the money for orders refunded BEFORE the fix.
 *
 * THE PROBLEM
 * An order refunded line by line (out-of-stock cancellations), or by a mix of a
 * cancelled line and a return, never moved from `paid` to `refunded` even after every
 * rupee had gone back. New refunds are handled by services/orderPaymentStatusService.js;
 * this repairs the orders that completed earlier.
 *
 * WHAT IT DOES
 *   1. Finds orders that read `paid` and carry at least one COMPLETED line refund or
 *      return refund.
 *   2. For each, recomputes from the refund records (the same arithmetic the live code
 *      uses) whether completed refunds cover the whole capture.
 *   3. Dry run: prints them and changes nothing.
 *      --apply: sets paymentStatus `paid` → `refunded` with a compare-and-set, so an
 *      order that changed in the meantime is skipped, never overwritten.
 *
 * It writes ONE field. It sends no email or WhatsApp, calls no gateway, and never
 * touches a total, a refund record or the order status.
 *
 * ROLLBACK
 * --apply prints the ids it changed. To undo:
 *   node scripts/backfill-refunded-payment-status.js --rollback=<id1>,<id2>,… --apply
 * which moves exactly those orders `refunded` → `paid` (again compare-and-set).
 *
 * Usage (production: through `railway run`, which supplies MONGO_URI — no dotenv here,
 * the local .env points at the TEST cluster):
 *   railway run node scripts/backfill-refunded-payment-status.js            # dry run
 *   railway run node scripts/backfill-refunded-payment-status.js --apply
 */

import mongoose from 'mongoose';
import Order from '../models/Order.js';
import ReturnRequest from '../models/ReturnRequest.js';
import orderRepository from '../repositories/orderRepository.js';
import { settledRefundState, RETURN_REFUND_FIELDS } from '../services/orderPaymentStatusService.js';

const ARGS = process.argv.slice(2);
const APPLY = ARGS.includes('--apply');
const ROLLBACK = (ARGS.find((a) => a.startsWith('--rollback=')) || '').slice('--rollback='.length)
  .split(',').map((s) => s.trim()).filter(Boolean);
const BATCH = 200;
const FIELDS = 'paymentStatus status totalAmount gatewayOffer cancellations._id cancellations.refund refundDetails priceCorrections createdAt';

const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN')}`;

async function rollback() {
  if (ROLLBACK.some((id) => !mongoose.isValidObjectId(id))) throw new Error('--rollback takes order ids separated by commas.');
  console.log(`${APPLY ? 'ROLLBACK' : 'ROLLBACK (dry run)'}: ${ROLLBACK.length} order(s) refunded → paid`);
  for (const id of ROLLBACK) {
    const moved = APPLY ? await orderRepository.movePaymentStatus(id, 'refunded', 'paid') : false;
    console.log(`  ${id}  ${APPLY ? (moved ? 'moved back to paid' : 'skipped (not "refunded" any more)') : 'would move back to paid'}`);
  }
}

async function backfill() {
  // Orders whose refunds live on returns are found through the returns themselves.
  const viaReturns = await ReturnRequest.distinct('order', { 'refund.status': 'completed' });
  const filter = {
    paymentStatus: 'paid',
    $or: [{ 'cancellations.refund.status': 'completed' }, { _id: { $in: viaReturns } }],
  };

  const changed = [];
  let seen = 0;
  let found = 0;
  let last = null;
  for (;;) {
    const page = await Order.find(last ? { ...filter, _id: { $gt: last } } : filter)
      .select(FIELDS).sort({ _id: 1 }).limit(BATCH).lean();
    if (!page.length) break;
    last = page[page.length - 1]._id;
    seen += page.length;

    const returns = await ReturnRequest.find({ order: { $in: page.map((o) => o._id) } })
      .select(`order ${RETURN_REFUND_FIELDS}`).lean();
    const byOrder = new Map();
    for (const r of returns) byOrder.set(String(r.order), [...(byOrder.get(String(r.order)) || []), r]);

    for (const order of page) {
      const state = settledRefundState(order, byOrder.get(String(order._id)) || []);
      if (!state.fullyRefunded) continue;
      found += 1;
      const moved = APPLY ? await orderRepository.movePaymentStatus(order._id, 'paid', 'refunded') : false;
      if (moved) changed.push(String(order._id));
      console.log(`  ${order._id}  order ${order.status}  captured ${rupees(state.capturedPaise)}  refunded ${rupees(state.settledPaise)}  `
        + `${APPLY ? (moved ? '→ refunded' : 'skipped (changed meanwhile)') : 'would become refunded'}`);
    }
  }

  console.log(`\nChecked ${seen} paid order(s) with a completed refund; ${found} fully refunded.`);
  if (!APPLY) { console.log('Dry run — nothing was changed. Add --apply to write.'); return; }
  console.log(`Changed ${changed.length}.`);
  if (changed.length) console.log(`To undo:\n  node scripts/backfill-refunded-payment-status.js --rollback=${changed.join(',')} --apply`);
}

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error('MONGO_URI is not set. Run through `railway run` for production.');
  // autoIndex / autoCreate OFF: this script imports models, and connecting must never
  // build an index or create a collection on the cluster it points at.
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  try {
    await (ROLLBACK.length ? rollback() : backfill());
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
