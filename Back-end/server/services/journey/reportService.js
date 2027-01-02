/** The Customer behaviour page's data: who may see it, date ranges, caching, daily totals. */
import AppError from '../../utils/AppError.js';
import {
  ACTIONS, AREAS, DEVICES, MAX_RANGE_DAYS, PRODUCT_VISIT_UNITS, REASONS, REPORT_CACHE_SECONDS, SOURCES, VISIT_KEEP_DAYS, VISIT_TYPES, VISITS_PAGE,
} from '../../config/journey.js';
import { isActiveStaffOf, isDeveloperHead } from '../../middleware/authMiddleware.js';
import journeyVisitRepository from '../../repositories/journeyVisitRepository.js';
import { getRedisClient, isRedisHealthy } from '../redisClient.js';
import { insightsOf, MIN_PEOPLE } from './insights.js';
import { addDays, daysBetween, isDay, istDay } from './istDay.js';
import { buildProductVisits } from './productVisits.js';
import { buildReport, matchOf, worstStep } from './report.js';

const fail = (message) => new AppError(message, 400, { expose: true });

/** Totals: admin, marketing, the Developer head. */
export const canSeeReport = (user) =>
  user?.role === 'admin' || isActiveStaffOf(user, ['marketing']) || isDeveloperHead(user);
/** Individual customers: admin and the marketing head only (owner, 2026-12-31). */
export const canSeeCustomers = (user) =>
  user?.role === 'admin' || (isActiveStaffOf(user, ['marketing']) && user.staff.isHead === true);

const oneOf = (value, list, name) => {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !list.includes(value)) throw fail(`Unknown ${name}.`);
  return value;
};

/** A checked date range and filters. Defaults to the last 7 days, today included. */
export function parseFilter(query, now = Date.now()) {
  const today = istDay(now);
  const to = query.to || today;
  const from = query.from || addDays(to, -6);
  if (!isDay(from) || !isDay(to)) throw fail('Choose real dates.');
  if (from > to) throw fail('The first date is after the last date.');
  if (to > today) throw fail('The last date is in the future.');
  const product = query.product || undefined;
  if (product !== undefined && !/^[0-9a-f]{24}$/i.test(product)) throw fail('Unknown product.');
  return {
    from, to, product,
    device: oneOf(query.device, DEVICES, 'device'),
    source: oneOf(query.source, SOURCES, 'source'),
    type: oneOf(query.type, VISIT_TYPES, 'visitor type'),
    area: oneOf(query.area, AREAS, 'part of the website'),
    reason: oneOf(query.reason, Object.keys(REASONS), 'reason'),
    did: oneOf(query.did, ACTIONS, 'action'),
  };
}

/** Visits older than this may be partly deleted already. */
export const oldestFullDay = (now = Date.now()) => addDays(istDay(now), -(VISIT_KEEP_DAYS - 1));

async function cached(key, compute) {
  const redis = isRedisHealthy() ? getRedisClient() : null;
  try {
    const hit = await redis?.get(key);
    if (hit) return JSON.parse(hit);
  } catch { /* work it out again */ }
  const value = await compute();
  try { await redis?.set(key, JSON.stringify(value), 'EX', REPORT_CACHE_SECONDS); } catch { /* next time */ }
  return value;
}

export async function getReport(query, now = Date.now()) {
  const filter = parseFilter(query, now);
  if (filter.from < oldestFullDay(now)) {
    throw fail(`Details are kept for ${VISIT_KEEP_DAYS} days. For older dates, see the daily totals.`);
  }
  const key = `journey:report:2:${[filter.from, filter.to, filter.device, filter.source, filter.type, filter.product, filter.area, filter.reason, filter.did].map((v) => v ?? '').join(':')}`;
  return cached(key, async () => {
    const report = await buildReport(filter);
    const filtered = Boolean(filter.type || filter.product || filter.area || filter.reason || filter.did);
    return {
      filter,
      asOf: new Date(now).toISOString(),
      ...report,
      exitPages: report.exitPages.filter((p) => p.visits >= MIN_PEOPLE).sort((a, b) => b.exitPct - a.exitPct).slice(0, 15),
      worst: worstStep(report.funnel, MIN_PEOPLE),
      // Advice about the shop from a hand-picked slice of it would mislead.
      insights: filtered ? null : insightsOf(report),
    };
  });
}

