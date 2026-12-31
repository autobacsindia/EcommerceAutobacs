/**
 * Roav Points calculator: "what would a sale of this size earn me?" An ESTIMATE only.
 *
 * There is NO points formula in this file. An amount becomes points through
 * computeOrderPoints, and points become a level and rupees through monthResult: the
 * same two functions the ledger and the month statement use, with the rule version in
 * force this month. An admin's rule change therefore shows here by itself.
 *
 * Read-only: nothing is stored, and no order, ledger row or month is touched.
 *
 * "Sales needed" has no single answer (big orders use value brackets, every order adds
 * its own bonus), so it is SEARCHED for by running the real functions, in two ways:
 *   - one order: a single extra order that reaches the level;
 *   - orders like this: how many more orders the same as the one entered.
 */
import AppError from '../../utils/AppError.js';
import { computeOrderPoints, bracketPoints, monthResult, nextSlab, fromCenti } from './pointsMath.js';
import { rulesForMonth } from './ruleService.js';
import { monthView, ratingsByEarner } from './monthService.js';
import { monthOf } from './months.js';

/** Largest amount a person may type: ₹100 crore. */
export const MAX_AMOUNT = 1e9;
/** Where the search gives up (nobody can sell this; the answer is then "not reachable"). */
const SEARCH_AMOUNT = 1e11;
const SEARCH_ORDERS = 1e6;
const MAX_DISCOUNT = 99;
const MAX_QUANTITY = 1000;

const bad = (message) => new AppError(message, 400, { expose: true });
const round2 = (x) => Math.round(x * 100) / 100;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

function flag(v, name) {
  if (v === undefined || v === '' || v === '0' || v === 'false') return false;
  if (v === '1' || v === 'true') return true;
  throw bad(`${name} must be yes or no`);
}

/** Validate the query. No `amount` = just the person's level and what is left to the next one. */
export function parseCalculatorQuery(query, rules) {
  const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
  const input = { amount: null, includesGst: true, discountPercent: 0, isB2B: false, specialSourcing: false, priority: null, quantity: 1 };

  const amount = text(query.amount);
  if (amount) {
    if (!PLAIN_NUMBER.test(amount)) throw bad('Enter the amount as a number, for example 50000');
    input.amount = round2(Number(amount));
    if (input.amount <= 0) throw bad('Enter an amount above zero');
    if (input.amount > MAX_AMOUNT) throw bad('Enter an amount up to ₹100 crore');
  }

  const gst = text(query.gst) || 'included';
  if (!['included', 'excluded'].includes(gst)) throw bad('GST must be included or excluded');
  input.includesGst = gst === 'included';

  const discount = text(query.discount);
  if (discount) {
    if (!PLAIN_NUMBER.test(discount)) throw bad('Enter the discount as a number, for example 5');
    input.discountPercent = Number(discount);
    if (input.discountPercent < 0 || input.discountPercent > MAX_DISCOUNT) throw bad(`Discount must be between 0 and ${MAX_DISCOUNT}%`);
  }

  input.isB2B = flag(query.b2b, 'B2B');
  input.specialSourcing = flag(query.special, 'Special sourcing');

  const key = text(query.priority);
  if (key) {
    input.priority = priorityGroups(rules).find((p) => p.key === key) || null;
    if (!input.priority) throw bad('That priority product is not in the current rules');
    const qty = text(query.quantity) || '1';
    if (!/^\d+$/.test(qty) || Number(qty) < 1 || Number(qty) > MAX_QUANTITY) throw bad(`Units must be between 1 and ${MAX_QUANTITY}`);
    input.quantity = Number(qty);
  }
  return input;
}

/** Priority groups that can really earn: the admin has picked at least one product. */
const priorityGroups = (rules) => (rules.priorityProducts || []).filter((p) => p.productIds?.length && (p.b2c || p.b2b));

/**
 * One typed sale, run through the real order function. `amount` is what the customer
 * pays after any discount, so the undiscounted price is worked back from it.
 */
export function estimateOrder(input, rules, amount = input.amount) {
  const billed = input.includesGst ? amount : amount * (1 + rules.gstRate);
  const reference = billed / (1 - input.discountPercent / 100);
  const dealerKeep = input.isB2B ? 1 - (rules.b2bDealerDiscountPercent || 0) / 100 : 1;
  const quantity = input.priority ? input.quantity : 1;
  const { snapshot, components } = computeOrderPoints({
    lines: [{
      id: 'estimate', quantity, price: billed / quantity, listPrice: reference / dealerKeep / quantity,
      productId: input.priority ? input.priority.productIds[0] : null,
    }],
    orderDiscount: 0,
    orderTax: null, // no real bill yet: the rules' own GST rate
    isB2B: input.isB2B,
    specialSourcing: input.specialSourcing,
  }, rules);
  const sum = (rows, field) => rows.reduce((a, c) => a + c[field], 0);
  return { snapshot, components, centi: sum(components, 'centi'), flatCenti: sum(components, 'flatCenti') };
}

/** The month if `count` more orders like `order` were added to it. */
const withOrders = (month, order, count = 1) => ({
  ...month,
  centi: month.centi + order.centi * count,
  flatCenti: month.flatCenti + order.flatCenti * count,
  orders: month.orders + count,
});

/**
 * A whole number that passes `ok` while the one below it does not, up to `max`; null
 * when none is found. The figures only grow with sales, so this is the smallest one.
 */
