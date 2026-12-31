/**
 * Supplier feedback and ratings (owner, 2026-12-31): procurement judges each supplier on
 * the past orders really bought from them, and picks better ones.
 *
 * ── WHO DOES WHAT (enforced here; the UI only reflects it) ──────────────────────
 *   see ratings, entries, past orders   procurement (members and head), admin
 *   give feedback                       procurement; the admin only oversees
 *   correct it                          whoever wrote it, or the procurement head
 *   anyone else, suppliers, customers   never
 *
 * What must always hold:
 *   - one entry per supplier per order, however often it is sent (models/SupplierFeedback.js)
 *   - only a supplier this order was really bought from, and only once that is over
 *   - every number is worked out here, by one formula (utils/supplierFeedback.js ratingView)
 *   - nothing here blocks or changes an order, a payment or a supplier record
 */
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import repo from '../repositories/supplierFeedbackRepository.js';
import { STAFF_TEAMS, isProcurementHead } from '../config/staff.js';
import { and, decodeCursor, encodeCursor, isObjectId, istRange, keysetPage, plainQuery, searchClauses, searchWords } from '../utils/listQuery.js';
import { orderNumber } from '../utils/invoiceFormat.js';
import { RETURN_REASON_LABELS } from '../config/returnPolicy.js';
import {
  BANDS, CRITERIA, CRITERIA_KEYS, FeedbackError, MAX_CORRECTIONS, PROBLEMS, cleanFeedback, cleanReason,
  feedbackIdFor, lookupsFor, matchSuppliers, purchasesOf, ratingView, sameFeedback,
} from '../utils/supplierFeedback.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isAdmin = (u) => u?.role === 'admin';
const inProcurement = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.PROCUREMENT;

export const mayViewRatings = (u) => isAdmin(u) || inProcurement(u);
export const mayGiveFeedback = inProcurement;
const mayCorrect = (u, entry) => inProcurement(u) && (idOf(entry.createdBy) === idOf(u) || isProcurementHead(u));

function mustView(u) {
  if (!mayViewRatings(u)) throw fail('Supplier ratings are for procurement and the admin.', 403);
}

/** A rule's refusal becomes an ordinary 400. */
function rule(fn) {
  try { return fn(); } catch (err) {
    if (err instanceof FeedbackError) throw fail(err.message, 400);
    throw err;
  }
}

// ── Shapes ─────────────────────────────────────────────────────────────────────

const versionView = (v) => ({
  scores: CRITERIA_KEYS.map((key) => ({ key, label: CRITERIA[key], score: v.scores?.[key] ?? null })),
  score: Math.round((v.score + Number.EPSILON) * 10) / 10,
  problems: (v.problems || []).map((key) => ({ key, label: PROBLEMS[key] || key })),
  comment: v.comment || '',
  byName: v.byName || '',
  at: v.at,
  reason: v.reason || '',
});

const entryView = (e, viewer) => ({
  id: idOf(e._id),
  supplierId: idOf(e.supplier),
  supplierName: e.supplierName,
  orderId: idOf(e.order),
  orderNumber: e.orderNumber,
  orderDate: e.orderDate || null,
  items: (e.items || []).map((i) => i.name),
  ...versionView(e),
  createdAt: e.createdAt,
  rev: e.rev,
  earlier: [...(e.history || [])].reverse().map(versionView), // newest first
  can: { correct: mayCorrect(viewer, e) },
});

/** The words the forms show, so no screen keeps its own copy. */
export const options = () => ({
  criteria: CRITERIA_KEYS.map((key) => ({ key, label: CRITERIA[key] })),
  problems: Object.entries(PROBLEMS).map(([key, label]) => ({ key, label })),
});

// ── Ratings ────────────────────────────────────────────────────────────────────

/**
 * The rating beside a supplier's name wherever procurement picks one: Map id → rating.
 * Null for a viewer who may not see ratings, and when it cannot be read: a rating is a
 * help, and must never stop someone paying or choosing a supplier.
 */
export async function ratingsBeside(viewer, supplierIds) {
  if (!mayViewRatings(viewer)) return null;
  try {
    const totals = await repo.totals(supplierIds);
    return new Map(supplierIds.map((id) => [idOf(id), ratingView(totals.get(idOf(id)))]));
  } catch (err) {
    console.error('[SupplierFeedback] ratings not read (list shown without them):', err.message);
    return null;
  }
}

