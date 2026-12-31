/**
 * The exact record an RV Team notification is about, worked out from its type
 * and event key: "Leave approved" → that request, "You did not clock out" →
 * that day.
 *
 * `path` on the row stays the list screen, because installed app versions only
 * know those. Newer versions read `openPath` first and fall back to `path`. It
 * is computed on read, so notifications already in the list open properly too.
 * Null = the row's own `path` is already as exact as it gets.
 */
const ID = '[a-f\\d]{24}';
const RULES = {
  leave_decided: [new RegExp(`^leave:(${ID}):`, 'i'), (m) => `/request/leave/${m[1]}`],
  on_duty_decided: [new RegExp(`^on_duty:(${ID}):`, 'i'), (m) => `/request/on_duty/${m[1]}`],
  early_leave_decided: [new RegExp(`^early_leave:(${ID}):`, 'i'), (m) => `/request/early_leave/${m[1]}`],
  payslip_ready: [new RegExp(`^payslip:(${ID})$`, 'i'), (m) => `/payslip/${m[1]}`],
  correction_decided: [new RegExp(`^correction:${ID}:[a-z]+:(\\d{4}-\\d{2}-\\d{2})$`, 'i'), (m) => `/day/${m[1]}`],
  punch_rejected: [new RegExp(`^punch:${ID}:rejected:(\\d{4}-\\d{2}-\\d{2})$`, 'i'), (m) => `/day/${m[1]}`],
  // A team head's "hasn't clocked in / is still clocked in" → that person's day.
  attendance_unanswered: [new RegExp(`^alarm_head:clock_(?:in|out):(${ID}):(\\d{4}-\\d{2}-\\d{2}):`, 'i'), (m) => `/staff-day/${m[1]}/${m[2]}`],
  missed_punch: [new RegExp(`^missed_out:${ID}:(\\d{4}-\\d{2}-\\d{2})$`, 'i'), (m) => `/day/${m[1]}`],
};

export function openPathOf({ type, key } = {}) {
  const rule = Object.hasOwn(RULES, String(type)) ? RULES[type] : null;
  const m = rule ? rule[0].exec(String(key || '')) : null;
  return m ? rule[1](m) : null;
}

export default openPathOf;
