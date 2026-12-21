/**
 * The calendar's reminder sweep (every minute, cronService). Each reminder is claimed
 * before it is sent, so two sweeps at once, or a restart, send it once. One missed by
 * more than REMINDER_LATE_MAX_MIN (the server was down) is dropped, not sent late.
 */
import repo from '../../repositories/calendarEventRepository.js';
import { REMINDER_BATCH, REMINDER_LATE_MAX_MIN } from '../../config/salesCalendar.js';
import { tellReminder } from './notify.js';

export async function runCalendarReminders(now = new Date(), tell = tellReminder) {
  const out = { sent: 0, dropped: 0 };
  try {
    for (const e of await repo.dueReminders(now, REMINDER_BATCH)) {
      if (!(await repo.claimReminder(e._id, e.remindAt))) continue;
      if (now - new Date(e.remindAt) > REMINDER_LATE_MAX_MIN * 60_000) { out.dropped += 1; continue; }
      await tell(e);
      out.sent += 1;
    }
  } catch (err) {
    console.error('[Calendar] reminder sweep failed:', err?.message);
  }
  return out;
}
