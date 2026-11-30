/**
 * Rename the 8 vehicles whose make was typed as "brand + model", or with a
 * different capitalisation, so each sits under its real brand in the
 * "Pick your make" list (app My garage, website Shop by car).
 *
 * Before: makes "toyota", "Toyota Hilux", "toyota hilux", "Toyota Fortuner",
 * "Toyota Innova", "mercedes benz", "Suzuki" beside the real "Toyota",
 * "Mercedes-Benz", "Maruti". Owner approved the target names 2026-11-30.
 *
 * What it changes: ONLY `make` and `model` on these 8 vehicle documents, by _id.
 *   - Product fitment points at the vehicle _id, so every product stays linked.
 *   - `slug` is NOT changed, so /model/<slug> pages and the sitemap keep their URLs.
 *   - Atlas Search indexes the products' ObjectId refs, not names: nothing to resync.
 *
 * Safety:
 *   - DRY-RUN by default. Writes only with --apply.
 *   - Each row is written only if it still has the exact old make/model, so a
 *     row someone already edited by hand is reported and left alone.
 *   - Refuses if the new make+model already exists on another vehicle.
 *   - Idempotent: a row already at the new name is skipped.
 *   - Prints the rollback command (--rollback writes the old names back the same way).
 *
 * After --apply, flush the response cache so the make list updates at once:
 *   railway ssh -- npm run flush-cache
 *
 * Run (prod env from Railway, no local .env):
 *   railway run node scripts/fix-vehicle-makes.js            # dry run
 *   railway run node scripts/fix-vehicle-makes.js --apply    # write
 *   railway run node scripts/fix-vehicle-makes.js --rollback --apply
 */
import mongoose from 'mongoose';
import Vehicle from '../models/Vehicle.js';

export const RENAMES = [
  { id: '6ace223f9717f342ba5a9f5c', from: ['toyota', 'innova'], to: ['Toyota', 'Innova'] },
  { id: '6b03fb316562a1f9b585dfc3', from: ['Toyota Hilux', 'revo'], to: ['Toyota', 'Hilux Revo'] },
  { id: '6af803fd924187e4478fbd60', from: ['toyota hilux', 'travo'], to: ['Toyota', 'Hilux Travo'] },
  { id: '6af58a2d16d94af1b3f1e238', from: ['Toyota Fortuner', 'Type 2'], to: ['Toyota', 'Fortuner Type 2'] },
  { id: '6af4166aefe7f08bb4a2ad22', from: ['Toyota Innova', 'Type 3'], to: ['Toyota', 'Innova Type 3'] },
  { id: '6af4197eefe7f08bb4a2d83b', from: ['Toyota Innova', 'Type 4'], to: ['Toyota', 'Innova Type 4'] },
  { id: '6ace0b30f2a4dde3868bbcee', from: ['mercedes benz', 'GLC'], to: ['Mercedes-Benz', 'GLC'] },
  { id: '6afd52e2bb753f36c05e716d', from: ['Suzuki', 'Envicto'], to: ['Maruti', 'Invicto'] },
];

/**
 * Decide what to do with one rename, given the current vehicle document and any
 * other vehicle that already carries the target name. Pure, for tests.
 * @returns {{action: 'write'|'skip'|'refuse', reason: string}}
 */
export function planRename(change, current, clash) {
  const [fromMake, fromModel] = change.from;
  const [toMake, toModel] = change.to;
  if (!current) return { action: 'refuse', reason: 'vehicle not found' };
  if (current.make === toMake && current.model === toModel) return { action: 'skip', reason: 'already renamed' };
  if (current.make !== fromMake || current.model !== fromModel) {
    return { action: 'refuse', reason: `changed since planning: now "${current.make} / ${current.model}"` };
  }
  if (clash) return { action: 'refuse', reason: `"${toMake} / ${toModel}" already exists (${clash._id})` };
  return { action: 'write', reason: `"${fromMake} / ${fromModel}" → "${toMake} / ${toModel}"` };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const rollback = args.has('--rollback');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI not set (run with `railway run`)');

  // autoIndex:false — connecting must never build indexes on the target cluster.
  await mongoose.connect(uri, { autoIndex: false });
  console.log(`fix-vehicle-makes  mode=${apply ? 'APPLY' : 'DRY-RUN'}${rollback ? ' ROLLBACK' : ''}  db=${mongoose.connection.name}`);

  const changes = rollback ? RENAMES.map((c) => ({ ...c, from: c.to, to: c.from })) : RENAMES;
  let written = 0;
  let refused = 0;
  for (const change of changes) {
    const current = await Vehicle.findById(change.id).select('make model slug').lean();
    const clash = await Vehicle.findOne({
      _id: { $ne: change.id },
      make: new RegExp(`^${change.to[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
      model: new RegExp(`^${change.to[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    }).select('_id').lean();
    const plan = planRename(change, current, clash);
    console.log(`  [${plan.action}] ${change.id} ${current?.slug ?? ''}  ${plan.reason}`);
    if (plan.action === 'refuse') refused += 1;
    if (plan.action !== 'write' || !apply) continue;
    // Conditional on the old values: a concurrent admin edit makes this a no-op.
    const res = await Vehicle.updateOne(
      { _id: change.id, make: change.from[0], model: change.from[1] },
      { $set: { make: change.to[0], model: change.to[1] } },
    );
    written += res.modifiedCount;
  }

  console.log(`\n${apply ? `written: ${written}` : 'dry run, nothing written'}; refused: ${refused}`);
  if (apply && written) {
    console.log('Next: railway ssh -- npm run flush-cache');
    if (!rollback) console.log('Undo: railway run node scripts/fix-vehicle-makes.js --rollback --apply');
  }
  await mongoose.connection.close();
  if (refused) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().catch(async (err) => {
    console.error(err);
    await mongoose.connection.close().catch(() => {});
    process.exit(1);
  });
}