/** The Product visits tab: dates, category and device, grouped by day, week or month. */
export async function getProductVisits(query, now = Date.now()) {
  const { from, to, device } = parseFilter({ from: query.from, to: query.to, device: query.device }, now);
  const oldest = oldestFullDay(now);
  if (from < oldest) throw fail(`Product visits are kept for ${VISIT_KEEP_DAYS} days.`);
  const category = query.category || undefined;
  if (category !== undefined && !/^[0-9a-f]{24}$/.test(category)) throw fail('Unknown category.');
  const filter = { from, to, device, category, by: oneOf(query.by, PRODUCT_VISIT_UNITS, 'grouping') ?? 'day' };
  return cached(`journey:products:${Object.values(filter).map((v) => v ?? '').join(':')}`, async () => ({
    filter, asOf: new Date(now).toISOString(), ...await buildProductVisits(filter, oldest),
  }));
}

const HOUR_MS = 60 * 60 * 1000;
/** The Indian hour a visit started in (India is half an hour off the UTC hours). */
const hourOf = (date) => new Date(Math.floor((date.getTime() + HOUR_MS / 2) / HOUR_MS) * HOUR_MS - HOUR_MS / 2).toISOString();

/**
 * Single visits, newest first, a page at a time. Never who it was: no visitor or account,
 * and the time only to the hour, so a visit cannot be matched to an order by its clock.
 */
export async function getVisits(query, now = Date.now()) {
  const filter = parseFilter(query, now);
  const after = query.after || undefined;
  if (after !== undefined && (typeof after !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(after))) throw fail('Unknown place in the list.');
  const rows = await journeyVisitRepository.listVisits({ match: matchOf(filter), after, limit: VISITS_PAGE + 1 });
  const page = rows.slice(0, VISITS_PAGE);
  const ids = [...new Set(page.flatMap((v) => v.steps.map((s) => s.id && String(s.id)).filter(Boolean)))];
  const names = await journeyVisitRepository.productNames(ids);
  return {
    visits: page.map((v) => ({
      id: v._id,
      hour: hourOf(v.start),
      seconds: v.seconds ?? 0, device: v.device, source: v.source, type: VISIT_TYPES[v.type],
      exitArea: v.exitArea, reason: v.reason ?? null,
      steps: v.steps.map(({ id, ...s }) => (id ? { ...s, product: names.get(String(id))?.name ?? null } : s)),
    })),
    next: rows.length > VISITS_PAGE ? page.at(-1)._id : null,
  };
}

/** Day by day for as long as we have recorded, from the saved totals. */
export async function getHistory(query, now = Date.now()) {
  const filter = parseFilter({ from: query.from, to: query.to }, now);
  if (daysBetween(filter.from, filter.to) >= MAX_RANGE_DAYS) throw fail(`Choose at most ${MAX_RANGE_DAYS} days.`);
  const rows = await journeyVisitRepository.savedDays(filter.from, filter.to);
  return {
    from: filter.from, to: filter.to,
    days: rows.map(({ _id, report: { totals, orders } }) => ({
      day: _id, visits: totals.visits, people: totals.visitors, carts: totals.withCart,
      checkouts: totals.checkouts, paid: totals.paid, orders: orders.paid, conversionPct: totals.conversionPct,
    })),
  };
}

/**
 * Save the totals of the days that have just finished. The last three, because a late
 * visit or payment still changes them; saving again replaces, so it can run any time.
 */
export async function saveDays(now = Date.now()) {
  const today = istDay(now);
  let saved = 0;
  for (const back of [3, 2, 1]) {
    const day = addDays(today, -back);
    const report = await buildReport({ from: day, to: day });
    if (!report.totals.visits) continue; // recording was off
    await journeyVisitRepository.saveDay(day, { ...report, exitPages: report.exitPages.slice(0, 50) });
    saved += 1;
  }
  return saved;
}

/** Known customers who got as far as a cart and have not bought since. Newest first. */
export async function getCustomers(query, now = Date.now()) {
  const type = oneOf(query.type, ['cart_left', 'login_left', 'checkout_left', 'payment_left'], 'visitor type');
  return journeyVisitRepository.unfinishedCustomers({
    since: addDays(istDay(now), -29), type: type && VISIT_TYPES.indexOf(type), limit: 100,
  });
}