const SUPPLIER_CAP = 2000;
const SUPPLIER_PAGE = 50;
// A supplier with one 5-star order must not outrank a proven one: enough ratings first, none last.
const trust = (r) => (r.band === 'none' ? 2 : r.band === 'few' ? 1 : 0);
const RATING_SORTS = {
  best: (r) => [trust(r), -(r.overall ?? 0), -r.count],
  worst: (r) => [trust(r), r.overall ?? 0, -r.count],
  most: (r) => [-r.count],
  name: () => [],
};
const compare = (a, b) => {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
};
const readKey = (cursor, sort) => {
  try {
    const [name, ...key] = JSON.parse(Buffer.from(String(cursor), 'base64url').toString());
    return name === sort && key.length === RATING_SORTS[sort]({ count: 0 }).length + 1 ? key : null;
  } catch { return null; }
};

/**
 * Every supplier with its rating. A rating is worked out, not stored, so the sort is done
 * here over the whole directory (a few dozen suppliers; capped), then paged by a cursor
 * on the sort key.
 */
export async function listSuppliers(actor, params = {}) {
  mustView(actor);
  const f = plainQuery(params);
  const sort = RATING_SORTS[f.sort] ? f.sort : 'best';
  const active = f.status === 'all' ? null : f.status !== 'inactive';
  const query = and(active == null ? null : { active }, searchClauses(searchWords(f.q), ['nameKey']));
  const [found, totals] = await Promise.all([repo.suppliers(query, SUPPLIER_CAP + 1), repo.totals()]);
  const rows = found.slice(0, SUPPLIER_CAP).map((s) => {
    const rating = ratingView(totals.get(idOf(s._id)));
    return { id: idOf(s._id), name: s.name, active: s.active !== false, rating, key: [...RATING_SORTS[sort](rating), s.nameKey] };
  });
  const counts = Object.fromEntries(Object.keys(BANDS).map((b) => [b, rows.filter((r) => r.rating.band === b).length]));
  const after = f.after ? readKey(f.after, sort) : null;
  const matching = rows.filter((r) => !BANDS[f.rating] || r.rating.band === f.rating).sort((a, b) => compare(a.key, b.key));
  const rest = after ? matching.filter((r) => compare(r.key, after) > 0) : matching;
  const page = rest.slice(0, SUPPLIER_PAGE);
  return {
    suppliers: page.map(({ key: _key, ...r }) => r),
    nextAfter: rest.length > SUPPLIER_PAGE ? Buffer.from(JSON.stringify([sort, ...page[page.length - 1].key])).toString('base64url') : null,
    sort,
    summary: { count: matching.length, capped: found.length > SUPPLIER_CAP, bands: Object.entries(BANDS).map(([key, label]) => ({ key, label, count: counts[key] })) },
    can: { give: mayGiveFeedback(actor) },
  };
}

const ENTRY_SORT = { newest: { field: 'createdAt', dir: -1, type: 'date' } };
const ENTRY_PAGE = 20;

/** One supplier: the rating, and every entry behind it, newest first. */
export async function getSupplier(actor, supplierId, params = {}) {
  mustView(actor);
  const [supplier] = isObjectId(String(supplierId)) ? await repo.findSaved({ ids: [supplierId], nameKeys: [] }) : [];
  if (!supplier) throw fail('Supplier not found.', 404);
  const f = plainQuery(params);
  const [totals, page] = await Promise.all([
    repo.totals([supplier._id]),
    keysetPage({ query: { supplier: supplier._id }, sorts: ENTRY_SORT, sortName: 'newest', cursor: f.after, pageSize: ENTRY_PAGE, find: repo.page }),
  ]);
  return {
    supplier: { id: idOf(supplier._id), name: supplier.name, active: supplier.active !== false, rating: ratingView(totals.get(idOf(supplier._id))) },
    entries: page.items.map((e) => entryView(e, actor)),
    nextAfter: page.nextCursor,
    options: options(),
  };
}

// ── Past orders ────────────────────────────────────────────────────────────────

