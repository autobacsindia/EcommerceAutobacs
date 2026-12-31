/**
 * The hours customers are told, by date. The same list as SUPPORT_HOURS in
 * Back-end/server/config/supportPolicy.js (tests/supportHoursChange.test.js there compares them).
 * A change is a new line. Read the text while rendering, never into a constant: it changes at midnight.
 */
export const SUPPORT_HOURS = [
  { from: '2000-01-01', startHour: 10, endHour: 18 },
  { from: '2027-01-01', startHour: 9, endHour: 17 },
];

const hoursAt = (now: Date) => {
  const day = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10); // India's day
  return SUPPORT_HOURS.filter((h) => h.from <= day).pop() ?? SUPPORT_HOURS[0];
};
const clock = (h: number, minutes = '') => `${h % 12 || 12}${minutes} ${h < 12 ? 'AM' : 'PM'}`;

/** "Monday to Saturday, 9 AM to 5 PM" */
export const supportHoursText = (now = new Date()) => {
  const h = hoursAt(now);
  return `Monday to Saturday, ${clock(h.startHour)} to ${clock(h.endHour)}`;
};

/** "Mon–Sat, 9:00 AM – 5:00 PM IST" */
export const supportHoursLabel = (now = new Date()) => {
  const h = hoursAt(now);
  return `Mon–Sat, ${clock(h.startHour, ':00')} – ${clock(h.endHour, ':00')} IST`;
};
