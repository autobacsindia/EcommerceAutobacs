/**
 * Build the pre-order index on `orders` (staff list and sweep: services/preOrderStaffService.js).
 * Prod runs autoIndex off, so a deploy never builds it. Partial: it holds confirmed bookings
 * only, so it is empty until pre-orders are switched on. Building it still reads the whole
 * collection once; MongoDB builds it without blocking the site. Safe to run more than once.
 *
 * Run AFTER the code is deployed and BEFORE pre-orders are switched on.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-pre-order-index.js           # dry run
 *   node scripts/create-pre-order-index.js --apply   # build
 *
 * Rollback: db.orders.dropIndex('order_pre_order')
 */
import mongoose from 'mongoose';
import Order from '../models/Order.js';

const APPLY = process.argv.includes('--apply');
const TAG = '[pre-order-index]';

/** Read from the schema itself, so the script can never disagree with the model. */
export const INDEXES = Order.schema.indexes().filter(([, o]) => o.name === 'order_pre_order');

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = Order.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of INDEXES) {
    if (existing.has(options.name)) out.push([options.name, 'already there']);
    else if (apply) {
      await coll.createIndex(keys, options);
      out.push([options.name, 'built']);
    } else out.push([options.name, 'would build']);
  }
  for (const [name, state] of out) log(`${TAG} ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`${TAG} ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error(`${TAG} failed:`, err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
