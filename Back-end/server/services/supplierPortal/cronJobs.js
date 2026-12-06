/**
 * Autobacs Partner push sweep, registered from services/cronService.js with one
 * line. Runs under the cron service's Redis lock (one instance at a time); the
 * sweep itself is claim-first by feed id, so a second run sends nothing new.
 *
 *   partnerPushSweep  every 2 min — new Updates-feed items → suppliers' phones
 *
 * PARTNER_PUSH_ENABLED=false switches it off without a deploy.
 */
import cron from 'node-cron';
import { sweep } from './push.js';

export function schedulePartnerPushJobs(svc) {
  if (process.env.NODE_ENV === 'test' || process.env.PARTNER_PUSH_ENABLED === 'false') return;
  const name = 'partnerPushSweep';
  const schedule = process.env.PARTNER_PUSH_CRON || '*/2 * * * *';
  if (!cron.validate(schedule)) {
    console.error(`[CronService] Invalid PARTNER_PUSH_CRON "${schedule}" — ${name} NOT scheduled`);
    return;
  }
  const task = cron.schedule(schedule, () => svc.withDistributedLock(`cron:lock:${name}`, 110, async () => {
    try {
      const r = await sweep();
      if (r.accounts) console.log(`[CronService] ${name}: ${JSON.stringify(r)}`);
    } catch (err) {
      console.error(`[CronService] ${name} failed:`, err.message);
    }
  }), { scheduled: true, timezone: 'Asia/Kolkata' });
  svc.scheduledTasks.push({ name, task, schedule, description: 'Partner app: push new Updates to suppliers\' phones' });
}
