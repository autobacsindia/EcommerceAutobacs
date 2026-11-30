/**
 * Build the customer-app push indexes (prod runs autoIndex off, so a deploy never
 * builds them). Both collections are new and start empty, so this is instant and
 * safe while the site is live. Safe to run more than once.
 *
 *   apppushdevices.app_push_token     unique — one row per phone; a phone that signs in
 *                                      as someone else moves to them
 *   apppushdevices.app_push_user      a customer's phones, newest first
 *   apppushsends.app_push_send_key    unique — THE once-only guard: without it, a repeated
 *                                      webhook or job could send the same notification twice
 *   apppushsends.app_push_send_ttl    claim markers expire after 400 days
 *
 * Run AFTER the code is deployed (it can also run before; old code ignores these
 * collections). Do run it: the unique indexes are what make sends idempotent.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-app-push-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-app-push-indexes.js --apply   # build
 *
 * Rollback: db.apppushdevices.dropIndex('<name>') / db.apppushsends.dropIndex('<name>').
 */
import mongoose from 'mongoose';
import AppPushDevice from '../models/AppPushDevice.js';
import AppPushSend, { SEND_CLAIM_TTL_SECONDS } from '../models/AppPushSend.js';

const APPLY = process.argv.includes('--apply');

export const INDEXES = [
  [AppPushDevice, { token: 1 }, { unique: true, name: 'app_push_token' }],
  [AppPushDevice, { user: 1, updatedAt: -1 }, { name: 'app_push_user' }],
  [AppPushSend, { key: 1 }, { unique: true, name: 'app_push_send_key' }],
  [AppPushSend, { createdAt: 1 }, { expireAfterSeconds: SEND_CLAIM_TTL_SECONDS, name: 'app_push_send_ttl' }],
];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const [Model, keys, options] of INDEXES) {
    const coll = Model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    const label = `${coll.collectionName}.${options.name}`;
    if (existing.has(options.name)) {
      out.push([label, 'already there']);
    } else if (apply) {
      await coll.createIndex(keys, options);
      out.push([label, 'built']);
    } else {
      out.push([label, 'would build']);
    }
  }
  for (const [name, state] of out) log(`[app-push-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[app-push-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[app-push-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
