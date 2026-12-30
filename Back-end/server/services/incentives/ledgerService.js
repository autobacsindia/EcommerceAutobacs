/**
 * Roav Points ledger writer: turns verified-paid sales orders into ledger rows,
 * and returns / refunds / cancellations into reversal rows.
 *
 * ── Why a sweep and not a hook on the payment path ──────────────────────────
 * The payment success path (razorpayService, bankTransferService) is money-
 * critical and owned by other work in flight. A sweep that READS the payment
 * records keeps this feature from adding a failure mode to taking money, and
 * it self-heals: a missed run is caught by the next one. Points are payroll,
 * not checkout — a few minutes' delay is fine.
 *
 * ── Idempotency ──────────────────────────────────────────────────────────────
 * Every row has a deterministic unique `key`. Running `processOrder` twice, or
 * two replicas at once, inserts each row at most once (duplicate key = done).
 * Reversal keys carry a sequence number derived from how many reversals already
 * exist for that earn row, so two concurrent runs compute the same key and only
 * one insert wins; the next run tops up any remainder.
 *
 * ── What is reversed ─────────────────────────────────────────────────────────
 *   - A return refunded (ReturnRequest.status 'refunded') that was raised within
 *     `returnWindowDays` of payment → that line's share, by quantity.
 *   - A partial line cancellation → that line's share, by quantity.
 *   - The whole order refunded or cancelled → everything left.
 *   - The order's earn set changing (seller reassigned, special-sourcing
 *     toggled) → the old rows fully, then the new rows are earned.
 *   - "Sold by" set to nobody → the old rows fully. A seller change is noted on the
 *     order's IncentiveOrderFlag in the same transaction; the sweep works through those
 *     notes, so one is never lost however old the order is.
 *   - The product was changed to a cheaper one and the difference went back to the
 *     customer (a PAID price correction, reason product_changed) → the points on that
 *     difference (owner, 2026-12-29). Other price corrections do not touch points.
 * The +200 per-order points go when every line is gone, or when a cheaper product
 * takes the order below the smallest value that earns them.
 *
 * ── Extra money already received (OrderExtraCharge paidVia 'received_outside') ─
 * The seller earns on it at the ORDER's rate (owner, 2026-12-03): the same rule set,
 * discount keep and sourcing keep, and the next portion of the value brackets — as
 * if the order had been that much bigger. No per-order bonus, no priority bonus.
 * One row per entry per earner (key carries the entry id). It is taken back in full
 * when the entry is voided or flagged for refund, and with the order on a whole-order
 * cancel/refund, exactly like the order's own rows.
 *
 * A reversal lands in the earn row's month while that month is open, else in
 * the current open month (a locked month is never written to).
 */
import mongoose from 'mongoose';
import * as repo from '../../repositories/incentiveRepository.js';
import { computeOrderPoints, allocate, roundHalfAway, bracketPoints, toCenti } from './pointsMath.js';
import { verifyPaid } from './paymentProof.js';
import { rulesCache } from './ruleService.js';
import { monthOf, addMonths } from './months.js';
import { CORRECTION_STATUS } from '../../config/priceCorrection.js';
import { PRODUCT_CHANGE_REASON } from '../../config/productChange.js';
import { fromPaise } from '../../utils/money.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * The first month Roav Points counts. Orders paid earlier never earn (they were
 * sold under no scheme). INCENTIVES_START_MONTH, default 2026-11 (owner to confirm).
 */
export const programStartMonth = () => {
  const m = process.env.INCENTIVES_START_MONTH;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '') ? m : '2026-11';
};

/** Same format as invoiceService.orderNumber (not imported: that module pulls in PDF + email). */
export const orderRef = (order) =>
  order.wpId ? `#${order.wpId}` : `#${String(order._id).slice(-8).toUpperCase()}`;

