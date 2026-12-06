/**
 * HR push cron, registered from services/cronService.js with one line. Runs
 * under the cron service's Redis lock; idempotent by notification key, so a
 * second run (another instance, a restart) sends nothing new.
 *
 *   hrMissedPunchPush  10:30 IST — "you did not clock out yesterday"
 *   hrClockReminders   every 5 min — "you haven't clocked in" / "forgot to clock out?"
 *                      (./reminders.js; one per person per day by key)
 *   hrAlarmEscalations every 5 min — tell the team head about an attendance alarm
 *                      nobody answered (../attendance/reasonService.js; keyed per event)
 */
import cron from 'node-cron';
import { sendMissedPunchReminders } from './index.js';
import { sendClockReminders } from './reminders.js';
import { sendAlarmEscalations } from '../attendance/reasonService.js';

const TZ = 'Asia/Kolkata';

function add(svc, name, schedule, lockSeconds, fn, description) {
  if (!cron.validate(schedule)) {
    console.error(`[CronService] Invalid schedule "${schedule}" for ${name} — NOT scheduled`);
    return;
  }
  const task = cron.schedule(schedule, () => svc.withDistributedLock(`cron:lock:${name}`, lockSeconds, async () => {
    try {
      console.log(`[CronService] ${name}: ${JSON.stringify(await fn())}`);
    } catch (err) {
      console.error(`[CronService] ${name} failed:`, err.message);
    }
  }), { scheduled: true, timezone: TZ });
  svc.scheduledTasks.push({ name, task, schedule, description });
}

export function scheduleHrPushJobs(svc) {
  if (process.env.NODE_ENV === 'test') return;
  add(svc, 'hrMissedPunchPush', process.env.HR_MISSED_PUNCH_PUSH_CRON || '30 10 * * *', 10 * 60,
    () => sendMissedPunchReminders(), 'HR: push "you did not clock out" for yesterday\'s auto-closed days');
  add(svc, 'hrClockReminders', process.env.HR_CLOCK_REMINDERS_CRON || '*/5 * * * *', 4 * 60,
    () => sendClockReminders(), 'HR: push clock-in / clock-out reminders (working days, once per person per day)');
  add(svc, 'hrAlarmEscalations', process.env.HR_ALARM_ESCALATIONS_CRON || '2-59/5 * * * *', 4 * 60,
    () => sendAlarmEscalations(), 'HR: tell team heads about attendance alarms nobody answered');
}
