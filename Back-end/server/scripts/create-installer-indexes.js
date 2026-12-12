/**
 * Build the Installer indexes (Installer Finder, /installers) on a cluster.
 * Prod runs autoIndex off, so a deploy never builds them. The collection is new
 * and starts empty, so this is instant and safe while the site is live. Safe to
 * run more than once.
 *
 *   slug_1                                          unique — one page per slug
 *   isActive_1_name_1__id_1                         the public list, A→Z (cursor)
 *   isActive_1_stateKey_1_cityKey_1_name_1__id_1    the list narrowed to a state / city
 *   isActive_1_pincode_1                            the list narrowed to a pincode
 *
 * Run AFTER the code is deployed. Until it runs the finder still works (the list
 * is small), but two installers could be saved with the same slug — so do run it.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node --import=dotenv/config scripts/create-installer-indexes.js           # dry run
 *   node --import=dotenv/config scripts/create-installer-indexes.js --apply   # build
 *
 * Rollback: db.installers.dropIndex('<name>') for each, or db.installers.drop() while empty.
 */
import mongoose from 'mongoose';
import Installer from '../models/Installer.js';

const APPLY = process.argv.includes('--apply');

/** Read from the schema itself, so the script can never disagree with the model. */
export const INDEXES = Installer.schema.indexes();

export async function buildIndexes({ apply = APPLY, log = console.log } = {}) {
  const coll = Installer.collection;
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
  for (const [name, state] of out) log(`[installer-indexes] ${name}: ${state}`);
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`[installer-indexes] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to build)'}`);
  await buildIndexes();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[installer-indexes] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
