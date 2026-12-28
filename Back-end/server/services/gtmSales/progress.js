/**
 * Where GTM sales stand: the team's month against its target, and how long since each
 * person's last sale (owner, 2026-12-28).
 *
 *   a sale        a paid order credited to the person, on the day the payment was confirmed
 *   the target    one figure for the whole team (SalesTargetConfig.monthlyTeamSales); each
 *                 person's own sales are shown beside it, never a target of their own
 *   no sale for   whole workdays since the last one; Sundays, company holidays and the
 *                 person's own approved full days of leave do not count. Someone who never
 *                 sold counts from the day the reminders began, or the day they joined.
 */
import AppError from '../../utils/AppError.js';
import repo from '../../repositories/gtmSalesRepository.js';
import activityRepository from '../../repositories/salesActivityRepository.js';
import holidayRepository from '../../repositories/hr/holidayRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import teamOverviewRepository from '../../repositories/hr/teamOverviewRepository.js';
import { DEFAULT_OFFICE } from '../../config/followUp.js';
import { staffHolidays } from '../../config/projectTemplates.js';
import { canSell, gtmRoleOf } from '../../config/staff.js';
import { formatIsoDateIST } from '../../utils/datetime.js';
import { monthRange } from '../incentives/months.js';
import { COUNTDOWN_DAYS, monthEnd, workdaysSince } from './calendar.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const rupees = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** A reminder repeats after every this many workdays without a sale. */
export const NO_SALE_DAYS = 3;
/** Leave and holidays are read this far back; a longer gap only counts a few days more. */
const LOOKBACK_DAYS = 120;
const daysFrom = (now, n) => formatIsoDateIST(new Date(now.getTime() + n * 86_400_000));

/** HR facts are an extra: when they cannot be read, only Sundays are left out. */
async function hrRead(what, fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    console.warn(`[GtmSales] could not read ${what}:`, err.message);
    return fallback;
  }
}

/** Office days and hours with the company's holidays (HR's list and STAFF_HOLIDAYS). */
export async function officeWithHolidays(now) {
  const rows = await hrRead('holidays', () => holidayRepository.inRange(daysFrom(now, -LOOKBACK_DAYS), daysFrom(now, 31)), []);
  return { ...DEFAULT_OFFICE, holidays: new Set([...staffHolidays(), ...rows.filter((h) => !h.sites?.length).map((h) => h.date)]) };
}

/** Login id → Set of full days of approved leave. */
export async function leaveDays(people, now) {
  return hrRead('leave', async () => {
    const profiles = await employeeRepository.findByUsers(people.map((u) => u._id));
    const out = new Map();
    if (!profiles.length) return out;
    const userOf = new Map(profiles.map((p) => [idOf(p._id), idOf(p.user)]));
    for (const l of await teamOverviewRepository.approvedLeave(profiles.map((p) => p._id), daysFrom(now, -LOOKBACK_DAYS), daysFrom(now, 0))) {
      const user = userOf.get(idOf(l.employee));
      const off = out.get(user) || new Set();
      for (const d of l.days || []) if (d.halves === 2) off.add(d.date);
      out.set(user, off);
    }
    return out;
  }, new Map());
}

/** { lastSaleAt, days } — whole workdays without a sale for one person. */
export async function noSaleFor(user, now, { office, off, startedAt }) {
  const lastSaleAt = await repo.lastSaleAt(user._id);
  const joined = user.createdAt ? new Date(user.createdAt).getTime() : 0;
  const from = lastSaleAt ?? new Date(Math.max(new Date(startedAt ?? now).getTime(), joined));
  return { lastSaleAt, from, days: workdaysSince(from, now, office, off) };
}

/** The team's month so far, and a reader for one person's own part of it. */
export async function teamMonth(now) {
  const { month, daysLeft } = monthEnd(now);
  const { start, end } = monthRange(month);
  const [sold, target] = await Promise.all([repo.soldBetween(start, end), activityRepository.target()]);
  const gtm = new Set(sold.length ? await repo.gtmAmong(sold.map((r) => r._id)) : []);
  const rows = sold.filter((r) => gtm.has(String(r._id)));
  const done = rupees(rows.reduce((sum, r) => sum + r.value, 0));
  const goal = target.monthlyTeamSales;
  return {
    month, daysLeft, target: goal, done, left: rupees(Math.max(0, goal - done)), reached: done >= goal,
    own(userId) {
      const r = rows.find((x) => String(x._id) === idOf(userId));
      return { sales: r?.orders || 0, value: rupees(r?.value) };
    },
  };
}

/** GET /staff/sales-activity/month — any GTM member and the admin. Sales totals only. */
export async function monthForPanel(user, now = new Date()) {
  const admin = user?.role === 'admin';
  if (!admin && !gtmRoleOf(user)) throw new AppError('Only the GTM team can see this.', 403, { expose: true });
  const { own, ...team } = await teamMonth(now);
  let noSale = null;
  if (!admin && canSell(user)) {
    const [office, leave, startedAt] = await Promise.all([officeWithHolidays(now), leaveDays([user], now), repo.startedAt()]);
    const n = await noSaleFor(user, now, { office, off: leave.get(idOf(user)), startedAt });
    if (n.days >= NO_SALE_DAYS) noSale = { days: n.days, lastSaleAt: n.lastSaleAt };
  }
  return { ...team, countdown: team.daysLeft <= COUNTDOWN_DAYS, me: admin ? null : own(user), noSale };
}
