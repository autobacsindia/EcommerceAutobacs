/**
 * Build the JourneyVisit indexes (customer behaviour) on a cluster. Prod runs autoIndex
 * off, so a deploy never builds them. The collection is new and starts empty, so this is
 * instant and safe while the site is live. Safe to run more than once.
 *
 *   day_1__id_1    the page's date range
 *   visitor_1      one visitor's visits (to forget them)
 *   expireAt_ttl   TTL: a visit goes after 90 days. Partial filter `$type: 'date'`.
 *
 * Run it BEFORE switching `customer-behaviour` on: without it visits never expire.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-journey-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-journey-indexes.js --apply   # build
 *
 * Rollback: db.journeyvisits.dropIndex('<name>') for each, or db.journeyvisits.drop().
 */
import mongoose from 'mongoose';
import JourneyVisit from '../models/JourneyVisit.js';

const APPLY = process.argv.includes('--apply');

/** Read from the schema itself, so the script can never disagree with the model. */
export const INDEXES = JourneyVisit.schema.indexes();

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = JourneyVisit.collection;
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
  for (const [name, state] of out) log(`[journey-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[journey-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[journey-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
