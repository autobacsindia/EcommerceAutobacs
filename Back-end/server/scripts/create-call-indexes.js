/**
 * Build the indexes the call log (Calls page) reads through. Prod runs autoIndex off,
 * so a deploy never builds them. Safe to run more than once.
 *
 * phonecalls (new collection, starts empty — instant):
 *   phone_call_recent          every call, newest first (GTM head / admin)
 *   phone_call_agent           one salesperson's calls
 *   phone_call_status          answered / missed filter and the missed-call counts
 *   phone_call_caller          a caller's calls (lead page, usual salesperson)
 *   phone_call_callback_open   "To call back" (open ones only)
 * One row per call does NOT depend on these: the row is keyed by `_id`.
 *
 * Run AFTER the code is deployed (any time — the collection is small).
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-call-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-call-indexes.js --apply   # build
 *
 * Rollback: db.phonecalls.dropIndex('<name>').
 */
import mongoose from 'mongoose';
import PhoneCall from '../models/PhoneCall.js';

const APPLY = process.argv.includes('--apply');

/** Every index this script owns (read from the model, so it cannot drift). */
export const INDEXES = PhoneCall.schema.indexes()
  .filter(([, o]) => o?.name)
  .map(([keys, options]) => ({ model: PhoneCall, keys, options }));

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const out = [];
  for (const { model, keys, options } of INDEXES) {
    const coll = model.collection;
    const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
    let state;
    if (existing.has(options.name)) state = 'already there';
    else if (apply) {
      await coll.createIndex(keys, options);
      state = 'built';
    } else state = 'would build';
    out.push([`${coll.collectionName}.${options.name}`, state]);
  }
  for (const [name, state] of out) log(`[call-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the models must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[call-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[call-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
