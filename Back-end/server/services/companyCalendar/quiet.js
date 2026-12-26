/** Quiet hours for calendar messages: 8 pm to 8 am in India. Pure. */
import { addDays, timeIST, todayIST } from '../salesCalendar/when.js';
import { istStartOfDay } from '../../utils/datetime.js';
import { QUIET_FROM, QUIET_TO, QUIET_EARLY_HOURS } from '../../config/companyCalendar.js';

const HOUR_MS = 3_600_000;

/**
 * When a message due `now` may go: now, or 8 am. It does not wait when `starts` comes before
 * people would have had QUIET_EARLY_HOURS to read it.
 */
export function sendTime(now, starts = null) {
  const t = timeIST(now);
  if (t >= QUIET_TO && t < QUIET_FROM) return now;
  const day = t >= QUIET_FROM ? addDays(todayIST(now), 1) : todayIST(now);
  const morning = new Date(istStartOfDay(day).getTime() + Number(QUIET_TO.slice(0, 2)) * HOUR_MS);
  return starts && starts >= now && starts.getTime() < morning.getTime() + QUIET_EARLY_HOURS * HOUR_MS ? now : morning;
}
