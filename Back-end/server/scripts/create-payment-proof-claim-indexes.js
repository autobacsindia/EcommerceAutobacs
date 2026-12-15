/**
 * Build the PaymentProofClaim index (the admin's screenshot / UTR reuse guard,
 * services/payProofCheckService.js) on a cluster. Prod runs autoIndex off, so a
 * deploy never builds it. The collection is new and starts empty: instant and
 * safe while the site is live. Safe to run more than once.
 *
 *   payment_proof_claim_key   unique — one payment per screenshot / per UTR
 *
 * Run AFTER the code is deployed. Until it runs, reuse is still refused by the
 * look-up before paying; only two payments pressed at the very same moment with
 * the same screenshot could both get through — so do run it.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-payment-proof-claim-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-payment-proof-claim-indexes.js --apply   # build
 *
 * Rollback: db.payment_proof_claims.dropIndex('payment_proof_claim_key').
 */
import mongoose from 'mongoose';
import PaymentProofClaim from '../models/PaymentProofClaim.js';

const APPLY = process.argv.includes('--apply');

/** Read from the schema itself, so the script can never disagree with the model. */
export const INDEXES = PaymentProofClaim.schema.indexes();

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = PaymentProofClaim.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of INDEXES) {
    if (existing.has(options.name)) {
      out.push([options.name, 'already there']);
    } else if (apply) {
      await coll.createIndex(keys, options);
      out.push([options.name, 'built']);
    } else {
      out.push([options.name, 'would build']);
    }
  }
  for (const [name, state] of out) log(`[payment-proof-claim-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[payment-proof-claim-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[payment-proof-claim-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
