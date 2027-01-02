/**
 * Product visits: which products people look at, from the same finished visits as the
 * rest of Customer behaviour. Nothing extra is recorded or saved for this page.
 *
 *   views     times a product page was opened. Visits saved before 2 January 2027 kept only
 *             the total, so there a product among several counts once.
 *   visitors  people, as everywhere here: one per visitor who agreed to be remembered,
 *             else one per visit
 *   orders    paid orders with the product in them, from our order book, whoever placed them
 */
import mongoose from 'mongoose';
import { PRODUCTS_RANKED, RECORDING_STARTED, UNSOLD_MIN_VIEWERS } from '../../config/journey.js';
import journeyVisitRepository from '../../repositories/journeyVisitRepository.js';
import { addDays, dayStart, daysBetween } from './istDay.js';
import { pct } from './report.js';

const LIST = 12;
const run = (pipeline) => journeyVisitRepository.aggregate(pipeline);

/** One row per product in a visit: { product, person, day, n, carted }. */
const productRows = ({ from, to, device }, productIds) => {
  const wanted = productIds && { products: { $in: productIds } };
  return [
    { $match: { day: { $gte: from, $lte: to }, ...(device && { device }), ...(wanted ?? { 'products.0': { $exists: true } }) } },
    { $project: {
      day: 1, products: 1, viewCounts: 1, carted: 1, person: { $ifNull: ['$visitor', '$_id'] },
      each: { $cond: [{ $eq: [{ $size: '$products' }, 1] }, '$views', 1] },
    } },
    { $unwind: { path: '$products', includeArrayIndex: 'i' } },
    ...(wanted ? [{ $match: wanted }] : []),
    { $project: {
      day: 1, person: 1, product: '$products', carted: { $in: ['$products', '$carted'] },
      n: { $ifNull: [{ $arrayElemAt: ['$viewCounts', '$i'] }, '$each'] },
    } },
  ];
};

const perProduct = (filter, ids) => run([
  ...productRows(filter, ids),
  { $group: { _id: { product: '$product', person: '$person' }, views: { $sum: '$n' }, carted: { $max: '$carted' } } },
  { $group: { _id: '$_id.product', views: { $sum: '$views' }, visitors: { $sum: 1 }, carted: { $sum: { $cond: ['$carted', 1, 0] } } } },
  { $sort: { views: -1, visitors: -1, _id: 1 } },
]);

const people = async (filter, ids) => {
  const [row] = await run([...productRows(filter, ids), { $group: { _id: '$person' } }, { $count: 'n' }]);
  return row?.n ?? 0;
};

/** The first day of the week (Monday) or month a day is in. */
export function bucketOf(day, by) {
  if (by === 'month') return `${day.slice(0, 7)}-01`;
  if (by === 'week') return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return day;
}

/** Views over time. A person counts once in each day, week or month, so visitors are counted per group. */
async function series(filter, ids, by) {
  const start = { $dateFromString: { dateString: '$day' } };
  const bucket = by === 'day' ? '$day' : {
    $dateToString: { format: '%Y-%m-%d', date: { $dateTrunc: { date: start, unit: by, startOfWeek: 'monday' } } },
  };
  const rows = await run([
    ...productRows(filter, ids),
    { $group: { _id: { start: bucket, person: '$person' }, views: { $sum: '$n' } } },
    { $group: { _id: '$_id.start', views: { $sum: '$views' }, visitors: { $sum: 1 } } },
  ]);
  const found = new Map(rows.map((r) => [r._id, r]));
  const first = filter.from < RECORDING_STARTED ? RECORDING_STARTED : filter.from;
  const out = [];
  // A quiet day is a zero, not a gap.
  for (let day = first; day <= filter.to; day = addDays(day, 1)) {
    const at = bucketOf(day, by);
    if (out.at(-1)?.start !== at) out.push({ start: at, views: found.get(at)?.views ?? 0, visitors: found.get(at)?.visitors ?? 0 });
  }
  return out;
}

/** The same number of days just before, or null when they were not fully recorded (or are deleted). */
export function periodBefore({ from, to }, oldest) {
  const days = daysBetween(from, to) + 1;
  const before = { from: addDays(from, -days), to: addDays(from, -1) };
  return before.from > RECORDING_STARTED && before.from >= oldest ? before : null;
}

