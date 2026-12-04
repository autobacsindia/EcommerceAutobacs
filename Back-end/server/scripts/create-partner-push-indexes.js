/**
 * Build the Autobacs Partner phone-notification indexes (prod runs autoIndex
 * off, so a deploy never builds them). Both collections are new and start
 * empty, so this is instant and safe while the site is live. Safe to re-run.
 *
 *   supplierpushdevices.partner_push_token          unique — one row per phone
 *   supplierpushdevices.partner_push_account        a supplier's phones, newest first
 *   supplierpushdevices.partner_push_stale          the 120-day clean-up
 *   supplierpushstates.partner_push_state_account   unique — one "already sent" row per supplier
 *
 * Run AFTER the code is deployed. Until then pushes still work; two app
 * launches racing on one new token could leave a duplicate row.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/create-partner-push-indexes.js           # dry run
 *   node scripts/create-partner-push-indexes.js --apply   # build
 *
 * Rollback: db.supplierpushdevices.drop(); db.supplierpushstates.drop()
 * (no other code reads them; the app simply stops getting pushes).
 */
import mongoose from 'mongoose';
import SupplierPushDevice from '../models/SupplierPushDevice.js';
import SupplierPushState from '../models/SupplierPushState.js';

const APPLY = process.argv.includes('--apply');

export const INDEXES = [
  [SupplierPushDevice, { token: 1 }, { unique: true, name: 'partner_push_token' }],
  [SupplierPushDevice, { account: 1, updatedAt: -1 }, { name: 'partner_push_account' }],
  [SupplierPushDevice, { updatedAt: 1 }, { name: 'partner_push_stale' }],
  [SupplierPushState, { account: 1 }, { unique: true, name: 'partner_push_state_account' }],
];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const [Model, keys, options] of INDEXES) {
    const coll = Model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    const label = `${coll.collectionName}.${options.name}`;
    if (existing.has(options.name)) out.push([label, 'already there']);
    else if (apply) {
      await coll.createIndex(keys, options);
      out.push([label, 'built']);
    } else out.push([label, 'would build']);
  }
  for (const [name, state] of out) log(`[partner-push-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[partner-push-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[partner-push-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