/** Month status lookup, memoised for one run. */
export function monthStatusCache() {
  const memo = new Map();
  const get = async (month) => {
    if (!memo.has(month)) {
      memo.set(month, repo.monthDoc(month, 'status').then((m) => m?.status || 'open'));
    }
    return memo.get(month);
  };
  /** First open month at or after `month`, never before the current month when `month` is closed. */
  const landing = async (month, now) => {
    if ((await get(month)) === 'open') return month;
    let m = monthOf(now) > month ? monthOf(now) : addMonths(month, 1);
    for (let i = 0; i < 24 && (await get(m)) !== 'open'; i += 1) m = addMonths(m, 1);
    return m;
  };
  return { get, landing, forget: (month) => memo.delete(month) };
}

/**
 * Who is credited. A staff login is preferred (salesUser, then the CRM rep's
 * login); a name-only CRM rep is credited by rep id. No seller → no points.
 *
 * Two sellers would split 50/50 here. No order field records a second seller
 * today, so this returns at most one earner.
 */
export async function earnersFor(order, cache = {}) {
  const users = cache.users || new Map();
  const reps = cache.reps || new Map();
  const userName = async (id) => {
    const k = String(id);
    if (!users.has(k)) users.set(k, repo.userName(id));
    return users.get(k);
  };
  if (order.salesUser) {
    return [{ earnerKey: `u:${order.salesUser}`, user: order.salesUser, rep: null, name: await userName(order.salesUser), share: 1 }];
  }
  if (order.salesRep) {
    const k = String(order.salesRep);
    if (!reps.has(k)) reps.set(k, repo.salesRepById(order.salesRep));
    const rep = await reps.get(k);
    if (!rep) return [];
    if (rep.user) return [{ earnerKey: `u:${rep.user}`, user: rep.user, rep: rep._id, name: (await userName(rep.user)) || rep.name, share: 1 }];
    return [{ earnerKey: `r:${rep._id}`, user: null, rep: rep._id, name: rep.name, share: 1 }];
  }
  return [];
}

/**
 * "Sold by" was set to nobody. Only a noted change counts, so orders cleared before
 * these notes existed keep what they have.
 */
const isUncredited = (order, flag) => !order.salesUser && !!flag?.sellerCleared;

/** Build the earn rows this order SHOULD have right now (not yet inserted). */
export async function desiredEarnRows(order, ctx) {
  const proof = verifyPaid(order, ctx.payments, ctx.transfers);
  if (!proof.verified || isUncredited(order, ctx.flag)) return { proof, rows: [] };
  const earners = await earnersFor(order, ctx.cache);
  if (!earners.length) return { proof, rows: [] };

  const paidMonth = monthOf(proof.paidAt);
  if (!ctx.ignoreStartMonth && paidMonth < programStartMonth()) return { proof, rows: [] };
  const { version, rules } = await ctx.getRules(paidMonth);
  const rev = ctx.flag?.rev || 0;
  const { snapshot, components } = computeOrderPoints({
    lines: (order.items || []).map((it) => ({
      id: it._id, productId: it.product || null, quantity: it.quantity, price: it.price, listPrice: it.listPrice,
    })),
    orderDiscount: order.discount,
    orderTax: order.tax,
    isB2B: order.buyer?.type === 'enterprise',
    specialSourcing: !!ctx.flag?.specialSourcing,
  }, rules);

  const month = await ctx.months.landing(paidMonth, ctx.now);
  const shares = earners.map((e) => e.share);
  const rows = [];
  for (const c of components) {
    const split = earners.length === 1 ? [c.centi] : allocate(c.centi, shares);
    const flatSplit = earners.length === 1 ? [c.flatCenti] : allocate(c.flatCenti, shares);
    earners.forEach((e, i) => {
      rows.push({
        key: `earn:${order._id}:r${rev}:${c.component}:${c.lineId || 'order'}:${e.earnerKey}`,
        type: 'earn', month,
        earnerKey: e.earnerKey, earnerUser: e.user, earnerRep: e.rep, earnerName: e.name, share: e.share,
        order: order._id, orderNumber: orderRef(order), rev, lineId: c.lineId, component: c.component,
        centi: split[i], flatCenti: flatSplit[i], rulesVersion: version,
        inputs: { ...snapshot, ...c.detail, paidVia: proof.via, paidMonth, landedLate: month !== paidMonth },
        eventAt: proof.paidAt,
      });
    });
  }
  return { proof, rows };
}

