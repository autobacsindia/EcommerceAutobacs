/**
 * Build the import tracker's indexes (models/ImportShipment.js). Production runs with
 * autoIndex off, so a deploy never builds them; this script does, from the schema
 * itself (declared == built). The collection is NEW and empty when this first runs,
 * so every build is instant. Safe to run more than once. Run it right after the code
 * is deployed — until then the unique "one tracker per PR" guard is not enforced by
 * the database (the service still checks first).
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-import-shipment-indexes.js           # dry run
 *   node scripts/create-import-shipment-indexes.js --apply   # build
 * Then: npm run audit-index-drift
 *
 * Rollback: drop the four import_shipment_* indexes (or the collection) — nothing else reads them.
 */
import mongoose from 'mongoose';
import ImportShipment from '../models/ImportShipment.js';

const APPLY = process.argv.includes('--apply');
const TAG = '[import-shipment-indexes]';

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = ImportShipment.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of ImportShipment.schema.indexes()) {
    if (!options.name) throw new Error('every index must be named');
    let state;
    if (existing.has(options.name)) state = 'already there';
    else if (apply) {
      await coll.createIndex(keys, options);
      state = 'built';
    } else state = 'would build';
    out.push([`${coll.collectionName}.${options.name}`, state]);
  }
  for (const [name, state] of out) log(`${TAG} ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build its indexes behind our back.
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
