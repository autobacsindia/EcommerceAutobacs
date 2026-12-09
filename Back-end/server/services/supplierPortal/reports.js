/**
 * The supplier's stock report (Autobacs Partner app): what they hold now, at
 * their own cost, and what moved in a date range. Suppliers run their own
 * stock (owner, 2026-12-09); this is their read-out of it.
 *
 * SUPPLIER-SIDE ONLY and read-only. Every number is worked out here from the
 * stock counts and the move history — the app only displays and exports it.
 * Dates are India days (IST): "1 Dec" means midnight-to-midnight in India.
 */
import stockRepo from '../../repositories/supplierStockRepository.js';
import listingRepo from '../../repositories/supplierListingRepository.js';
import { STOCK_REPORT_MAX_DAYS, STOCK_REPORT_MAX_ROWS, STOCK_REASONS } from '../../config/supplierPortal.js';
import { fail } from './errors.js';

const IST_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in India, YYYY-MM-DD. */
export const istToday = (now = new Date()) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);

/** Midnight IST at the start of a YYYY-MM-DD day, as a UTC instant. null if not a real date. */
export function istStart(day) {
  if (!DATE_RE.test(String(day || ''))) return null;
  const t = Date.parse(`${day}T00:00:00.000Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== day) return null; // 2026-02-30
  return new Date(t - IST_MS);
}

/**
 * The range [from, to] as India days, inclusive. Defaults to this month so far.
 * Returns the instants [start, endExclusive) the query uses.
 */
export function parseRange({ from, to } = {}, now = new Date()) {
  const today = istToday(now);
  const toDay = to === undefined || to === '' ? today : String(to);
  const fromDay = from === undefined || from === '' ? `${toDay.slice(0, 8)}01` : String(from);
  // `to` first: the default `from` is built from it.
  const endStart = istStart(toDay);
  if (!endStart) throw fail(400, 'INVALID_FIELD', 'to must be a date like 2026-12-31.', { field: 'to' });
  const start = istStart(fromDay);
  if (!start) throw fail(400, 'INVALID_FIELD', 'from must be a date like 2026-12-01.', { field: 'from' });
  if (endStart < start) throw fail(400, 'INVALID_FIELD', 'The start date is after the end date.', { field: 'from' });
  const days = Math.round((endStart - start) / DAY_MS) + 1;
  if (days > STOCK_REPORT_MAX_DAYS) throw fail(400, 'INVALID_FIELD', `Pick ${STOCK_REPORT_MAX_DAYS} days or fewer.`, { field: 'from' });
  if (fromDay > today) throw fail(400, 'INVALID_FIELD', 'The start date is in the future.', { field: 'from' });
  return { fromDay, toDay, start, end: new Date(endStart.getTime() + DAY_MS), days };
}

const stateOf = (qty, lowAt) => (qty <= 0 ? 'out' : lowAt > 0 && qty <= lowAt ? 'low' : 'ok');

/**
 * One row per product, or per variant when it has variants (each variant is
 * counted and valued on its own; a variant without its own cost uses the
 * product's). `lowAt` is the product's alert level, so a variant row shows the
 * product's state.
 */
export function onHandRows(listings) {
  const rows = [];
  for (const l of listings) {
    const lowAt = l.lowStockAt || 0;
    const variants = l.variants || [];
    if (variants.length) {
      const total = variants.reduce((n, v) => n + (v.qty || 0), 0);
      for (const v of variants) {
        const qty = v.qty || 0;
        const cost = v.costPaise ?? l.costPaise ?? 0;
        rows.push({ listingId: String(l._id), title: l.title, variant: v.name || '', sku: v.sku || l.sku || '', qty, lowAt, costPaise: cost, valuePaise: qty * cost, state: stateOf(total, lowAt) });
      }
    } else {
      const qty = l.qty || 0;
      const cost = l.costPaise ?? 0;
      rows.push({ listingId: String(l._id), title: l.title, variant: '', sku: l.sku || '', qty, lowAt, costPaise: cost, valuePaise: qty * cost, state: stateOf(qty, lowAt) });
    }
  }
  return rows;
}

/** Per-reason in/out totals, every reason present (0 when nothing moved). */
export function reasonTotals(byReason) {
  const out = {};
  for (const r of STOCK_REASONS) out[r] = { up: 0, down: 0 };
  for (const g of byReason || []) if (out[g._id]) out[g._id] = { up: g.up || 0, down: g.down || 0 };
  return out;
}

export async function stock(ownerId, query = {}, now = new Date()) {
  const range = parseRange(query, now);
  const [listings, moved] = await Promise.all([
    listingRepo.stockRows(ownerId, STOCK_REPORT_MAX_ROWS + 1),
    stockRepo.moveTotals(ownerId, { from: range.start, to: range.end }),
  ]);
  const more = listings.length > STOCK_REPORT_MAX_ROWS;
  const rows = onHandRows(more ? listings.slice(0, STOCK_REPORT_MAX_ROWS) : listings);
  const totals = reasonTotals(moved.byReason);
  return {
    from: range.fromDay,
    to: range.toDay,
    onHand: {
      rows,
      more,
      products: Math.min(listings.length, STOCK_REPORT_MAX_ROWS),
      units: rows.reduce((n, r) => n + r.qty, 0),
      valuePaise: rows.reduce((n, r) => n + r.valuePaise, 0),
      low: rows.filter((r) => r.state === 'low').length,
      out: rows.filter((r) => r.state === 'out').length,
    },
    moved: {
      received: totals.received.up + totals.opening.up,
      sold: totals.sold.down,
      returned: totals.returned.up,
      damaged: totals.damaged.down,
      // Counts and adjustments can go either way: shown as found / missing.
      found: totals.count.up + totals.adjust.up,
      missing: totals.count.down + totals.adjust.down,
    },
    topSold: (moved.topSold || []).map((t) => ({ listingId: String(t._id), title: t.title || '', qty: t.qty })),
  };
}
