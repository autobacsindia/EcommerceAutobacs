/**
 * Re-run the browser-noise / customer-choice rules (utils/clientErrorNoise.js) over
 * the website errors already stored.
 *
 * Why: a rule only applies to reports that arrive AFTER it ships. Rows written
 * before — the window.ethereum, __firefox__ and "Java object is gone" rows from
 * November, and the "Customer closed the payment window" row — stay in the Open
 * list until they happen again, which for one-off browser noise is never. So the
 * Open list kept rows nobody could act on, and real errors hid among them.
 *
 * Only OPEN rows are touched; resolved ones keep their history. Each changed row
 * gets `status: 'noise'` and the rule id, exactly what a new report would get.
 *
 * Usage (from Back-end/server; prod via `railway run`, no dotenv):
 *   node scripts/reclassify-client-errors.js           # dry run: lists what would move
 *   node scripts/reclassify-client-errors.js --apply   # move them
 *
 * Rollback: the dry run and the apply both print every _id. To undo:
 *   db.clienterrors.updateMany({ _id: { $in: [<ids>] } }, { $set: { status: 'open' }, $unset: { noiseRule: '' } })
 */
import mongoose from 'mongoose';
import ClientError from '../models/ClientError.js';
import { classifyNoise } from '../utils/clientErrorNoise.js';
import { CLIENT_ERROR_STATUSES } from '../config/clientErrors.js';

const APPLY = process.argv.includes('--apply');

/**
 * @returns {Promise<Array<{ _id: string, rule: string, message: string }>>} the rows moved (or that would be)
 */
export async function reclassifyClientErrors({ apply = APPLY, log = console.log } = {}) {
  const rows = await ClientError.find(
    { status: CLIENT_ERROR_STATUSES.OPEN },
    { feature: 1, step: 1, message: 1, 'samples.stack': 1 },
  ).lean();
  const moves = [];
  for (const row of rows) {
    // Every sample must agree: one frame of our own code in any sample keeps it open.
    const stacks = (row.samples || []).map((s) => s.stack || '');
    const rules = (stacks.length ? stacks : ['']).map((stack) =>
      classifyNoise({ message: row.message, stack, feature: row.feature, step: row.step }));
    if (rules.every((r) => r && r === rules[0])) {
      moves.push({ _id: String(row._id), rule: rules[0], message: String(row.message).slice(0, 80) });
    }
  }
  for (const m of moves) log(`[reclassify] ${m._id}  ${m.rule.padEnd(24)} ${m.message}`);
  if (apply) {
    for (const m of moves) {
      // Re-check the status in the filter: a row resolved meanwhile is left alone.
      await ClientError.updateOne(
        { _id: m._id, status: CLIENT_ERROR_STATUSES.OPEN },
        { $set: { status: CLIENT_ERROR_STATUSES.NOISE, noiseRule: m.rule } },
      );
    }
  }
  log(`[reclassify] ${moves.length} of ${rows.length} open rows ${apply ? 'moved to Filtered' : 'would move to Filtered (dry run)'}`);
  return moves;
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  // autoIndex off: importing the model must not build every declared index.
  await mongoose.connect(uri, { autoIndex: false });
  const { host, name } = mongoose.connection;
  console.log(`[reclassify] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply to move)'} on ${host}/${name}`);
  await reclassifyClientErrors();
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(async (err) => {
    console.error('[reclassify] failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