/**
 * The entry still earns: product money (delivery / packing / other charges never earn),
 * paid, and never flagged for refund (a refund that later fails stays taken back).
 */
const paidBeforeStart = (x, ctx) => !ctx.ignoreStartMonth && !!x.paidAt
  && monthOf(new Date(x.paidAt)) < programStartMonth();
const extraEarns = (x) => x.status === 'paid' && !x.refund && (x.received?.purpose || 'product') === 'product';

/**
 * Earn rows for the order's "money already received" entries, built on the order's
 * own core rows (same earners, rules, keep). Pure apart from the month lookup.
 */
export async function extraEarnRows(order, orderRows, extras, ctx) {
  const core = orderRows.filter((r) => r.component === 'core');
  if (!core.length || !extras?.length) return [];
  const base = core[0];
  const earners = [];
  for (const r of core) if (!earners.some((e) => e.earnerKey === r.earnerKey)) earners.push(r);
  const { rules, version } = await ctx.getRules(base.inputs.paidMonth);
  const keep = (base.inputs.discountKeep ?? 1) * (base.inputs.sourcingKeep ?? 1);
  const orderValue = Number(base.inputs.valueExGst) || 0;
  const out = [];
  for (const x of extras) {
    if (!extraEarns(x)) continue;
    // Money that came in before Roav Points started earns nothing, the same rule as
    // an order paid then — even when it is later moved onto a new order (an upgrade).
    if (paidBeforeStart(x, ctx)) continue;
    const value = (Number(x.amount) || 0) / (1 + rules.gstRate);
    const before = bracketPoints(orderValue, rules);
    const after = bracketPoints(orderValue + value, rules);
    const centi = toCenti((after.points - before.points) * keep);
    const flatCenti = toCenti((after.flatPoints - before.flatPoints) * keep);
    if (centi <= 0 && flatCenti <= 0) continue;
    const shares = earners.map((e) => e.share);
    const split = earners.length === 1 ? [centi] : allocate(centi, shares);
    const flatSplit = earners.length === 1 ? [flatCenti] : allocate(flatCenti, shares);
    const paidAt = x.paidAt ? new Date(x.paidAt) : ctx.now;
    const month = await ctx.months.landing(monthOf(paidAt), ctx.now);
    earners.forEach((e, i) => {
      out.push({
        // An edited entry (x.rev > 0) earns under a new key; the old award is reversed
        // ('extra_edit'), so a changed amount never leaves the first award standing.
        key: `earn:${order._id}:r${base.rev}:extra:${x._id}${x.rev ? `.v${x.rev}` : ''}:${e.earnerKey}`,
        type: 'earn', month,
        earnerKey: e.earnerKey, earnerUser: e.earnerUser, earnerRep: e.earnerRep, earnerName: e.earnerName, share: e.share,
        order: order._id, orderNumber: base.orderNumber, rev: base.rev, lineId: null, component: 'extra',
        centi: split[i], flatCenti: flatSplit[i], rulesVersion: version,
        // No `valueExGst` key: the statement reads that as the ORDER's snapshot.
        inputs: {
          extraId: String(x._id), extraRev: x.rev || 0, extraAmount: x.amount, extraValueExGst: Math.round(value * 100) / 100,
          orderValueExGst: orderValue, discountKeep: base.inputs.discountKeep, sourcingKeep: base.inputs.sourcingKeep,
          orderPaidMonth: base.inputs.paidMonth, landedLate: month !== monthOf(paidAt),
        },
        eventAt: paidAt,
      });
    });
  }
  return out;
}

/**
 * Insert rows; a duplicate key means "already written" and is not an error.
 * Returns how many were inserted and the inserted rows when EVERY row went in
 * (`docs`), else null — then the caller must re-read, because a concurrent
 * writer won some keys and its rows are the ones that count.
 */