export function smallest(ok, max) {
  let hi = 1;
  while (!ok(hi)) {
    if (hi >= max) return null;
    hi = Math.min(hi * 2, max);
  }
  let lo = Math.floor(hi / 2);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) hi = mid; else lo = mid;
  }
  return hi;
}

/** Sales that take `month` to `minPoints`: one more order, and more orders like `order`. */
function salesFor(minPoints, month, input, rules, order) {
  const reaches = (m) => monthResult(m, rules).finalPoints >= minPoints;
  const oneOrder = smallest((amount) => reaches(withOrders(month, estimateOrder(input, rules, amount))), SEARCH_AMOUNT);
  const count = order && order.centi > 0 ? smallest((n) => reaches(withOrders(month, order, n)), SEARCH_ORDERS) : null;
  return { oneOrder, sameOrders: count ? { count, total: round2(count * input.amount) } : null };
}

/** Where a month stands: the same fields "My Roav Points" shows. */
function standing(month, input, rules, order) {
  const r = monthResult(month, rules);
  const next = nextSlab(r.finalPoints, rules.slabs);
  return {
    points: r.finalPoints, ledgerPoints: r.ledgerPoints, slab: r.slab, ratePerPoint: r.ratePerPoint,
    payout: r.payoutPaise / 100,
    returnRate: r.returnRate, returnFactor: r.returnFactor, ratingFactor: r.ratingFactor,
    next: next ? { ...next, sales: salesFor(next.minPoints, month, input, rules, order) } : null,
  };
}

/** The working, step by step, read off what computeOrderPoints returned. */
function working({ snapshot, components, centi }, input, rules) {
  const of = (test) => fromCenti(components.filter((c) => test(c.component)).reduce((a, c) => a + c.centi, 0));
  const upTo = (value) => bracketPoints(value, rules).points;
  return {
    amount: input.amount, includesGst: input.includesGst,
    billed: snapshot.billedGross, gst: snapshot.tax, valueExGst: snapshot.valueExGst,
    pointsPerRupee: rules.basePointsPerRupee,
    portions: snapshot.portions.map((p) => ({ from: round2(p.from), to: round2(p.to), multiplier: p.multiplier, points: round2(upTo(p.to) - upTo(p.from)) })),
    valuePoints: round2(snapshot.bracketPoints),
    discountPercent: input.discountPercent, discountKeep: snapshot.discountKeep,
    specialSourcing: snapshot.specialSourcing, sourcingKeep: snapshot.sourcingKeep, isB2B: snapshot.isB2B,
    corePoints: of((c) => c === 'core'),
    orderBonus: of((c) => c === 'order'),
    priorityPoints: of((c) => c.startsWith('bonus:')),
    total: fromCenti(centi),
  };
}

/** The caller's month so far, as the statement sees it (all zero before the first paid order). */
async function monthSoFar(month, earnerKey) {
  const { statements } = await monthView(month, { earnerFilter: earnerKey });
  const s = statements[0];
  if (s) {
    return { centi: s.centi, flatCenti: s.flatCenti, orders: s.orders, returnedOrders: s.returnedOrders, ratingCount: s.ratingCount, ratingAvg: s.ratingAvg };
  }
  // No points yet: ratings already received will count from the first order on.
  const rating = (await ratingsByEarner(month)).get(earnerKey);
  return { centi: 0, flatCenti: 0, orders: 0, returnedOrders: 0, ratingCount: rating?.count || 0, ratingAvg: rating?.avg ?? null };
}

/** GET /incentives/me/calculator — see the file header. `earnerKey` is always the caller. */
export async function calculate(earnerKey, query, now = new Date()) {
  const month = monthOf(now);
  const { version, rules } = await rulesForMonth(month);
  const input = parseCalculatorQuery(query, rules);
  const mine = await monthSoFar(month, earnerKey);
  const order = input.amount ? estimateOrder(input, rules) : null;
  const current = standing(mine, input, rules, order);
  const after = order ? standing(withOrders(mine, order), input, rules, order) : null;

  return {
    month, rulesVersion: version,
    // What every "sales needed" amount below assumes.
    includesGst: input.includesGst,
    usesDetails: input.discountPercent > 0 || input.isB2B || input.specialSourcing || !!input.priority,
    current,
    calculation: order ? working(order, input, rules) : null,
    after,
    levels: rules.slabs.map((s) => ({
      ...s,
      pointsToGo: Math.max(0, s.minPoints - current.points),
      sales: s.minPoints > current.points ? salesFor(s.minPoints, mine, input, rules, order) : null,
    })),
    // What the screen may offer: only choices that change the result under these rules.
    options: {
      gstRate: rules.gstRate,
      maxAmount: MAX_AMOUNT,
      discountKeep: rules.discountKeep,
      specialSourcingKeep: rules.specialSourcingKeep,
      perOrderBonus: rules.perOrderBonus,
      perOrderBonusMinValue: rules.perOrderBonusMinValue,
      // A dealer price moves the discount's starting point, so B2B matters then too.
      b2bDealerDiscountPercent: rules.b2bDealerDiscountPercent || 0,
      priority: priorityGroups(rules).map(({ key, label, b2c, b2b }) => ({ key, label, b2c, b2b })),
    },
    policy: {
      rating: rules.rating,
      returnRateThresholdPercent: rules.returnRateThresholdPercent,
      returnPenaltyMultiplier: rules.returnPenaltyMultiplier,
      returnWindowDays: rules.returnWindowDays,
    },
  };
}