/** Orders with their suppliers and what has been rated. One read each for the whole batch. */
async function withSuppliers(orders) {
  const ids = orders.map((o) => o._id);
  const [payments, entries] = await Promise.all([repo.paymentsFor(ids), repo.forOrders(ids)]);
  const purchases = new Map(orders.map((o) => [idOf(o._id), purchasesOf(o, payments.filter((p) => idOf(p.order) === idOf(o._id)))]));
  const saved = await repo.findSaved(lookupsFor([...purchases.values()].flat()));
  return orders.map((o) => {
    const { suppliers, unlinked } = matchSuppliers(purchases.get(idOf(o._id)), saved);
    return {
      id: idOf(o._id),
      orderNumber: orderNumber(o),
      date: o.listDate || o.paidAt || o.createdAt,
      status: o.status,
      suppliers: suppliers.map((s) => {
        const e = entries.find((x) => idOf(x.order) === idOf(o._id) && idOf(x.supplier) === s.supplierId);
        return { ...s, feedback: e ? { id: idOf(e._id), score: Math.round((e.score + Number.EPSILON) * 10) / 10, byName: e.byName, at: e.at } : null };
      }),
      unlinked,
    };
  });
}

const waiting = (s) => s.ready && !s.feedback;
const VIEWS = {
  waiting: (o, supplierId) => o.suppliers.some((s) => waiting(s) && (!supplierId || s.supplierId === supplierId)),
  done: (o, supplierId) => o.suppliers.some((s) => s.feedback && (!supplierId || s.supplierId === supplierId)),
  unlinked: (o) => o.unlinked.length > 0,
  all: (o, supplierId) => (supplierId ? o.suppliers.some((s) => s.supplierId === supplierId) : o.suppliers.length + o.unlinked.length > 0),
};
const ORDER_SORT = { newest: { field: 'listDate', dir: -1, type: 'date', fallback: ['paidAt'] } };
const ORDER_PAGE = 20;
const SCAN_BATCH = 50;
const MAX_SCAN = 500;

