/**
 * Leave + holiday facts for attendance, read through the LEAVE module's exported
 * functions (services/hr/leave/index.js — docs/ADR-hr-system.md §4), never its
 * repositories.
 *
 * The leave module is built in parallel; until it is merged, the import fails
 * with ERR_MODULE_NOT_FOUND and attendance treats every day as "no leave, no
 * holiday" — which is exactly what the company has before leave exists. Any
 * OTHER failure is thrown: a recompute that silently ignored approved leave
 * would mark someone absent.
 */
let leaveModulePromise = null;

async function leaveModule() {
  if (!leaveModulePromise) {
    leaveModulePromise = import('../leave/index.js').catch((err) => {
      if (err?.code === 'ERR_MODULE_NOT_FOUND' || err?.code === 'MODULE_NOT_FOUND') return null;
      leaveModulePromise = null;
      throw err;
    });
  }
  return leaveModulePromise;
}

/**
 * { leaveByDate: Map(date → { halves: 1|2, paid }), holidays: Set(date),
 *   onDutyByDate: Map(date → 'full'|'first_half'|'second_half') } for [from, to].
 * On-duty = approved work away from the office; it counts as present (dayRules.computeDay).
 * `earlyOutByDate` = Map(date → 'HH:mm'), the approved "leave early" time.
 * `homeByDate` (same shape) = approved work from home, or a home day for the whole company: it only lets the punches be made
 * away from the site, so it is NOT an input of computeDay.
 */
export async function calendarFacts(employeeId, from, to, siteIds = []) {
  const mod = await leaveModule();
  const leaveByDate = new Map();
  const onDutyByDate = new Map();
  const homeByDate = new Map();
  const earlyOutByDate = new Map();
  let holidays = new Set();
  if (!mod) {
    return {
      leaveByDate, holidays, onDutyByDate, homeByDate, earlyOutByDate,
    };
  }
  const [leave, special, away, early] = await Promise.all([
    typeof mod.leaveDaysInRange === 'function' ? mod.leaveDaysInRange(employeeId, from, to) : [],
    typeof mod.specialDatesInRange === 'function' ? mod.specialDatesInRange(from, to, siteIds) : {},
    typeof mod.awayDaysInRange === 'function' ? mod.awayDaysInRange(employeeId, from, to) : {},
    typeof mod.earlyLeaveDaysInRange === 'function' ? mod.earlyLeaveDaysInRange(employeeId, from, to) : [],
  ]);
  for (const d of leave || []) {
    const prev = leaveByDate.get(d.date);
    const halves = Math.min(2, (prev?.halves || 0) + (Number(d.halves) || 0));
    leaveByDate.set(d.date, { halves, paid: (prev ? prev.paid : true) && d.paid !== false });
  }
  const collect = (rows, map) => {
    for (const d of rows || []) {
      // Two approved halves of one date (never created today, but cheap to honour) = a full day.
      const prev = map.get(d.date);
      map.set(d.date, prev && prev !== d.session ? 'full' : d.session);
    }
  };
  collect(away?.onDuty, onDutyByDate);
  collect(away?.workFromHome, homeByDate);
  for (const date of special?.homeDays || []) homeByDate.set(date, 'full');
  for (const d of early || []) earlyOutByDate.set(d.date, d.leaveAt);
  holidays = new Set(special?.holidays || []);
  return {
    leaveByDate, holidays, onDutyByDate, homeByDate, earlyOutByDate,
  };
}

/** Is `date` a home day (approved for this employee, any part of it, or the whole company's)? */
export async function isHomeDay(employeeId, date, siteIds = []) {
  const mod = await leaveModule();
  if (typeof mod?.awayDaysInRange !== 'function') return false;
  if (typeof mod.specialDatesInRange === 'function' && (await mod.specialDatesInRange(date, date, siteIds)).homeDays.has(date)) return true;
  return (await mod.awayDaysInRange(employeeId, date, date)).workFromHome.length > 0;
}

/**
 * Leave and on-duty/home requests covering `date`, whatever their state except
 * cancelled: { leave, away, early }. For the day's detail screen, so a person sees
 * "asked, waiting for HR" and not only what was approved.
 */
export async function requestsOn(employeeId, date) {
  const mod = await leaveModule();
  const [leave, away, early] = await Promise.all([
    typeof mod?.leaveRequestsOn === 'function' ? mod.leaveRequestsOn(employeeId, date) : [],
    typeof mod?.onDutyRequestsOn === 'function' ? mod.onDutyRequestsOn(employeeId, date) : [],
    typeof mod?.earlyLeaveRequestsOn === 'function' ? mod.earlyLeaveRequestsOn(employeeId, date) : [],
  ]);
  return { leave, away, early };
}

/** Tests only: forget the cached module (so a test can mock it). */
export const _resetCalendarModule = () => { leaveModulePromise = null; };
