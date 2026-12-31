/**
 * What the AI knows about the team's days: closed for a holiday, back on which day, working
 * from home, and the holidays coming up. Every ordinary evening and Sunday reads as before.
 */
import { supportHoursAt } from './supportPolicy.js';
import { holidayName, isCompanyHoliday, isCompanyHomeDay } from './companyHolidays.js';
import { nextOpening, nextOpeningDay, isWithinSupportHours, envSupportHolidays } from './supportHours.js';
import { hoursText } from './rexaPersona.js';

const DAY_MS = 86_400_000;
const AHEAD_DAYS = 7;
const DAY = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const dayText = (ymd) => DAY.format(new Date(`${ymd}T00:00:00Z`));
const istDay = (t) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);
/** The opening time on the day the team is back, which may already have new hours. */
const opens = (now) => `${supportHoursAt(nextOpening(now)).startHour} AM`;

const holidaysFrom = (now, days) => Array.from({ length: days }, (_, i) => istDay(now.getTime() + i * DAY_MS)).filter(isCompanyHoliday);
/** HR types the name: one plain line, never instructions with line breaks. */
const named = (ymd) => holidayName(ymd).replace(/[\s"<>[\]{}]+/g, ' ').trim();

/** The day the team is back when a holiday is what keeps it away; '' on any ordinary night or Sunday. */
function backAfterHoliday(now) {
  if (isWithinSupportHours(now)) return '';
  const back = nextOpeningDay(now);
  return back === nextOpeningDay(now, envSupportHolidays()) ? '' : back;
}

/** For a sentence that says "when they are back (…)". */
export function backText(now = new Date()) {
  const back = backAfterHoliday(now);
  return back ? `after the holiday, on ${dayText(back)} from ${opens(now)}` : hoursText(nextOpening(now));
}

/** Lines for the AI's instructions. */
export function teamDayLines(teamOpen, now = new Date()) {
  const lines = [`The team is ${teamOpen ? 'open right now' : 'closed right now'}. Team hours: ${hoursText(now)}, except company holidays.`];
  const today = istDay(now.getTime());
  const back = backAfterHoliday(now);
  if (back) {
    lines.push(`${isCompanyHoliday(today) ? `Today is a company holiday (${named(today)})` : 'A company holiday is next'}, so the team is back on ${dayText(back)} from ${opens(now)}. Whenever you say when the team is back or whether we are open, say that day instead of the usual hours. Keep helping the customer yourself, as you do outside team hours.`);
  }
  if (isCompanyHomeDay(today)) lines.push('Today the team works from home. They reply here as usual, but nobody is at the office, so do not invite the customer to visit today.');
  const ahead = holidaysFrom(now, AHEAD_DAYS + 1).filter((d) => d !== today);
  if (ahead.length) lines.push(`The team is also away on: ${ahead.map((d) => `${dayText(d)} (${named(d)})`).join(', ')}. Mention it only if the customer asks about those days.`);
  return lines;
}