async function insertIgnoringDuplicates(rows) {
  if (!rows.length) return { count: 0, docs: [] };
  try {
    const res = await repo.insertLedgerRows(rows);
    return { count: res.length, docs: res.map((d) => (d.toObject ? d.toObject() : d)) };
  } catch (err) {
    const writeErrors = err?.writeErrors || err?.result?.writeErrors || [];
    const nonDup = writeErrors.filter((w) => (w.code ?? w.err?.code) !== 11000);
    if (err?.code === 11000 && !writeErrors.length) return { count: 0, docs: null };
    if (!writeErrors.length || nonDup.length) throw err;
    return { count: (err.insertedDocs || []).length, docs: null };
  }
}

/** Fraction (0–1) of each line gone by return or cancellation, plus the whole-order flag. */
export function lineGoneFractions(order, returns, paidAt, rules) {
  const qty = new Map((order.items || []).map((it) => [String(it._id), Number(it.quantity) || 0]));
  const gone = new Map();
  const events = [];
  const add = (lineId, q, reason, at) => {
    if (!lineId || !qty.has(lineId)) return;
    gone.set(lineId, { q: (gone.get(lineId)?.q || 0) + q, reason, at });
    events.push({ reason, at });
  };
  const windowMs = (rules.returnWindowDays || 0) * DAY;
  for (const r of returns) {
    if (r.status !== 'refunded') continue;
    if (paidAt && new Date(r.createdAt) - new Date(paidAt) > windowMs) continue;
    for (const it of r.items || []) {
      let lineId = it.orderItemId ? String(it.orderItemId) : null;
      if (!lineId) {
        const match = (order.items || []).find((l) => String(l.product) === String(it.product)
          && String(l.variantId || '') === String(it.variantId || ''));
        lineId = match ? String(match._id) : null;
      }
      add(lineId, Number(it.quantity) || 0, 'return', r.refund?.completedAt || r.updatedAt || r.createdAt);
    }
  }
  for (const c of order.cancellations || []) {
    for (const l of c.lines || []) add(String(l.itemId), Number(l.quantity) || 0, 'cancel', c.cancelledAt || order.updatedAt);
  }
  const fractions = new Map();
  for (const [lineId, total] of qty) {
    const g = gone.get(lineId);
    fractions.set(lineId, g && total > 0 ? { f: Math.min(1, g.q / total), reason: g.reason, at: g.at } : { f: 0 });
  }
  // A whole-order refund counts in full — UNLESS it came from returns, in which
  // case the per-line rule above applies (a return after the window keeps its points
  // even though returnRefundService flips paymentStatus to 'refunded').
  const refundedByReturn = returns.some((r) => r.status === 'refunded');
  const whole = order.status === 'cancelled' || (order.paymentStatus === 'refunded' && !refundedByReturn);
  const allLinesGone = [...fractions.values()].every((v) => v.f >= 1);
  return { fractions, whole, allLinesGone, events };
}

/**
 * Points value of the money sent back because a product was changed to a cheaper one.
 * The difference comes off the TOP of the order's value brackets, the mirror of how
 * extra money received is added. `points`/`flatPoints` are before keep and share.
 * A unit later cancelled or returned takes its own share back by quantity, so only the
 * units still with the customer count here (`live`), never the same rupee twice.
 *
 * Only PAID corrections: until the money has left, Accounts can still cancel it, and a
 * reversal is never undone.
 */
export function cheaperChangeCuts(order, orderValue, fractions, rules) {
  const qty = new Map((order.items || []).map((it) => [String(it._id), Number(it.quantity) || 0]));
  const byLine = new Map();
  let value = orderValue;
  const cuts = (order.priceCorrections || [])
    .filter((c) => c.reason === PRODUCT_CHANGE_REASON && c.status === CORRECTION_STATUS.PAID && c.lineId)
    .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
  for (const c of cuts) {
    const lineId = String(c.lineId);
    const next = Math.max(0, value - fromPaise(c.amountPaise) / (1 + rules.gstRate));
    const before = bracketPoints(value, rules);
    const after = bracketPoints(next, rules);
    value = next;
    const units = (qty.get(lineId) || 0) * (1 - (fractions.get(lineId)?.f || 0));
    const live = c.units > 0 ? Math.min(1, units / c.units) : 1;
    const sum = byLine.get(lineId) || { points: 0, flatPoints: 0, at: null };
    byLine.set(lineId, {
      points: sum.points + (before.points - after.points) * live,
      flatPoints: sum.flatPoints + (before.flatPoints - after.flatPoints) * live,
      at: c.paidAt || sum.at,
    });
  }
  return { byLine, valueAfter: value, at: cuts.at(-1)?.paidAt || null };
}

