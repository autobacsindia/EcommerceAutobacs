/**
 * HR push cron, registered from services/cronService.js with one line. Runs
 * under the cron service's Redis lock; idempotent by notification key, so a
 * second run (another instance, a restart) sends nothing new.
 *
 *   hrMissedPunchPush  30 min after opening — "you did not clock out yesterday"
 *   hrClockReminders   every 5 min — "you haven't clocked in" / "forgot to clock out?"
 *                      (./reminders.js; one per person per day by key)
 *   hrAlarmEscalations every 5 min — tell the team head about an attendance alarm
 *                      nobody answered (../attendance/reasonService.js; keyed per event)
 */
import cron from 'node-cron';
import { sendMissedPunchReminders } from './index.js';
import { sendClockReminders } from './reminders.js';
import { sendAlarmEscalations } from '../attendance/reasonService.js';
import { isStepAfterOpening } from '../../../config/officeHours.js';

const TZ = 'Asia/Kolkata';

/** `due(now)`: an extra check before the lock is taken, for a job that follows the office hours. */
function add(svc, name, schedule, lockSeconds, fn, description, due = () => true) {
  if (!cron.validate(schedule)) {
    console.error(`[CronService] Invalid schedule "${schedule}" for ${name} — NOT scheduled`);
    return;
  }
  const task = cron.schedule(schedule, () => (due(new Date()) ? svc.withDistributedLock(`cron:lock:${name}`, lockSeconds, async () => {
    try {
      console.log(`[CronService] ${name}: ${JSON.stringify(await fn())}`);
    } catch (err) {
      console.error(`[CronService] ${name} failed:`, err.message);
    }
  }) : undefined), { scheduled: true, timezone: TZ });
  svc.scheduledTasks.push({ name, task, schedule, description });
}

export function scheduleHrPushJobs(svc) {
  if (process.env.NODE_ENV === 'test') return;
  // Half an hour after the office opens that day, unless a fixed schedule is set.
  const fixed = process.env.HR_MISSED_PUNCH_PUSH_CRON;
  add(svc, 'hrMissedPunchPush', fixed || '*/5 * * * *', 10 * 60,
    () => sendMissedPunchReminders(), 'HR: push "you did not clock out" for yesterday\'s auto-closed days',
    fixed ? undefined : (now) => isStepAfterOpening(now, 30));
  add(svc, 'hrClockReminders', process.env.HR_CLOCK_REMINDERS_CRON || '*/5 * * * *', 4 * 60,
    () => sendClockReminders(), 'HR: push clock-in / clock-out reminders (working days, once per person per day)');
  add(svc, 'hrAlarmEscalations', process.env.HR_ALARM_ESCALATIONS_CRON || '2-59/5 * * * *', 4 * 60,
    () => sendAlarmEscalations(), 'HR: tell team heads about attendance alarms nobody answered');
}
