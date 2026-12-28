/**
 * Adds the owner's 2027 holiday list (2026-12-28) and sets the salary day to the 5th, through the
 * same services HR's screens use: every change is on the calendar's history, and staff get one
 * message about the new holidays when the calendar's own notice goes out.
 *
 *   railway run node scripts/add-company-days-2027.js --by=<admin or HR email>            # dry run
 *   railway run node scripts/add-company-days-2027.js --by=<email> --apply                # write
 *   … --first-onam=holiday|home     once 11 September is decided; without it the day says "to be decided"
 *
 * Safe to run again: a day that already has a company-wide entry is left alone and listed.
 * Undo: HR removes a day on the Holidays page (or the calendar); the salary day is under HR settings.
 */
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

export const SALARY_DAY = 5;
/** `firstOnam` left out: not decided yet (owner, 2026-12-28), so it is a holiday whose name says so until HR changes it. */
export const daysFor2027 = (firstOnam) => [
  ['2027-01-01', "New Year's Day"],
  ['2027-01-26', 'Republic Day'],
  ['2027-03-06', 'Maha Shivaratri'],
  ['2027-03-26', 'Good Friday'],
  ['2027-04-15', 'Vishu'],
  ['2027-05-01', 'May Day / Labour Day'],
  ['2027-08-15', 'Independence Day'],
  ['2027-09-11', firstOnam ? 'First Onam' : 'First Onam: holiday or work from home, to be decided', firstOnam],
  ['2027-09-12', 'Thiruvonam (Second Onam)'],
  ['2027-09-13', 'Third Onam: company celebration day'],
  ['2027-10-02', 'Mahatma Gandhi Jayanti'],
  ['2027-10-10', 'Dussehra / Vijayadashami'],
  ['2027-10-28', 'Diwali / Deepavali'],
  ['2027-12-25', 'Christmas Day'],
].map(([date, name, kind = 'holiday']) => ({ date, name, kind }));

/** What there is to do, and (with `apply`) does it. The connection is the caller's. */
export async function addDays2027({ actor, firstOnam, apply = false, log = console.log }) {
  const { default: repo } = await import('../repositories/hr/holidayRepository.js');
  const { createHoliday } = await import('../services/hr/leave/holidays.js');
  const { getHrSettings, updateHrSettings } = await import('../services/hr/settings.js');
  const there = new Map((await repo.allInRange('2027-01-01', '2027-12-31')).filter((h) => !h.sites?.length).map((h) => [h.date, h]));
  const out = { added: 0, kept: 0, salaryDay: null };
  for (const d of daysFor2027(firstOnam)) {
    const what = `${d.date}  ${d.name}${d.kind === 'work_from_home' ? '  (everyone works from home)' : ''}`;
    if (there.has(d.date)) { out.kept += 1; log(`  already there  ${d.date}  ${there.get(d.date).name}`); continue; }
    if (apply) await createHoliday(actor, d);
    out.added += 1;
    log(`  ${apply ? 'added        ' : 'would add    '}  ${what}`);
  }
  const settings = await getHrSettings();
  out.salaryDay = settings.payday;
  if (settings.payday !== SALARY_DAY) {
    if (apply) await updateHrSettings(actor, { payday: SALARY_DAY }, { rev: settings.rev || 0, reason: 'Salary is paid on the 5th (owner, 2026-12-28)' });
    log(`  salary day: ${settings.payday} → ${SALARY_DAY}${apply ? '' : ' (would change)'}`);
  } else log(`  salary day is already the ${SALARY_DAY}th`);
  const own = (settings.paydayOverrides || []).filter((o) => o.month >= '2027-01');
  if (own.length) log(`  months with their own salary date, not changed: ${own.map((o) => `${o.month}: ${o.date}`).join(', ')}`);
  return out;
}

async function main() {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const apply = process.argv.includes('--apply');
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('No database address (run with `railway run`)');
  if (!arg('by')) throw new Error('Say who is adding them: --by=<admin or HR email>');
  await mongoose.connect(uri, { autoIndex: false });
  const { default: User } = await import('../models/User.js');
  const { isHrOrAdmin } = await import('../middleware/hrAuth.js');
  const actor = await User.findOne({ email: arg('by').toLowerCase() });
  if (!actor || !isHrOrAdmin(actor)) throw new Error('--by must be an admin or HR login');
  console.log(`Database: ${mongoose.connection.name}. ${apply ? 'WRITING' : 'Dry run, nothing is written'}.`);
  const out = await addDays2027({ actor, firstOnam: { home: 'work_from_home', holiday: 'holiday' }[arg('first-onam')], apply });
  console.log(`${out.added} ${apply ? 'added' : 'to add'}, ${out.kept} already there.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then(() => 0, (err) => { console.error(err.message); return 1; }).then(async (code) => { await mongoose.disconnect(); process.exit(code); });
}