/**
 * Bring one order's ledger rows up to date. Safe to call any number of times.
 * @returns {{ earned:number, reversed:number }}
 */
export async function processOrder(order, ctx) {
  // The sweep preloads every order's rows in one query per batch (ctx.ledger);
  // a single-order call (admin flag toggle) reads its own.
  const existing = ctx.ledger || await repo.ledgerForOrder(order._id);
  const { proof, rows: orderRows } = await desiredEarnRows(order, ctx);
  const rows = proof.verified ? [...orderRows, ...await extraEarnRows(order, orderRows, ctx.extras || [], ctx)] : orderRows;
  const extraById = new Map((ctx.extras || []).map((x) => [String(x._id), x]));
  const desiredKeys = new Set(rows.map((r) => r.key));
  const existingKeys = new Set(existing.filter((e) => e.type === 'earn').map((e) => e.key));
  // A row only becomes "desired" if this order is still verified-paid. When it is
  // not (refunded / cancelled), the existing earn rows stay the reference set.
  const ins = proof.verified ? await insertIgnoringDuplicates(rows.filter((r) => !existingKeys.has(r.key))) : { count: 0, docs: [] };
  const earnedNow = ins.count;

  // Clean insert: we know exactly what is there now. A raced insert: re-read.
  const all = ins.docs ? [...existing, ...ins.docs] : await repo.ledgerForOrder(order._id);
  const earns = all.filter((e) => e.type === 'earn');
  if (!earns.length) return { earned: earnedNow, reversed: 0 };
  const reversedBy = new Map();
  for (const e of all) {
    if (e.type !== 'reverse') continue;
    const r = reversedBy.get(e.reverses) || { centi: 0, flatCenti: 0, n: 0 };
    r.centi += -e.centi; r.flatCenti += -e.flatCenti; r.n += 1;
    reversedBy.set(e.reverses, r);
  }

  const paidAt = proof.paidAt || earns[0].eventAt;
  const { rules } = await ctx.getRules(monthOf(paidAt));
  const gone = lineGoneFractions(order, ctx.returns || [], paidAt, rules);

  // The order-level snapshot every core row carries; the current revision's when there are several.
  const coreRow = earns.filter((e) => e.component === 'core').sort((a, b) => b.rev - a.rev)[0];
  const cut = cheaperChangeCuts(order, Number(coreRow?.inputs?.valueExGst) || 0, gone.fractions, rules);
  const extraValue = (ctx.extras || []).filter(extraEarns).reduce((a, x) => a + (Number(x.amount) || 0) / (1 + rules.gstRate), 0);
  const belowBonus = !!cut.at && cut.valueAfter + extraValue < (rules.perOrderBonusMinValue || 0);

  const uncredited = isUncredited(order, ctx.flag);
  const out = [];
  for (const e of earns) {
    let fraction = 0; let reason = null; let at = ctx.now;
    const extra = e.component === 'extra' ? extraById.get(String(e.inputs?.extraId)) : null;
    if (uncredited) {
      fraction = 1; reason = 'recompute';
    } else if (e.component === 'extra' && extra && !extraEarns(extra)) {
      fraction = 1; reason = extra.status === 'voided' ? 'extra_void' : extra.refund ? 'extra_refund' : 'recompute';
      at = extra.voidedAt || extra.refund?.completedAt || ctx.now;
    } else if (e.component === 'extra' && extra && paidBeforeStart(extra, ctx)) {
      fraction = 1; reason = 'extra_before_start';
    } else if (e.component === 'extra' && extra && proof.verified && !desiredKeys.has(e.key)) {
      fraction = 1; reason = 'extra_edit'; at = extra.editedAt || ctx.now;
    } else if (proof.verified && rows.length && !desiredKeys.has(e.key)) {
      fraction = 1; reason = 'recompute';
    } else if (gone.whole) {
      fraction = 1; reason = order.status === 'cancelled' ? 'cancel' : 'refund';
    } else if (e.lineId) {
      const g = gone.fractions.get(e.lineId);
      if (g?.f) { fraction = g.f; reason = g.reason; at = g.at || ctx.now; }
    } else if (gone.allLinesGone) {
      fraction = 1; reason = gone.events.at(-1)?.reason || 'return'; at = gone.events.at(-1)?.at || ctx.now;
    } else if (e.component === 'order' && belowBonus) {
      fraction = 1; reason = PRODUCT_CHANGE_REASON; at = cut.at;
    }
    const cheaper = e.component === 'core' && fraction < 1 ? cut.byLine.get(e.lineId) : null;
    if (!fraction && !cheaper) continue;
    let target = fraction >= 1 ? e.centi : roundHalfAway(e.centi * fraction);
    let targetFlat = fraction >= 1 ? e.flatCenti : roundHalfAway(e.flatCenti * fraction);
    const done = reversedBy.get(e.key) || { centi: 0, flatCenti: 0, n: 0 };
    if (cheaper) {
      // Whatever the returned units do not explain is the cheaper product.
      if (done.centi >= target && done.flatCenti >= targetFlat) { reason = PRODUCT_CHANGE_REASON; at = cheaper.at || ctx.now; }
      const kept = (e.inputs?.discountKeep ?? 1) * (e.inputs?.sourcingKeep ?? 1) * (e.share ?? 1);
      target = Math.min(e.centi, target + toCenti(cheaper.points * kept));
      targetFlat = Math.min(e.flatCenti, targetFlat + toCenti(cheaper.flatPoints * kept));
    }
    const delta = target - done.centi;
    const deltaFlat = targetFlat - done.flatCenti;
    if (delta <= 0 && deltaFlat <= 0) continue;
    const earnMonthStatus = await ctx.months.get(e.month);
    out.push({
      key: `rev:${e.key}:${done.n + 1}`, type: 'reverse',
      month: earnMonthStatus === 'open' ? e.month : await ctx.months.landing(monthOf(ctx.now), ctx.now),
      earnerKey: e.earnerKey, earnerUser: e.earnerUser, earnerRep: e.earnerRep, earnerName: e.earnerName, share: e.share,
      order: e.order, orderNumber: e.orderNumber, rev: e.rev, lineId: e.lineId, component: e.component,
      centi: -Math.max(0, delta), flatCenti: -Math.max(0, deltaFlat), rulesVersion: e.rulesVersion,
      inputs: { fraction, earnMonth: e.month }, eventAt: at ? new Date(at) : ctx.now, reverses: e.key, reason,
    });
  }
  const reversed = (await insertIgnoringDuplicates(out)).count;
  return { earned: earnedNow, reversed };
}

