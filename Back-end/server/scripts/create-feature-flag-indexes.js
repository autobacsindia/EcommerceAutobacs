/**
 * Build the FeatureFlag index (feature switches) on a cluster.
 * Prod runs autoIndex off, so a deploy never builds them. The collection is new
 * and starts empty, so this is instant and safe while the site is live. Safe to
 * run more than once.
 *
 *   app_1_key_1   unique — one row per switch; also "all switches of one app"
 *
 * Run AFTER the code is deployed. Until it runs, two simultaneous first changes of the
 * same switch could create two rows (reads then pick either). So do run it.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-feature-flag-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-feature-flag-indexes.js --apply   # build
 *
 * Rollback: db.featureflags.dropIndex('<name>') for each, or db.featureflags.drop().
 */
import mongoose from 'mongoose';
import FeatureFlag from '../models/FeatureFlag.js';

const APPLY = process.argv.includes('--apply');

/** Read from the schema itself, so the script can never disagree with the model. */
export const INDEXES = FeatureFlag.schema.indexes();

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = FeatureFlag.collection;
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
  for (const [name, state] of out) log(`[feature-flag-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[feature-flag-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[feature-flag-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
