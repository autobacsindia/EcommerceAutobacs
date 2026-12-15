/**
 * Build the courier partner indexes (owner, 2026-12-15: Courier partner payments).
 * Production runs with autoIndex off, so a deploy never builds them; this script
 * does, from the schemas themselves (declared == built).
 *
 *   courierpartners.courier_partner_name          (new, empty collection — instant)
 *   courierpartners.courier_partner_active_name   (new, empty collection — instant)
 *   paymentrequests.payment_request_courier       (every payment request, a null key
 *                                                  for non-courier rows — seconds)
 *   paymentrequests.payment_request_courier_recent (partial: courier rows only — instant)
 * Every other declared index on these models reports "already there".
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv). Run AFTER the code is deployed:
 *   node scripts/create-courier-partner-indexes.js           # dry run: lists what would be built
 *   node scripts/create-courier-partner-indexes.js --apply   # build
 * Then: npm run audit-index-drift
 *
 * Rollback: drop the four named indexes — nothing else reads them (the courier views
 * then fall back to slower scans; nothing breaks).
 */
import mongoose from 'mongoose';
import CourierPartner from '../models/CourierPartner.js';
import PaymentRequest from '../models/PaymentRequest.js';

const APPLY = process.argv.includes('--apply');
const TAG = '[courier-partner-indexes]';
export const MODELS = [CourierPartner, PaymentRequest];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const Model of MODELS) {
    const coll = Model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    for (const [keys, options] of Model.schema.indexes()) {
      const { name } = options;
      if (!name) throw new Error(`${Model.modelName}: every index must be named`);
      let state;
      if (existing.has(name)) state = 'already there';
      else if (apply) {
        await coll.createIndex(keys, options);
        state = 'built';
      } else state = 'would build';
      out.push([`${coll.collectionName}.${name}`, state]);
    }
  }
  for (const [name, state] of out) log(`${TAG} ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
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