/** Categories as a tree: `under(id)` = it and everything below it, `above(id)` = it and its parents. */
export function categoryTree(categories) {
  const byId = new Map(categories.map((c) => [String(c._id), { id: String(c._id), name: c.name, parent: c.parent ? String(c.parent) : null, active: c.isActive !== false }]));
  const above = (id) => {
    const path = [];
    // `includes`: a category that is its own ancestor must not loop for ever.
    for (let c = byId.get(id); c && !path.includes(c.id); c = byId.get(c.parent)) path.push(c.id);
    return path;
  };
  return { byId, above, under: (id) => [...byId.keys()].filter((other) => above(other).includes(id)) };
}

/** @param {{ from, to, device?, category?, by }} filter  @param {string} oldest first day still complete */
export async function buildProductVisits({ category, by, ...filter }, oldest) {
  const tree = categoryTree(await journeyVisitRepository.allCategories());
  const objectIds = category && tree.under(category).map((id) => new mongoose.Types.ObjectId(id));
  const ids = objectIds && await journeyVisitRepository.productIdsIn(objectIds);
  const before = periodBefore(filter, oldest);
  const [rows, visitors, chart, earlier, orders] = await Promise.all([
    perProduct(filter, ids), people(filter, ids), series(filter, ids, by),
    before ? perProduct({ ...filter, ...before }, ids) : [],
    journeyVisitRepository.paidOrdersByProduct({ from: dayStart(filter.from), to: dayStart(addDays(filter.to, 1)) }),
  ]);
  const cards = new Map((await journeyVisitRepository.productCards(rows.map((r) => r._id))).map((p) => [String(p._id), p]));
  const viewsBefore = new Map(earlier.map((r) => [String(r._id), r.views]));

  const products = rows.map((r, i) => {
    const id = String(r._id);
    const card = cards.get(id);
    return {
      id, rank: i + 1, name: card?.name ?? 'Product no longer in the shop', slug: card?.isActive ? card.slug : null,
      image: card?.images?.[0]?.url ?? null, price: card?.price ?? null, stock: card?.stock ?? null,
      views: r.views, visitors: r.visitors, carted: r.carted, cartPct: pct(r.carted, r.visitors),
      orders: orders.get(id) ?? { web: 0, team: 0 },
      viewsBefore: before ? viewsBefore.get(id) ?? 0 : null,
    };
  });
  const sold = (p) => p.orders.web + p.orders.team > 0;
  const sum = (list, field) => list.reduce((n, x) => n + x[field], 0);

  // Main categories; inside a category, the ones directly under it. A product counts in each it belongs to.
  const groups = new Map();
  for (const p of products) {
    const all = new Set((cards.get(p.id)?.categories ?? []).flatMap((c) => tree.above(String(c))));
    for (const id of all) {
      const c = tree.byId.get(id);
      if (c.parent !== (category ?? null)) continue;
      const g = groups.get(id) ?? { id, name: c.name, views: 0, products: 0, soldProducts: 0 };
      g.views += p.views; g.products += 1; g.soldProducts += sold(p) ? 1 : 0;
      groups.set(id, g);
    }
  }
  const unsold = products.filter((p) => !sold(p) && p.visitors >= UNSOLD_MIN_VIEWERS);
  return {
    totals: {
      views: sum(products, 'views'), visitors, products: products.length,
      carted: products.filter((p) => p.carted > 0).length, sold: products.filter(sold).length, unsold: unsold.length,
      viewsBefore: before ? sum(earlier, 'views') : null,
    },
    before, chart,
    products: products.slice(0, PRODUCTS_RANKED),
    unsold: unsold.slice(0, PRODUCTS_RANKED / 2), unsoldMin: UNSOLD_MIN_VIEWERS,
    categories: [...groups.values()].sort((a, b) => b.views - a.views || a.name.localeCompare(b.name)).slice(0, LIST),
    categoryOptions: [...tree.byId.values()].filter((c) => c.active)
      .map((c) => ({ id: c.id, name: tree.above(c.id).reverse().map((id) => tree.byId.get(id).name).join(' › ') }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
