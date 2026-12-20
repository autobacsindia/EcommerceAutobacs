/**
 * HR leave cron job, registered from services/cronService.js with one line.
 *
 *   hrLeaveGrants 00:20 IST daily — makes sure every current employee has this
 *                 year's leave and this month's accrual, and (from 1 December)
 *                 next year's leave so January can be applied for.
 *
 * Before this job the grant was only a manual button in the HR panel, so
 * anyone who joined after the last press — or every monthly type in a month
 * nobody pressed — had 0 available and "Not enough leave" on apply.
 *
 *                 Then comp-off (compOff.js): credit weekly offs / holidays
 *                 worked in the last `compOffExpiryDays`, reverse credits whose
 *                 attendance changed, lapse expired credits.
 *
 * Safe to run every day: yearlyGrant / monthlyGrant are idempotent by ledger
 * key (one row per employee/type/period), so a re-run only adds the rows of
 * people or periods that were missing. Runs under the cron service's Redis lock.
 */
import cron from 'node-cron';
import { yearlyGrant, monthlyGrant } from './balances.js';
import { runCompOff } from './compOff.js';
import { istDate } from '../attendance/time.js';

const TZ = 'Asia/Kolkata';

/** The grants due on `now` (IST): this year, this month, and next year from December. */
export function grantsDue(now = new Date()) {
  const today = istDate(now);
  const year = Number(today.slice(0, 4));
  const month = today.slice(0, 7);
  const years = today.slice(5, 7) === '12' ? [year, year + 1] : [year];
  return { years, month };
}

export async function runLeaveGrants(now = new Date()) {
  const { years, month } = grantsDue(now);
  const out = { yearly: [], monthly: null };
  for (const y of years) out.yearly.push(await yearlyGrant(y));
  out.monthly = await monthlyGrant(month);
  // Its own try: a comp-off problem must not hide that the grants ran (and vice versa).
  try {
    out.compOff = await runCompOff({ now });
  } catch (err) {
    out.compOff = { error: err.message };
    console.error('[CronService] hrLeaveGrants comp-off failed:', err.message);
  }
  return out;
}

export function scheduleHrLeaveJobs(svc) {
  if (process.env.NODE_ENV === 'test') return;
  const schedule = process.env.HR_LEAVE_GRANT_CRON || '20 0 * * *';
  if (!cron.validate(schedule)) {
    console.error(`[CronService] Invalid schedule "${schedule}" for hrLeaveGrants — NOT scheduled`);
    return;
  }
  const task = cron.schedule(schedule, () => svc.withDistributedLock('cron:lock:hrLeaveGrants', 30 * 60, async () => {
    try {
      console.log(`[CronService] hrLeaveGrants: ${JSON.stringify(await runLeaveGrants())}`);
    } catch (err) {
      console.error('[CronService] hrLeaveGrants failed:', err.message);
    }
  }), { scheduled: true, timezone: TZ });
  svc.scheduledTasks.push({ name: 'hrLeaveGrants', task, schedule, description: 'HR: grant yearly leave and monthly accrual (idempotent)' });
}
