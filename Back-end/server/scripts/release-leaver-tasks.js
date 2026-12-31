/**
 * Moves the open tasks still in the name of people who left before the hourly check
 * began (services/staffLeaverTasks.js, which looks after everyone since).
 *
 *   npm run release-leaver-tasks                    dry run: says what would move, writes nothing
 *   npm run release-leaver-tasks -- --apply         moves them (tells the new person, like any task given)
 *   npm run release-leaver-tasks -- --from=2026-11-01   only people who left on or after that day
 *
 * Prints task numbers and account ids, never names. Finished tasks are not touched.
 * Undo: every move is a line in the task's history (from whom, to whom); give the
 * task back from its Assignees field. Each printed line also carries the old ids.
 */
import mongoose from 'mongoose';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const from = args.find((a) => a.startsWith('--from='))?.slice(7) || '2026-01-01';

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error('Set MONGO_URI.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error('--from must be YYYY-MM-DD.');
  // Models are loaded by the service: never let them build indexes on the live cluster.
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  const { releaseLeaverTasks } = await import('../services/staffLeaverTasks.js');
  const { whenPopUpsSent } = await import('../services/staffTaskService.js');
  const out = await releaseLeaverTasks({ from, apply });
  await whenPopUpsSent();
  console.log(`${apply ? 'APPLIED' : 'DRY RUN (nothing written)'} — ${out.people} people left since ${from}`);
  for (const m of out.moved) console.log(`T-${m.number}  ${m.status}  due ${m.dueOn || 'none'}  ${m.was.join(',')} -> ${m.ids.join(',')}  (${m.how})`);
  console.log(`${out.moved.length} ${apply ? 'moved' : 'to move'}, ${out.withTeam.length} stay with their team, ${out.failed} failed`);
  if (!apply && out.moved.length) console.log('Run again with --apply to move them.');
  return out.failed ? 1 : 0;
}

let code = 1;
try { code = await main(); } catch (err) { console.error(err.message); } finally { await mongoose.disconnect(); }
process.exit(code);
