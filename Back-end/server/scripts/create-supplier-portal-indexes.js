/**
 * Build the Autobacs Partner (supplier app) indexes. Production runs with
 * autoIndex off, so a deploy never builds them; this script does, from the
 * schemas themselves (declared == built, no hand-copied specs to drift).
 *
 * The four supplier-portal collections were NEW and empty when this first ran (SupplierEnquiry,
 * added later, is small), so every build is
 * instant. Safe to run more than once. Run it right after the code is deployed.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-supplier-portal-indexes.js           # dry run
 *   node scripts/create-supplier-portal-indexes.js --apply   # build
 * Then: npm run audit-index-drift
 *
 * Rollback: drop the named indexes (or the empty collections) — nothing else reads them.
 */
import mongoose from 'mongoose';
import SupplierAccount from '../models/SupplierAccount.js';
import SupplierListing from '../models/SupplierListing.js';
import SupplierPriceReview from '../models/SupplierPriceReview.js';
import MarginRule from '../models/MarginRule.js';
import SupplierEnquiry from '../models/SupplierEnquiry.js';
import PaymentRequest from '../models/PaymentRequest.js';
import SupplierStockMove from '../models/SupplierStockMove.js';
import SupplierExpense from '../models/SupplierExpense.js';
import SupplierSerial from '../models/SupplierSerial.js';
import SupplierStockTake from '../models/SupplierStockTake.js';

const APPLY = process.argv.includes('--apply');
const TAG = '[supplier-portal-indexes]';
// SupplierEnquiry / PaymentRequest: their existing indexes report "already there"; only
// supplier_enquiry_supplier and payment_request_supplier (2026-11-29, the app's enquiry and
// payment lists) are new. 2026-12-10: SupplierSerial (new, empty) and
// stock_move_serial on SupplierStockMove (godowns + serial numbers) are new.
// 2026-12-22: SupplierStockTake (new, empty) and stock_move_take on SupplierStockMove are new. Run the dry run first: it lists exactly what would be built.
export const MODELS = [SupplierAccount, SupplierListing, SupplierPriceReview, MarginRule, SupplierEnquiry, PaymentRequest, SupplierStockMove, SupplierExpense, SupplierSerial, SupplierStockTake];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const Model of MODELS) {
    const coll = Model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    for (const [keys, options] of Model.schema.indexes()) {
      const name = options.name;
      if (!name) throw new Error(`${Model.modelName}: every index must be named`);
      let state;
      if (existing.has(name)) state = 'already there';
      else if (apply) {
        await coll.createIndex(keys, options);
        state = 'built';
      } else state = 'would build';
      out.push([`${Model.collection.collectionName}.${name}`, state]);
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
