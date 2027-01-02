/**
 * Customer behaviour figures for a date range (IST days, both included).
 *
 * The one place the numbers are worked out: the page and the daily totals both use it.
 * Everything is read from finished visits, except `orders`, which is our own order book:
 * the page shows the two side by side so a gap in recording is visible, not hidden.
 *
 * "People" = one per visitor who agreed to be remembered, else one per visit. So people
 * who said no and came back are counted again; the page says so.
 */
import mongoose from 'mongoose';
import { ACTIONS, AREAS, SOURCES, STAGE, STAGES, VISIT_TYPE, VISIT_TYPES } from '../../config/journey.js';
import journeyVisitRepository from '../../repositories/journeyVisitRepository.js';
import { addDays, dayStart } from './istDay.js';

const LIST = 15;
const objectId = (id) => new mongoose.Types.ObjectId(id);
const run = (pipeline) => journeyVisitRepository.aggregate(pipeline);
const sumIf = (condition) => ({ $sum: { $cond: [condition, 1, 0] } });

export function matchOf({ from, to, device, source, type, product, area, reason, did }) {
  const match = { day: { $gte: from, $lte: to } };
  if (device) match.device = device;
  if (source) match.source = source;
  if (type) match.type = VISIT_TYPE[type];
  if (area) match.exitArea = area;
  if (reason) match.reason = reason;
  if (did) match.did = did;
  if (product) match.$or = [{ products: objectId(product) }, { carted: objectId(product) }];
  return match;
}

/** One row per person: how far they got, and what went wrong on the way. */
const byPerson = [
  { $group: {
    _id: { $ifNull: ['$visitor', '$_id'] },
    stage: { $max: '$stage' },
    type: { $max: '$type' },
    returning: { $max: '$returning' },
    remembered: { $max: { $ne: ['$visitor', null] } },
    away: { $max: { $eq: ['$login', 'away'] } },
    closedPayment: { $max: '$payClosed' },
    problems: { $push: '$problems' },
  } },
  { $addFields: { problems: { $reduce: { input: '$problems', initialValue: [], in: { $concatArrays: ['$$value', '$$this'] } } } } },
];

const has = (kind, technical) => ({ $anyElementTrue: { $map: {
  input: '$problems', as: 'p', in: { $and: [{ $eq: ['$$p.kind', kind] }, { $eq: ['$$p.technical', technical] }] },
} } });

const personRows = (match) => run([
  { $match: match },
  ...byPerson,
  { $group: {
    // Left for Google's login with a cart, and we cannot know the rest: not in the funnel.
    _id: { stage: '$stage', type: '$type', unknown: { $and: ['$away', { $eq: ['$stage', STAGE.cart] }] } },
    people: { $sum: 1 },
    returning: sumIf('$returning'),
    remembered: sumIf('$remembered'),
    closedPayment: sumIf('$closedPayment'),
    loginFault: sumIf(has('login', true)),
    loginRefused: sumIf(has('login', false)),
    checkoutFault: sumIf(has('checkout', true)),
    checkoutRefused: sumIf(has('checkout', false)),
    paymentFault: sumIf(has('payment', true)),
    paymentRefused: sumIf(has('payment', false)),
  } },
]);

/**
 * The funnel from people grouped by the furthest stage they reached. Pure.
 * `known` = what we recorded for the people who stopped at a stage: a technical fault, or
 * a clear answer (wrong password, declined). Everyone else left without telling us why.
 */
export function funnelOf(rows) {
  const counted = rows.filter((r) => !r._id.unknown);
  const reached = STAGES.map((_, i) => counted.filter((r) => r._id.stage >= i).reduce((n, r) => n + r.people, 0));
  const stopped = (stage, ...fields) => counted.filter((r) => r._id.stage === stage)
    .reduce((n, r) => n + fields.reduce((m, f) => m + r[f], 0), 0);
  // Where somebody stops tells which step they could not take next.
  const known = {
    [STAGE.cart]: { fault: stopped(STAGE.cart, 'loginFault'), refused: stopped(STAGE.cart, 'loginRefused') },
    [STAGE.login]: { fault: stopped(STAGE.login, 'checkoutFault'), refused: stopped(STAGE.login, 'checkoutRefused') },
    [STAGE.checkout]: { fault: stopped(STAGE.checkout, 'checkoutFault', 'paymentFault'), refused: stopped(STAGE.checkout, 'checkoutRefused') },
    [STAGE.payment]: { fault: stopped(STAGE.payment, 'paymentFault'), refused: stopped(STAGE.payment, 'paymentRefused'), closed: stopped(STAGE.payment, 'closedPayment') },
  };
  return STAGES.map((key, i) => {
    const people = reached[i];
    const last = i === STAGES.length - 1;
    const went = last ? null : reached[i + 1];
    return {
      key,
      people,
      continued: went,
      left: last ? null : people - went,
      continuedPct: last ? null : pct(went, people),
      leftPct: last || !people ? null : round1(100 - pct(went, people)),
      ofAllPct: pct(people, reached[0]),
      known: known[i] ?? null,
    };
  });
}