/** Load the per-order context rows for a batch of orders in four queries. */
export async function loadBatchContext(orders) {
  const ids = orders.map((o) => o._id);
  const [payments, transfers, flags, returns, ledger, extras] = await Promise.all([
    repo.paymentsFor(ids), repo.confirmedTransfersFor(ids), repo.flagsFor(ids), repo.refundedReturnsFor(ids),
    repo.ledgerForOrders(ids), repo.receivedExtrasFor(ids),
  ]);
  const group = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const k = String(r.order);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  return {
    payments: group(payments), transfers: group(transfers), returns: group(returns), ledger: group(ledger), extras: group(extras),
    flags: new Map(flags.map((f) => [String(f.order), f])),
  };
}

export const { ORDER_FIELDS } = repo;

/** Seller changes one sweep settles; the rest wait for the next one. */
const SELLER_CHANGES_PER_SWEEP = 500;

/**
 * The seller changes still owed a run (see IncentiveOrderFlag.sellerChangedAt). Runs
 * after the main pass, on a fresh read of each order, so it also puts right anything
 * that pass wrote from a copy read just before the change. A failure stays owed.
 */
async function settleSellerChanges({ now, log, totals }) {
  for (const owed of await repo.owedSellerChanges(SELLER_CHANGES_PER_SWEEP)) {
    try {
      const r = await processOrderById(owed.order, now);
      totals.earned += r.earned; totals.reversed += r.reversed;
      await repo.settleSellerChange(owed);
    } catch (err) {
      totals.failed += 1;
      log.error?.(`[Incentives] seller change on order ${owed.order} failed: ${err.message}`);
    }
  }
}