/** "#4F2A9C1B" → that order; null when it is not an order number. */
function numberClause(q) {
  const term = String(q || '').trim().replace(/^#+/, '').replace(/\s+/g, '');
  if (!term) return null;
  if (isObjectId(term)) return { _id: term };
  const or = [];
  if (/^\d{1,9}$/.test(term)) or.push({ wpId: Number(term) });
  if (/^[a-f0-9]{4,24}$/i.test(term)) or.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${term}$`, options: 'i' } } });
  if (!or.length) throw fail('Type the order number, for example 4F2A9C1B.', 400);
  return { $or: or };
}

/**
 * Past orders, newest first: `view` waiting (default) | done | unlinked | all, `supplier`,
 * `q` an order number, `from` / `to`. Whether an order is waiting is worked out from the
 * order itself, so pages are filled by walking the orders, at most MAX_SCAN per request;
 * `nextAfter` carries on from there even when a page came back short.
 */
export async function listOrders(actor, params = {}) {
  mustView(actor);
  const f = plainQuery(params);
  const view = Object.hasOwn(VIEWS, f.view || '') ? f.view : 'waiting';
  const supplierId = isObjectId(f.supplier) ? f.supplier.toLowerCase() : null;
  const range = istRange(f.from, f.to);
  const query = and(range ? { listDate: range } : null, numberClause(f.q));
  const sort = ORDER_SORT.newest;
  const orders = [];
  let cursor = decodeCursor('newest', sort, f.after) ? f.after : null;
  for (let scanned = 0; ;) {
    const page = await keysetPage({ query, sorts: ORDER_SORT, sortName: 'newest', cursor, pageSize: SCAN_BATCH, find: repo.ordersPage });
    const rows = await withSuppliers(page.items);
    for (let i = 0; i < rows.length; i += 1) {
      if (!VIEWS[view](rows[i], supplierId)) continue;
      orders.push(rows[i]);
      if (orders.length === ORDER_PAGE) {
        const more = i < rows.length - 1 || page.nextCursor;
        return { orders, view, nextAfter: more ? encodeCursor('newest', sort, page.items[i]) : null, can: { give: mayGiveFeedback(actor) } };
      }
    }
    scanned += rows.length;
    cursor = page.nextCursor;
    if (!cursor || scanned >= MAX_SCAN) return { orders, view, nextAfter: cursor, can: { give: mayGiveFeedback(actor) } };
  }
}

async function loadOrder(orderId) {
  const order = isObjectId(String(orderId)) ? await repo.findOrder(orderId) : null;
  if (!order) throw fail('Order not found.', 404);
  return { order, row: (await withSuppliers([order]))[0] };
}

/** One past order with its suppliers, their full feedback, and any returns the customer raised. */
export async function getOrder(actor, orderId) {
  mustView(actor);
  const { order, row } = await loadOrder(orderId);
  const [returns, entries] = await Promise.all([
    repo.returnsFor(order._id),
    Promise.all(row.suppliers.filter((s) => s.feedback).map((s) => repo.findById(s.feedback.id))),
  ]);
  const reasons = (item) => [...new Set(returns.flatMap((r) => r.items || [])
    .filter((i) => idOf(i.orderItemId) === item.itemId).map((i) => RETURN_REASON_LABELS[i.reason] || i.reason))];
  return {
    order: {
      ...row,
      suppliers: row.suppliers.map((s) => {
        const entry = entries.find((e) => e && idOf(e.supplier) === s.supplierId);
        return {
          ...s,
          items: s.items.map((i) => ({ ...i, returnReasons: reasons(i) })),
          feedback: entry ? entryView(entry, actor) : null,
          can: { give: mayGiveFeedback(actor) && waiting(s) },
        };
      }),
    },
    options: options(),
  };
}

// ── Writing ────────────────────────────────────────────────────────────────────

const already = (e) => fail(`${e.byName || 'Someone'} already gave feedback for ${e.supplierName} on this order. Refresh to see it. To change it, correct that entry.`, 409);

/** Returns { entry, created }. Sending the same thing again gives the saved entry back. */
export async function give(actor, orderId, supplierId, input = {}, req) {
  if (!mayGiveFeedback(actor)) throw fail('Only procurement gives supplier feedback.', 403);
  const clean = rule(() => cleanFeedback(input));
  const { order, row } = await loadOrder(orderId);
  const supplier = row.suppliers.find((s) => s.supplierId === String(supplierId).toLowerCase());
  if (!supplier) throw fail('We did not buy from that supplier on this order.', 409);
  if (!supplier.ready) throw fail('This order is not finished yet. Give feedback once it is delivered, returned or cancelled.', 409);

  const _id = feedbackIdFor(supplier.supplierId, order._id);
  const now = new Date();
  try {
    const saved = await repo.create({
      _id, supplier: supplier.supplierId, order: order._id, supplierName: supplier.name, orderNumber: row.orderNumber, orderDate: row.date,
      items: supplier.items.map((i) => ({ itemId: i.itemId, name: [i.name, i.what].filter(Boolean).join(': ') })),
      ...clean, by: actor._id, byName: actor.name || '', at: now, createdBy: actor._id,
    });
    auditLogger.logAction(req, 'CREATE', 'SupplierFeedback', _id, { supplier: supplier.name, order: row.orderNumber, score: saved.score });
    return { entry: entryView(saved, actor), created: true };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await repo.findById(_id);
    if (!existing) throw err;
    if (idOf(existing.by) === idOf(actor) && sameFeedback(existing, clean)) return { entry: entryView(existing, actor), created: false };
    throw already(existing);
  }
}

/** Correct an entry. The version it replaces is kept with its author and time. */
export async function correct(actor, entryId, input = {}, req) {
  if (!mayGiveFeedback(actor)) throw fail('Only procurement corrects supplier feedback.', 403);
  const before = isObjectId(String(entryId)) ? await repo.findById(entryId) : null;
  if (!before) throw fail('That feedback was not found.', 404);
  if (!mayCorrect(actor, before)) throw fail('Only the person who wrote this feedback, or the procurement head, can correct it.', 403);
  const clean = rule(() => cleanFeedback(input));
  if (sameFeedback(before, clean)) {
    // A retry of a correction already saved, or nothing changed: no new version.
    return entryView(before, actor);
  }
  const reason = rule(() => cleanReason(input.reason));
  const stale = fail('Someone else has just corrected this feedback. Refresh to see it, then try again.', 409);
  if (Number(input.rev) !== before.rev) throw stale;
  if ((before.history || []).length >= MAX_CORRECTIONS) throw fail('This feedback has been corrected too many times to change again.', 409);
  const { scores, score, problems, comment, by, byName, at } = before;
  const saved = await repo.correct(before._id, before.rev,
    { ...clean, reason, by: actor._id, byName: actor.name || '', at: new Date() },
    { scores, score, problems, comment, by, byName, at, reason: before.reason || '' });
  if (!saved) throw stale;
  auditLogger.logAction(req, 'UPDATE', 'SupplierFeedback', before._id, {
    supplier: before.supplierName, order: before.orderNumber, from: before.score, to: saved.score, reason,
  });
  return entryView(saved, actor);
}