const round1 = (n) => Math.round(n * 10) / 10;
export const pct = (part, whole) => (whole ? round1((part / whole) * 100) : null);

/** The step that loses the largest share, among steps enough people reached to say so. */
export function worstStep(funnel, minPeople) {
  return funnel.filter((s) => s.left !== null && s.people >= minPeople && s.left > 0)
    .sort((a, b) => b.leftPct - a.leftPct)[0]?.key ?? null;
}

async function visitTotals(match) {
  const [row] = await run([{ $match: match }, { $group: {
    _id: null,
    visits: { $sum: 1 },
    productViews: { $sum: '$views' },
    withCart: sumIf({ $gte: ['$stage', STAGE.cart] }),
    itemsCarted: { $sum: { $size: '$carted' } },
    checkouts: sumIf({ $gte: ['$stage', STAGE.checkout] }),
    payments: sumIf({ $gte: ['$stage', STAGE.payment] }),
    paid: sumIf({ $eq: ['$outcome', 'paid'] }),
    searches: { $sum: { $size: '$searches' } },
  } }]);
  const { _id, ...totals } = row ?? { visits: 0, productViews: 0, withCart: 0, itemsCarted: 0, checkouts: 0, payments: 0, paid: 0, searches: 0 };
  return totals;
}

const days = (match) => run([
  { $match: match },
  { $group: { _id: { day: '$day', person: { $ifNull: ['$visitor', '$_id'] } }, visits: { $sum: 1 }, stage: { $max: '$stage' } } },
  { $group: {
    _id: '$_id.day', visits: { $sum: '$visits' }, people: { $sum: 1 },
    carts: sumIf({ $gte: ['$stage', STAGE.cart] }), checkouts: sumIf({ $gte: ['$stage', STAGE.checkout] }), paid: sumIf({ $eq: ['$stage', STAGE.order] }),
  } },
  { $sort: { _id: 1 } },
]);

/** Pages, with how often each was the last one seen. */
const pages = (match) => run([
  { $match: match },
  { $project: { pageList: 1, exit: 1, landing: 1 } },
  { $unwind: '$pageList' },
  { $group: {
    _id: '$pageList', visits: { $sum: 1 },
    exits: sumIf({ $eq: ['$exit', '$pageList'] }), landings: sumIf({ $eq: ['$landing', '$pageList'] }),
  } },
  { $sort: { visits: -1, _id: 1 } },
  { $limit: 200 },
]);

const products = (match) => run([
  { $match: match },
  { $project: { outcome: 1, carted: 1, all: { $setUnion: ['$products', '$carted'] }, products: 1 } },
  { $unwind: '$all' },
  { $group: {
    _id: '$all',
    viewed: sumIf({ $in: ['$all', '$products'] }),
    carted: sumIf({ $in: ['$all', '$carted'] }),
    notBought: sumIf({ $and: [{ $in: ['$all', '$carted'] }, { $ne: ['$outcome', 'paid'] }] }),
  } },
  { $sort: { viewed: -1, _id: 1 } },
  { $limit: 1000 },
]);

const searches = (match) => run([
  { $match: match },
  { $unwind: '$searches' },
  { $group: {
    _id: '$searches.q', visits: { $sum: 1 }, empty: sumIf({ $eq: ['$searches.n', 0] }),
    // Searched and then opened no product at all.
    noProduct: sumIf({ $eq: [{ $size: '$products' }, 0] }),
  } },
  { $sort: { visits: -1, _id: 1 } },
  { $limit: 500 },
]);

const groups = (match, field) => run([
  { $match: match },
  { $group: { _id: { by: `$${field}`, person: { $ifNull: ['$visitor', '$_id'] } }, visits: { $sum: 1 }, stage: { $max: '$stage' } } },
  { $group: { _id: '$_id.by', visits: { $sum: '$visits' }, people: { $sum: 1 }, carts: sumIf({ $gte: ['$stage', STAGE.cart] }), paid: sumIf({ $eq: ['$stage', STAGE.order] }) } },
  { $sort: { people: -1, _id: 1 } },
]);

const problems = (match) => run([
  { $match: match },
  { $unwind: '$problems' },
  { $group: { _id: { kind: '$problems.kind', code: '$problems.code', technical: '$problems.technical' }, people: { $addToSet: { $ifNull: ['$visitor', '$_id'] } }, visits: { $sum: 1 }, last: { $max: '$end' } } },
  { $project: { visits: 1, last: 1, people: { $size: '$people' } } },
  { $sort: { people: -1, _id: 1 } },
  { $limit: 50 },
]);

