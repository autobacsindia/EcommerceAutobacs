/**
 * Build the customer-app inbox indexes (prod runs autoIndex off, so a deploy never
 * builds them). The collection is new and starts empty, so this is instant and safe
 * while the site is live. Safe to run more than once.
 *
 *   appinboxitems.app_inbox_key      unique — THE once-only guard: without it a repeated
 *                                    webhook or job could save the same update twice
 *   appinboxitems.app_inbox_user     a customer's list, newest first (cursor = _id)
 *   appinboxitems.app_inbox_unread   unread badge count (partial: read:false rows only)
 *   appinboxitems.app_inbox_ttl      rows expire at expiresAt (a year); partial on
 *                                    expiresAt being a date — never a blanket TTL
 *
 * Run AFTER the code is deployed (before is fine too: old code ignores the collection).
 * Do run it: until app_inbox_key exists, the upsert is still one row per key in the
 * normal case, but two exactly-concurrent first writes could both insert.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-app-inbox-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-app-inbox-indexes.js --apply   # build
 *
 * Rollback: db.appinboxitems.dropIndex('<name>'), or db.appinboxitems.drop() to remove
 * the feature's data entirely.
 */
import mongoose from 'mongoose';
import AppInboxItem from '../models/AppInboxItem.js';

const APPLY = process.argv.includes('--apply');

export const INDEXES = [
  [{ key: 1 }, { unique: true, name: 'app_inbox_key' }],
  [{ user: 1, _id: -1 }, { name: 'app_inbox_user' }],
  [{ user: 1 }, { name: 'app_inbox_unread', partialFilterExpression: { read: false } }],
  [{ expiresAt: 1 }, { name: 'app_inbox_ttl', expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } }],
];

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = AppInboxItem.collection;
  const existing = new Set((await coll.indexes().catch(() => [])).map((i) => i.name));
  const out = [];
  for (const [keys, options] of INDEXES) {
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
  for (const [name, state] of out) log(`[app-inbox-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[app-inbox-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[app-inbox-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