/**
 * The scheduled sweep. Looks at sales orders paid in the last `lookbackDays`
 * (long enough for the return window plus refund processing), in batches, then at
 * every seller change not yet followed, whatever the order's age.
 */
export async function runSweep({ now = new Date(), lookbackDays = 120, batchSize = 200, log = console } = {}) {
  const since = new Date(now.getTime() - lookbackDays * DAY);
  const shared = { getRules: rulesCache(), months: monthStatusCache(), now, cache: { users: new Map(), reps: new Map() } };
  let after = null;
  const totals = { orders: 0, earned: 0, reversed: 0, failed: 0 };
  for (;;) {
    const orders = await repo.salesOrdersPage({ from: since, after, limit: batchSize });
    if (!orders.length) break;
    const b = await loadBatchContext(orders);
    for (const order of orders) {
      const k = String(order._id);
      try {
        const r = await processOrder(order, {
          ...shared, payments: b.payments.get(k) || [], transfers: b.transfers.get(k) || [],
          returns: b.returns.get(k) || [], flag: b.flags.get(k) || null, ledger: b.ledger.get(k) || [],
          extras: b.extras.get(k) || [],
        });
        totals.earned += r.earned; totals.reversed += r.reversed;
      } catch (err) {
        totals.failed += 1;
        log.error?.(`[Incentives] order ${k} failed: ${err.message}`);
      }
      totals.orders += 1;
    }
    after = orders[orders.length - 1];
    if (orders.length < batchSize) break;
  }
  await settleSellerChanges({ now, log, totals });
  return totals;
}

/** Re-run one order now (admin toggled a flag). */
export async function processOrderById(orderId, now = new Date()) {
  if (!mongoose.isValidObjectId(orderId)) return { earned: 0, reversed: 0 };
  const order = await repo.orderById(orderId);
  if (!order) return { earned: 0, reversed: 0 };
  const b = await loadBatchContext([order]);
  const k = String(order._id);
  return processOrder(order, {
    getRules: rulesCache(), months: monthStatusCache(), now, cache: {},
    payments: b.payments.get(k) || [], transfers: b.transfers.get(k) || [],
    returns: b.returns.get(k) || [], flag: b.flags.get(k) || null, ledger: b.ledger.get(k) || [],
    extras: b.extras.get(k) || [],
  });
}

/**
 * The points an order would earn if it were credited to `userId`, worked out by the same
 * code that writes the ledger, saving nothing. Later returns or refunds are not in it.
 * @returns {Promise<{ points: number, paymentChecked: boolean }>}
 */
export async function previewOrderPoints(orderId, userId, now = new Date()) {
  const order = await repo.orderById(orderId);
  if (!order) return { points: 0, paymentChecked: false };
  const b = await loadBatchContext([order]);
  const k = String(order._id);
  const { proof, rows } = await desiredEarnRows({ ...order, salesUser: userId, salesRep: null }, {
    getRules: rulesCache(), months: monthStatusCache(), now, cache: {},
    payments: b.payments.get(k) || [], transfers: b.transfers.get(k) || [], flag: b.flags.get(k) || null,
  });
  return { points: rows.reduce((sum, r) => sum + r.centi, 0) / 100, paymentChecked: proof.verified };
}
