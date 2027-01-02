/**
 * Clock reminders (Autobacs Team app push), run by the cron every 5 minutes:
 *
 *   clock_in   "You haven't clocked in"  — shift start + grace + 15 min
 *   clock_out  "Forgot to clock out?"    — shift end + 60 min, only if the day is still open
 *
 * Someone HR still has as "Joining" gets the clock-out one too: they clocked in,
 * so they use the app. They get no clock-in one: they may not have started yet.
 *
 * Only on working days (not weekly off, not a holiday for their sites, not on
 * approved leave), only for active staff who use the app, and only while HR
 * has that reminder switched on. Yesterday is checked too, for overnight shifts.
 *
 * Exactly once per person per day: the HrNotification key
 * `clock_in:<employee>:<date>` is unique, so a second run, a second instance
 * or a restart finds the row and queues nothing. A reminder more than
 * REMINDER_WINDOW_MIN late (cron was down) is dropped, never sent stale.
 * Delivery goes through notifyEmployee → the existing notifications queue.
 */
import teamOverviewRepository from '../../../repositories/hr/teamOverviewRepository.js';
import { getsReminders, officeUserIds } from '../attendance/adminExempt.js';
import { getHrSettings } from '../settings.js';
import { istDate, addDays, shiftOn } from '../attendance/time.js';
import { loadFacts } from '../team/facts.js';
import { shiftOf, holidaysFor, reminderDue } from '../team/rules.js';
import { notifyEmployee } from './index.js';

const BATCH = 300;

const TEXT = {
  in: {
    type: 'clock_in_reminder',
    title: "You haven't clocked in",
    body: (s) => `Your shift started at ${s.start}. Open the app to clock in.`,
  },
  out: {
    type: 'clock_out_reminder',
    title: 'Forgot to clock out?',
    body: (s) => `Your shift ended at ${s.end}. Open the app to clock out.`,
  },
};

export async function sendClockReminders(now = new Date()) {
  const settings = await getHrSettings();
  const kinds = [settings.clockInReminder !== false && 'in', settings.clockOutReminder !== false && 'out'].filter(Boolean);
  const result = {
    checked: 0, queued: 0, duplicate: 0, failed: 0, kinds,
  };
  if (!kinds.length) return result;

  const today = istDate(now);
  const dates = [addDays(today, -1), today];
  // Who can be reminded: current staff with a login who punch in the app.
  const query = { status: { $in: ['onboarding', 'active', 'notice'] }, user: { $type: 'objectId' }, manualAttendance: { $ne: true } };

  const office = await officeUserIds();
  let afterId = null;
  for (;;) {
    const employees = await teamOverviewRepository.employeesPage(query, afterId, BATCH);
    if (!employees.length) break;
    afterId = employees[employees.length - 1]._id;
    const facts = await loadFacts(employees, dates);
    for (const e of employees) {
      if (!getsReminders(e, office)) continue; // admins and HR, unless they asked
      const id = String(e._id);
      const holidayDates = holidaysFor(facts.holidays, e.workSites);
      for (const date of dates) {
        const shift = shiftOf(e, facts.shifts, facts.defaultShift, date);
        for (const kind of kinds) {
          if (kind === 'in' && e.status === 'onboarding') continue;
          result.checked += 1;
          const r = reminderDue({
            kind,
            date,
            now,
            shift,
            holidayDates,
            leaveHalves: facts.leaveBy.get(`${id}|${date}`)?.halves || 0,
            punch: facts.punchBy.get(`${id}|${date}`) || null,
          });
          if (!r.due) continue;
          const t = TEXT[kind];
          const sent = await notifyEmployee({
            employeeId: e._id,
            type: t.type,
            key: `clock_${kind}:${id}:${date}`,
            title: t.title,
            body: t.body(shiftOn(date, shift)),
            path: '/',
          });
          if (sent.status === 'queued') result.queued += 1;
          else if (sent.status === 'duplicate') result.duplicate += 1;
          else if (sent.status === 'error') result.failed += 1;
        }
      }
    }
    if (employees.length < BATCH) break;
  }
  return result;
}