/** Where visits without an order ended, and the reason as far as it is known. */
const leaving = (match) => run([
  { $match: { $and: [match, { exitArea: { $type: 'string' }, reason: { $type: 'string' } }] } },
  { $group: { _id: { area: '$exitArea', reason: '$reason' }, visits: { $sum: 1 } } },
  { $sort: { visits: -1, _id: 1 } },
]);

const routes = (match) => run([
  { $match: { $and: [match, { route: { $type: 'string', $ne: '' } }] } },
  { $group: { _id: '$route', visits: { $sum: 1 }, bought: sumIf({ $eq: ['$outcome', 'paid'] }) } },
  { $sort: { visits: -1, _id: 1 } },
  { $limit: LIST },
]);

const actions = (match) => run([
  { $match: match },
  { $unwind: '$did' },
  { $group: { _id: '$did', visits: { $sum: 1 }, bought: sumIf({ $eq: ['$outcome', 'paid'] }) } },
]);

/** One row per part of the website, with its reasons. Pure. */
export function leavingOfAreas(rows) {
  return AREAS.map((area) => {
    const reasons = rows.filter((r) => r._id.area === area).map((r) => ({ reason: r._id.reason, visits: r.visits }));
    return { area, visits: reasons.reduce((n, r) => n + r.visits, 0), reasons };
  }).filter((a) => a.visits).sort((a, b) => b.visits - a.visits);
}

const top = (rows, by, keep = () => true) => rows.filter(keep).sort((a, b) => b[by] - a[by]).slice(0, LIST);

/** @param {{ from: string, to: string, device?, source?, type?, product? }} filter */
export async function buildReport(filter) {
  const match = matchOf(filter);
  const [people, totals, series, pageRows, productRows, searchRows, devices, sources, problemRows, leavingRows, routeRows, actionRows, orders] = await Promise.all([
    personRows(match), visitTotals(match), days(match), pages(match), products(match), searches(match),
    groups(match, 'device'), groups(match, 'source'), problems(match),
    leaving(match), routes(match), actions(match),
    journeyVisitRepository.webOrders({ from: dayStart(filter.from), to: dayStart(addDays(filter.to, 1)) }),
  ]);
  const count = (rows, f = 'people') => rows.reduce((n, r) => n + r[f], 0);
  const visitors = count(people);
  const converted = count(people.filter((r) => r._id.type === VISIT_TYPE.converted));

  const exitPages = pageRows.map((p) => ({ page: p._id, visits: p.visits, exits: p.exits, landings: p.landings, exitPct: pct(p.exits, p.visits) }));
  const viewed = top(productRows, 'viewed', (p) => p.viewed > 0);
  const unbought = top(productRows, 'notBought', (p) => p.notBought > 0);
  const names = await journeyVisitRepository.productNames([...viewed, ...unbought].map((p) => p._id));
  const named = (p) => ({ id: String(p._id), ...(names.get(String(p._id)) ?? { name: 'Product no longer in the shop', slug: null }), viewed: p.viewed, carted: p.carted, notBought: p.notBought });
  const term = (s) => ({ term: s._id, visits: s.visits, empty: s.empty, noProduct: s.noProduct });

  return {
    totals: {
      ...totals,
      visitors,
      remembered: count(people, 'remembered'),
      returning: count(people, 'returning'),
      abandonedCarts: count(people.filter((r) => r._id.type >= VISIT_TYPE.cart_left && r._id.type < VISIT_TYPE.converted)),
      converted,
      conversionPct: pct(converted, visitors),
      leftForSocialLogin: count(people.filter((r) => r._id.unknown)),
    },
    orders,
    funnel: funnelOf(people),
    types: VISIT_TYPES.map((key, i) => ({ key, people: count(people.filter((r) => r._id.type === i)) })),
    leaving: leavingOfAreas(leavingRows),
    routes: routeRows.map(({ _id, ...row }) => ({ route: _id.split('>'), ...row })),
    actions: ACTIONS.map((key) => actionRows.find((r) => r._id === key)).filter(Boolean).map(({ _id, ...row }) => ({ key: _id, ...row })),
    days: series.map(({ _id, ...row }) => ({ day: _id, ...row })),
    topPages: exitPages.slice(0, LIST),
    exitPages,
    products: viewed.map(named),
    unbought: unbought.map(named),
    searches: searchRows.slice(0, LIST).map(term),
    emptySearches: top(searchRows, 'empty', (s) => s.empty > 0).map(term),
    devices: devices.map(({ _id, ...row }) => ({ key: _id, ...row })),
    sources: sources.filter((s) => SOURCES.includes(s._id)).map(({ _id, ...row }) => ({ key: _id, ...row })),
    problems: problemRows.map(({ _id, ...row }) => ({ ..._id, ...row })),
  };
}
