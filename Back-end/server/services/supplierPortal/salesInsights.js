/**
 * Sales insights from the supplier's OWN recorded sales (stock moves with reason
 * "sold"): units and value, best and slowest sellers, units per day, against the
 * days just before. Read-only, supplier-side only; nothing here comes from
 * Autobacs orders or prices.
 *
 * Value = units × the supplier's own price for the product when it was sold. Moves
 * from before that price was kept on the move use today's (`estimated: true`).
 * Units that came back are shown apart, never netted off. Days are India days.
 */
import stockRepo from '../../repositories/supplierStockRepository.js';
import listingRepo from '../../repositories/supplierListingRepository.js';
import { SALES_INSIGHT_DAYS, STOCK_REPORT_MAX_ROWS } from '../../config/supplierPortal.js';
import { fail, notFound } from './errors.js';
import { istStart, istToday } from './reports.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TOP = 10;
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

function parseDays(value) {
  const days = value === undefined || value === '' ? 30 : Number(value);
  if (!SALES_INSIGHT_DAYS.includes(days)) throw fail(400, 'INVALID_FIELD', `days must be one of: ${SALES_INSIGHT_DAYS.join(', ')}.`, { field: 'days' });
  return days;
}

/** Every day of the range, 0 where nothing sold. */
export function fillDays(rows, start, days) {
  const units = new Map(rows.map((r) => [r._id, r.units]));
  return Array.from({ length: days }, (_, i) => {
    const day = istToday(new Date(start.getTime() + i * DAY_MS));
    return { day, units: units.get(day) || 0 };
  });
}

const costNow = (l, variantId) => (l?.variants || []).find((v) => String(v._id) === String(variantId))?.costPaise ?? l?.costPaise ?? 0;
const onHand = (l) => ((l.variants || []).length ? l.variants.reduce((n, v) => n + (v.qty || 0), 0) : l.qty || 0);

export async function sales(ownerId, { days: daysIn, listingId } = {}, now = new Date()) {
  const days = parseDays(daysIn);
  if (listingId !== undefined && !isId(listingId)) throw notFound();
  const today = istToday(now);
  const end = new Date(istStart(today).getTime() + DAY_MS);
  const start = new Date(end.getTime() - days * DAY_MS);
  const before = new Date(start.getTime() - days * DAY_MS);
  if (listingId && !(await listingRepo.findOwned(ownerId, listingId))) throw notFound();
  const [found, listings] = await Promise.all([
    stockRepo.salesBetween(ownerId, { before, start, end, listingId: listingId || null }),
    listingRepo.stockRows(ownerId, STOCK_REPORT_MAX_ROWS),
  ]);
  const byId = new Map(listings.map((l) => [String(l._id), l]));

  const products = new Map();
  let returned = 0;
  let estimated = false;
  for (const r of found.products) {
    returned += r.returned;
    if (!r.units) continue;
    const id = String(r._id.listing);
    const p = products.get(id) || { listingId: id, title: byId.get(id)?.title || r.title || '', units: 0, valuePaise: 0 };
    p.units += r.units;
    p.valuePaise += r.valuePaise + r.unpriced * costNow(byId.get(id), r._id.variantId);
    if (r.unpriced) estimated = true;
    products.set(id, p);
  }
  const sold = [...products.values()];
  const withStock = (p) => ({ ...p, onHand: byId.has(p.listingId) ? onHand(byId.get(p.listingId)) : 0 });
  // Slowest: still on the shelf and here for the whole period (a new product has had no chance yet).
  const slow = listingId ? [] : listings
    .filter((l) => onHand(l) > 0 && l.createdAt && new Date(l.createdAt) <= start)
    .map((l) => ({
      ...(products.get(String(l._id)) || { listingId: String(l._id), title: l.title, units: 0, valuePaise: 0 }),
      onHand: onHand(l),
      heldPaise: ((l.variants || []).length ? l.variants : [{ qty: l.qty, _id: null }]).reduce((n, v) => n + (v.qty || 0) * costNow(l, v._id), 0),
    }))
    .sort((a, b) => a.units - b.units || b.heldPaise - a.heldPaise)
    .slice(0, TOP);

  return {
    days,
    from: istToday(start),
    to: today,
    units: sold.reduce((n, p) => n + p.units, 0),
    valuePaise: sold.reduce((n, p) => n + p.valuePaise, 0),
    estimated,
    returned,
    previousUnits: found.previous,
    daily: fillDays(found.daily, start, days),
    best: listingId ? [] : sold.sort((a, b) => b.units - a.units || b.valuePaise - a.valuePaise).slice(0, TOP).map(withStock),
    slow,
  };
}
