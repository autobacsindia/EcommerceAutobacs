/**
 * Supplier feedback — the rules, in one place (services/supplierFeedbackService.js does
 * the reading and writing). Pure functions: no I/O.
 *
 *   • what is rated, and what a valid entry is                → cleanFeedback
 *   • what one entry scores                                   → scoreOf
 *   • what a supplier's overall rating is, on EVERY screen    → ratingView
 *   • which suppliers an order was really bought from         → purchasesOf, matchSuppliers
 */
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { STAGE, workflowView } from './teamWorkflow.js';
import { PART_STATUS, nameKeyOf, partForRequest, partsOf, reasonText } from './supplierParts.js';
import { isSupersededFor } from './productChange.js';

export const CRITERIA = Object.freeze({
  quality: 'Product quality',
  accuracy: 'Delivery accuracy',
  packaging: 'Packaging',
  delivery: 'Delivery time',
  service: 'Overall service',
});
export const CRITERIA_KEYS = Object.freeze(Object.keys(CRITERIA));

export const PROBLEMS = Object.freeze({
  damaged: 'Damaged product',
  wrong_product: 'Wrong product',
  not_as_required: 'Did not meet our requirement',
  missing_items: 'Something was missing',
  late: 'Delivered late',
});
export const PROBLEM_KEYS = Object.freeze(Object.keys(PROBLEMS));

export const COMMENT_MAX = 1000;
export const REASON_MAX = 300;
/** Corrections are never dropped, so the list of them has to end somewhere. */
export const MAX_CORRECTIONS = 50;
/** Fewer ratings than this is not a track record: no good / poor label. */
export const MIN_RATINGS = 3;
/** An entry scoring under this counts as a bad order. */
export const LOW_SCORE = 3;

export class FeedbackError extends Error {}

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** The one _id an entry for this supplier on this order can have. */
export const feedbackIdFor = (supplierId, orderId) => new mongoose.Types.ObjectId(
  createHash('sha256').update(`supplier-feedback:${idOf(supplierId)}:${idOf(orderId)}`.toLowerCase()).digest('hex').slice(0, 24)
);

// Control characters out, line breaks kept.
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const clean = (v) => (typeof v === 'string' ? v : '').normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();

/** The average of the scores given. "Can't say" (null) is left out, never counted as zero. */
export function scoreOf(scores) {
  const given = CRITERIA_KEYS.map((k) => scores?.[k]).filter((n) => Number.isFinite(n));
  return given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;
}

/** What was typed, checked. Any total or average the client sends is ignored. */
export function cleanFeedback(input = {}) {
  const raw = input.scores && typeof input.scores === 'object' ? input.scores : {};
  const scores = {};
  for (const k of CRITERIA_KEYS) {
    const v = raw[k];
    if (v == null) scores[k] = null;
    else if (Number.isInteger(v) && v >= 1 && v <= 5) scores[k] = v;
    else throw new FeedbackError(`${CRITERIA[k]}: choose 1 to 5 stars, or "Can't say".`);
  }
  const score = scoreOf(scores);
  if (score == null) throw new FeedbackError('Rate at least one thing.');

  if (input.problems != null && !Array.isArray(input.problems)) throw new FeedbackError('Choose the problems from the list.');
  const asked = input.problems || [];
  if (asked.some((p) => !PROBLEM_KEYS.includes(p))) throw new FeedbackError('Choose the problems from the list.');
  const problems = PROBLEM_KEYS.filter((p) => asked.includes(p));

  const comment = clean(input.comment);
  if (comment.length > COMMENT_MAX) throw new FeedbackError(`The comment is too long (${COMMENT_MAX} characters at most).`);
  const low = CRITERIA_KEYS.some((k) => scores[k] != null && scores[k] <= 2);
  if ((low || problems.length) && comment.length < 3) {
    throw new FeedbackError('Write what went wrong. A low score or a problem needs a comment.');
  }
  return { scores, score, problems, comment };
}

export function cleanReason(v) {
  const reason = clean(v).replace(/\s+/g, ' ');
  if (reason.length < 3) throw new FeedbackError('Say why you are correcting it.');
  if (reason.length > REASON_MAX) throw new FeedbackError(`The reason is too long (${REASON_MAX} characters at most).`);
  return reason;
}

export const sameFeedback = (a, b) => CRITERIA_KEYS.every((k) => (a.scores?.[k] ?? null) === (b.scores?.[k] ?? null))
  && (a.comment || '') === (b.comment || '')
  && [...(a.problems || [])].sort().join() === [...(b.problems || [])].sort().join();

// ── The overall rating ────────────────────────────────────────────────────────

export const BANDS = Object.freeze({
  good: 'Consistently good',
  mixed: 'Mixed',
  poor: 'Often poor',
  few: 'Too few ratings to judge',
  none: 'No ratings yet',
});

const oneDecimal = (n) => Math.round((n + Number.EPSILON) * 10) / 10;

/** Judged on the number people see, so the label and the stars can never disagree. */
function bandOf(count, overall, lowCount) {
  if (!count) return 'none';
  if (count < MIN_RATINGS) return 'few';
  if (overall < 3 || lowCount / count >= 0.5) return 'poor';
  if (overall >= 4 && lowCount / count <= 0.2) return 'good';
  return 'mixed';
}

