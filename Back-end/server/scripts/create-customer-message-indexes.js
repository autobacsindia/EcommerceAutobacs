/**
 * Get NotificationLog ready for the "Messages sent to customers" page (prod runs
 * autoIndex off, so a deploy never builds an index).
 *
 * 1. Indexes — read from models/NotificationLog.js, so this cannot drift from it:
 *      notification_recent      { createdAt: -1, _id: -1 }           the list, newest first
 *      notification_recipient   { recipient: 1, createdAt: -1 }      search by email / WhatsApp number
 *      notification_order_ref   { orderRef: 1, createdAt: -1 }       search by order number (sparse)
 *      notification_cust_phone  { customerPhone: 1, createdAt: -1 }  search by phone (sparse)
 *
 * 2. Backfill — WhatsApp rows written before 2026-12 do not carry who they were for.
 *    For each such row: orderRef from its orderId, customerPhone from the number it
 *    was sent to, customerName from the order's delivery name. Reads only the orders
 *    those rows point at; changes nothing but those three fields; never a row that
 *    already has them. Without it the old rows still SHOW (the page reads the order),
 *    they just cannot be found by order number or customer name.
 *
 * The collection is small (90-day TTL), so both steps are quick on the live cluster.
 * Safe to run more than once. Until it runs the page works, only slower.
 *
 * Run AFTER the code is deployed.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-customer-message-indexes.js           # dry run: prints what it would do
 *   node scripts/create-customer-message-indexes.js --apply   # build + backfill
 *
 * Rollback:
 *   db.notificationlogs.dropIndex('<name>') for each of the four names above;
 *   db.notificationlogs.updateMany({ type: 'whatsapp' }, { $unset: { orderRef: '', customerName: '', customerPhone: '' } })
 *   (new rows write those fields themselves, so only do that after rolling the code back).
 */
import mongoose from 'mongoose';
import NotificationLog from '../models/NotificationLog.js';
import Order from '../models/Order.js';

const APPLY = process.argv.includes('--apply');
const NAMES = new Set(['notification_recent', 'notification_recipient', 'notification_order_ref', 'notification_cust_phone']);
const BATCH = 500;

/** [keys, options] for the history page's indexes, as the schema declares them. */
export const INDEXES = NotificationLog.schema.indexes().filter(([, o]) => NAMES.has(o?.name));

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = NotificationLog.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of INDEXES) {
    if (existing.has(options.name)) out.push([options.name, 'already there']);
    else if (apply) {
      await coll.createIndex(keys, options);
      out.push([options.name, 'built']);
    } else out.push([options.name, 'would build']);
  }
  for (const [name, state] of out) log(`[customer-message-indexes] ${name}: ${state}`);
  return out;
}

const refOf = (orderId) => `AB-${String(orderId).slice(-8).toUpperCase()}`;

/**
 * Fill orderRef / customerPhone / customerName on WhatsApp rows that lack an orderRef.
 * Walks by _id in batches, so it is bounded and restartable.
 * @returns {Promise<{rows: number, updated: number}>}
 */
export async function backfillWho({ apply = APPLY, log = console.log } = {}) {
  let last = null;
  let rows = 0;
  let updated = 0;
  for (;;) {
    const batch = await NotificationLog.find({
      type: 'whatsapp',
      orderId: { $type: 'objectId' },
      orderRef: { $exists: false },
      ...(last ? { _id: { $gt: last } } : {}),
    }).sort({ _id: 1 }).limit(BATCH).select('orderId recipient').lean();
    if (!batch.length) break;
    last = batch[batch.length - 1]._id;
    rows += batch.length;

    const orders = await Order.find({ _id: { $in: [...new Set(batch.map((r) => String(r.orderId)))] } })
      .select('shippingAddress.fullName').lean();
    const nameOf = new Map(orders.map((o) => [String(o._id), String(o.shippingAddress?.fullName || '').trim().slice(0, 120)]));

    const ops = batch.map((r) => {
      const name = nameOf.get(String(r.orderId));
      const phone = typeof r.recipient === 'string' && r.recipient.startsWith('+') ? r.recipient : '';
      return {
        updateOne: {
          // Re-checked in the filter: a row another run already filled is left alone.
          filter: { _id: r._id, orderRef: { $exists: false } },
          update: { $set: { orderRef: refOf(r.orderId), ...(phone ? { customerPhone: phone } : {}), ...(name ? { customerName: name } : {}) } },
        },
      };
    });
    if (apply) {
      const res = await NotificationLog.bulkWrite(ops, { ordered: false });
      updated += res.modifiedCount || 0;
    }
  }
  log(`[customer-message-indexes] backfill: ${rows} WhatsApp row(s) without customer details — ${apply ? `${updated} filled` : 'would fill them'}`);
  return { rows, updated };
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[customer-message-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build and backfill)'}`);
  await buildIndexes();
  await backfillWho();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[customer-message-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
