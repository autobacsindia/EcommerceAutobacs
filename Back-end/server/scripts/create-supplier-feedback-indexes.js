/**
 * Build the supplier feedback indexes (models/SupplierFeedback.js). Production runs with
 * autoIndex off, so a deploy never builds them.
 *
 * SPEED ONLY. "One entry per supplier per order" does not wait for this script: it rests on
 * the _id index, which every collection has from its first document. Until this has run,
 * reads scan the (small) supplier_feedback collection.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-supplier-feedback-indexes.js           # dry run
 *   node scripts/create-supplier-feedback-indexes.js --apply   # build
 * Then: npm run audit-index-drift
 *
 * Rollback: db.supplier_feedback.dropIndex('supplier_feedback_supplier') and
 * ('supplier_feedback_order'). Nothing else reads them and no data changes.
 */
import mongoose from 'mongoose';
import SupplierFeedback from '../models/SupplierFeedback.js';
import { buildIndexes } from './create-supplier-bill-indexes.js';

const APPLY = process.argv.includes('--apply');
const TAG = '[supplier-feedback-indexes]';

export const TARGETS = [[SupplierFeedback, null]];

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex / autoCreate off: importing the models must not build or create anything.
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  console.log(`${TAG} ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'} on ${mongoose.connection.host} / ${mongoose.connection.name}`);
  await buildIndexes({ apply: APPLY, targets: TARGETS, retired: [], log: (line) => console.log(line.replace('[supplier-bill-indexes]', TAG)) });
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error(`${TAG} failed:`, err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