/** One supplier's rating from the totals of its entries (supplierFeedbackRepository.totals); null: none yet. */
export function ratingView(t) {
  const count = t?.count || 0;
  const overall = count ? oneDecimal(t.scoreSum / count) : null;
  const band = bandOf(count, overall, t?.lowCount || 0);
  return {
    count,
    overall, // null, never 0, when nobody has rated them
    band,
    bandLabel: BANDS[band],
    lowCount: t?.lowCount || 0,
    problemOrders: t?.problemOrders || 0,
    lastAt: t?.lastAt || null,
    criteria: CRITERIA_KEYS.map((key) => {
      const c = t?.criteria?.[key];
      return { key, label: CRITERIA[key], average: c?.count ? oneDecimal(c.sum / c.count) : null, count: c?.count || 0 };
    }),
  };
}

// ── Who an order was bought from ──────────────────────────────────────────────

const ENDED = new Set([STAGE.DELIVERED, STAGE.RETURNED, STAGE.CANCELLED]);
const ARRIVED = new Set([STAGE.SHIPPED, STAGE.DELIVERED, STAGE.RETURNED]);
const OUTCOME = Object.freeze({ [STAGE.DELIVERED]: 'Delivered', [STAGE.RETURNED]: 'Returned by the customer', [STAGE.CANCELLED]: 'Cancelled after we ordered it' });

/**
 * Every purchase on an order: what was bought, and who from, as the order and its supplier
 * payments recorded it at the time. A supplier only counts once we really bought from them
 * (paid, or their goods left); a name typed and then changed before that is not a purchase.
 *
 * `ready`: it is over (delivered, returned, cancelled, or the supplier was changed), so it
 * can be judged. Each has the supplier ids saved on its payments, and the names to fall
 * back on: orders and payments from before the supplier list was linked carry only a name.
 */
export function purchasesOf(order, requests = []) {
  const view = workflowView(order);
  if (!view) return [];
  const names = new Map((order.items || []).map((i) => [idOf(i._id), [i.name, i.variantLabel].filter(Boolean).join(' - ')]));
  const paid = requests.filter((r) => r.kind === 'supplier' && r.status === 'paid');
  const out = [];
  for (const line of view.lines) {
    const itemId = idOf(line.itemId);
    const forItem = paid.filter((r) => (r.itemIds || []).some((id) => idOf(id) === itemId));
    const parts = partsOf(line);
    const used = new Set();
    const ended = ENDED.has(line.stage);
    const add = (payments, fields) => out.push({
      itemId,
      name: names.get(itemId) || 'Item',
      what: '',
      supplierIds: [...new Set(payments.map((r) => idOf(r.supplier)).filter(Boolean))],
      payeeNames: [...new Set(payments.filter((r) => !r.supplier).map((r) => r.payee?.name).filter(Boolean))],
      supplierName: '',
      ...fields,
    });
    for (const part of parts) {
      if (part.status === PART_STATUS.REMOVED) continue;
      const payments = forItem.filter((r) => !isSupersededFor(order, r, itemId) && partForRequest(parts, r) === part);
      payments.forEach((r) => used.add(r));
      const active = part.status === PART_STATUS.ACTIVE;
      const theirsLeft = active && line.stock !== 'own_stock' && ARRIVED.has(line.stage);
      if (!payments.length && !part.orderedAt && !theirsLeft) continue;
      add(payments, {
        what: part.what || '',
        supplierName: part.supplierName || '',
        ready: ended || !active,
        outcome: active ? OUTCOME[line.stage] || line.stageLabel : ['We changed the supplier', reasonText(part)].filter(Boolean).join(': '),
      });
    }
    // Paid, but the item has since become another product or our own stock: still bought from them.
    for (const r of forItem) {
      if (used.has(r)) continue;
      const changed = isSupersededFor(order, r, itemId);
      add([r], { ready: ended || changed, outcome: changed ? 'The product on the order was changed' : OUTCOME[line.stage] || line.stageLabel });
    }
  }
  return out;
}

/** The supplier ids and name keys to look up for these purchases. */
export const lookupsFor = (purchases) => ({
  ids: [...new Set(purchases.flatMap((p) => p.supplierIds))],
  nameKeys: [...new Set(purchases.flatMap((p) => [...p.payeeNames, p.supplierName]).map(nameKeyOf).filter(Boolean))],
});

/**
 * Purchases grouped by SAVED supplier. The supplier picked on the payment wins (it survives
 * a rename), then the payment's payee name, then the name typed on the order. A name that is
 * in nobody's saved list, or a supplier that no longer exists, goes to `unlinked`: it is
 * shown, but cannot be rated until procurement saves that supplier.
 */
export function matchSuppliers(purchases, saved) {
  const byId = new Map(saved.map((s) => [idOf(s._id), s]));
  const byName = new Map(saved.map((s) => [s.nameKey, s]));
  const suppliers = new Map();
  const unlinked = new Map();
  for (const p of purchases) {
    const found = new Map();
    for (const id of p.supplierIds) if (byId.has(id)) found.set(id, byId.get(id));
    for (const name of p.payeeNames) { const s = byName.get(nameKeyOf(name)); if (s) found.set(idOf(s._id), s); }
    if (!found.size) { const s = byName.get(nameKeyOf(p.supplierName)); if (s) found.set(idOf(s._id), s); }
    const item = { itemId: p.itemId, name: p.name, what: p.what, outcome: p.outcome, ready: p.ready };
    if (found.size) {
      for (const [id, s] of found) {
        const row = suppliers.get(id) || { supplierId: id, name: s.name, ready: false, items: [] };
        row.items.push(item);
        row.ready = row.ready || p.ready;
        suppliers.set(id, row);
      }
    } else {
      const name = p.supplierName || p.payeeNames[0] || 'Supplier not recorded';
      const key = nameKeyOf(name);
      const row = unlinked.get(key) || { name, items: [] };
      row.items.push(item);
      unlinked.set(key, row);
    }
  }
  return { suppliers: [...suppliers.values()], unlinked: [...unlinked.values()] };
}
