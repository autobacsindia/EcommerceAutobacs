/**
 * A supplier's own stock counts and their history (the inventory side of the
 * Autobacs Partner app).
 *
 * SUPPLIER-SIDE ONLY. Nothing here changes Product.stock, the in/low/out the
 * storefront shows, or anything a customer sees. The supplier still sets in/low/out
 * themselves (listings.setAvailability). Owner, 2026-11-29: making quantity drive
 * the storefront automatically is the owner's call, not built.
 *
 * Every change goes through one transaction (repositories/supplierStockRepository.js)
 * that updates the count and writes its history row together, and is idempotent on
 * the app's `key`.
 */
import stockRepo, { StockMoveRefused } from '../../repositories/supplierStockRepository.js';
import { LISTING_STATUS as L } from '../../repositories/supplierListingRepository.js';
import { MAX_STOCK_QTY, STOCK_IN_REASONS, STOCK_OUT_REASONS } from '../../config/supplierPortal.js';
import { toSupplierStockMoveView } from '../../utils/supplierPortalView.js';
import { fail, notFound } from './errors.js';
import { int, onlyKeys, oneOf, str } from './validate.js';
import { viewsOf } from './listings.js';

// A withdrawn product is finished; everything else is the supplier's stock.
export const STOCKABLE = Object.freeze([L.DRAFT, L.SUBMITTED, L.CHANGES_REQUESTED, L.LIVE, L.REJECTED]);
export const MOVES_PAGE_MAX = 50;
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

/**
 * body: { type: 'in'|'out'|'count', qty, reason?, note?, variantId?, key? }
 *   in    + qty  (reason received | returned | adjust; default received)
 *   out   − qty  (reason sold | damaged | adjust; default sold) — never below 0
 *   count = qty  ("I counted: there are N"), recorded as the difference
 */
export function parseMove(body) {
  onlyKeys(body, ['type', 'qty', 'reason', 'note', 'variantId', 'key']);
  const type = oneOf(body.type, 'Type', ['in', 'out', 'count']);
  const qty = int(body.qty, type === 'count' ? 'Count' : 'Quantity', { min: type === 'count' ? 0 : 1, max: MAX_STOCK_QTY });
  let reason = 'count';
  if (type === 'in') reason = body.reason === undefined ? 'received' : oneOf(body.reason, 'Reason', STOCK_IN_REASONS);
  if (type === 'out') reason = body.reason === undefined ? 'sold' : oneOf(body.reason, 'Reason', STOCK_OUT_REASONS);
  if (type === 'count' && body.reason !== undefined) oneOf(body.reason, 'Reason', ['count']);
  const note = body.note === undefined ? '' : str(body.note, 'Note', { max: 200 });
  if (body.variantId !== undefined && body.variantId !== null && !isId(body.variantId)) throw notFound();
  if (body.key !== undefined && (typeof body.key !== 'string' || !KEY_RE.test(body.key))) {
    throw fail(400, 'INVALID_FIELD', 'key must be 8 to 64 letters, digits, - or _.', { field: 'key' });
  }
  return { type, qty, reason, note, variantId: body.variantId || null, key: body.key || null };
}

const RANK = { ok: 0, low: 1, out: 2 };
const levelOf = (qty, lowAt) => (qty <= 0 ? 'out' : lowAt > 0 && qty <= lowAt ? 'low' : 'ok');

/**
 * 'low' / 'out' when this move makes things WORSE (ok → low, ok/low → out), so
 * the Updates feed says it once per crossing. Untracked counts as ok before.
 */
export function alertFor(before, after, lowAt, tracked) {
  const from = tracked ? levelOf(before, lowAt) : 'ok';
  const to = levelOf(after, lowAt);
  return RANK[to] > RANK[from] ? to : null;
}

export async function move(ownerId, listingId, body) {
  if (!isId(listingId)) throw notFound();
  const m = parseMove(body);
  let out;
  try {
    out = await stockRepo.applyMove(ownerId, listingId, { key: m.key, statuses: STOCKABLE }, (listing) => {
      const variants = listing.variants || [];
      let current = listing.qty || 0;
      let variantName = '';
      if (variants.length) {
        if (!m.variantId) throw new StockMoveRefused('VARIANT_REQUIRED');
        const v = variants.find((x) => String(x._id) === String(m.variantId));
        if (!v) throw new StockMoveRefused('NOT_FOUND');
        current = v.qty || 0;
        variantName = v.name;
      } else if (m.variantId) {
        throw new StockMoveRefused('NOT_FOUND');
      }
      const delta = m.type === 'in' ? m.qty : m.type === 'out' ? -m.qty : m.qty - current;
      if (m.type === 'out' && m.qty > current) throw new StockMoveRefused('NOT_ENOUGH', { have: current });
      const total = variants.length ? variants.reduce((n, v) => n + (v.qty || 0), 0) : (listing.qty || 0);
      const alert = alertFor(total, total + delta, listing.lowStockAt || 0, listing.trackStock === true);
      return { variantId: variants.length ? m.variantId : null, variantName, delta, reason: m.reason, note: m.note, alert };
    });
  } catch (err) {
    if (!(err instanceof StockMoveRefused)) throw err;
    switch (err.code) {
      case 'NOT_FOUND': throw notFound();
      case 'LOCKED': throw fail(409, 'LISTING_LOCKED', 'This product was withdrawn. Its stock can no longer be changed.', err.extra);
      case 'NOT_ENOUGH': throw fail(409, 'NOT_ENOUGH_STOCK', `Only ${err.extra.have} in stock. Use "Count" if the number is wrong.`, err.extra);
      case 'VARIANT_REQUIRED': throw fail(400, 'INVALID_FIELD', 'Choose which variant.', { field: 'variantId' });
      case 'KEY_REUSED': throw fail(409, 'KEY_REUSED', 'That change was already used for another product. Please try again.');
      default: throw fail(409, 'BUSY', 'Stock is being changed elsewhere. Please try again.');
    }
  }
  const [listing] = await viewsOf([out.listing]);
  return { listing, move: toSupplierStockMoveView(out.move), replayed: out.replayed };
}

const encode = (row) => Buffer.from(JSON.stringify({ c: new Date(row.createdAt).toISOString(), i: String(row._id) })).toString('base64url');
function decode(cursor) {
  if (!cursor) return null;
  try {
    const { c, i } = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    const createdAt = new Date(c);
    if (Number.isNaN(createdAt.getTime()) || !isId(i)) throw new Error('bad');
    return { createdAt, id: i };
  } catch {
    throw fail(400, 'BAD_CURSOR', 'That page link is not valid. Reload the list.');
  }
}

/** History, newest first. `listingId` null = every product. */
export async function moves(ownerId, { listingId = null, cursor, limit } = {}) {
  if (listingId !== null && !isId(listingId)) throw notFound();
  let size = 20;
  if (limit !== undefined && limit !== '') {
    size = Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > MOVES_PAGE_MAX) throw fail(400, 'INVALID_FIELD', `limit must be 1 to ${MOVES_PAGE_MAX}.`, { field: 'limit' });
  }
  const rows = await stockRepo.pageMoves(ownerId, { listingId, after: decode(cursor), limit: size + 1 });
  const page = rows.slice(0, size);
  return { items: page.map(toSupplierStockMoveView), nextCursor: rows.length > size ? encode(page[page.length - 1]) : null };
}
