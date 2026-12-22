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
import takeRepo from '../../repositories/supplierStockTakeRepository.js';
import { LISTING_STATUS as L } from '../../repositories/supplierListingRepository.js';
import { MAX_STOCK_QTY, SERIALS_PER_MOVE_MAX, STOCK_IN_REASONS, STOCK_OUT_REASONS } from '../../config/supplierPortal.js';
import { toSupplierStockMoveView } from '../../utils/supplierPortalView.js';
import { fail, notFound } from './errors.js';
import { int, onlyKeys, oneOf, str } from './validate.js';
import { viewsOf } from './listings.js';
import accounts from '../../repositories/supplierAccountRepository.js';
import { resolveGodown } from './godowns.js';
import { qtyAt, shift } from './godownStock.js';
import { describe, newUnitCodes, normalizeSerials, planSerials } from './serials.js';

// A withdrawn product is finished; everything else is the supplier's stock.
export const STOCKABLE = Object.freeze([L.DRAFT, L.SUBMITTED, L.CHANGES_REQUESTED, L.LIVE, L.REJECTED]);
export const MOVES_PAGE_MAX = 50;
const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

/**
 * body: { type: 'in'|'out'|'count'|'transfer', qty, reason?, note?, variantId?, key?,
 *         godown?, toGodown?, serials?, makeCodes?, take? }
 *   in       + qty at `godown` (reason received | returned | adjust; default received)
 *   out      − qty at `godown` (reason sold | damaged | adjust; default sold) — never below 0
 *   count    = qty at `godown` ("I counted: there are N here"), recorded as the difference
 *   transfer   qty from `godown` to `toGodown`; the total does not change
 * godown / toGodown: 'main' (default) or a godown id.
 * serials: required on a serial-tracked product (its length is the qty), refused otherwise.
 * makeCodes: true on a "received" move instead of `serials`: the server gives each of
 *   the `qty` units a new code. Needs `key`, so a retry returns the SAME codes.
 * take: a count made in an open stock take of the same godown (stockTakes.js).
 */
export function parseMove(body) {
  onlyKeys(body, ['type', 'qty', 'reason', 'note', 'variantId', 'key', 'godown', 'toGodown', 'serials', 'makeCodes', 'take']);
  const type = oneOf(body.type, 'Type', ['in', 'out', 'count', 'transfer']);
  const serials = body.serials === undefined ? null : normalizeSerials(body.serials);
  const qtyValue = body.qty === undefined && serials ? serials.length : body.qty;
  const qty = int(qtyValue, type === 'count' ? 'Count' : 'Quantity', { min: type === 'count' ? 0 : 1, max: MAX_STOCK_QTY });
  if (serials && serials.length !== qty) {
    throw fail(400, 'SERIAL_COUNT', `${qty} ${qty === 1 ? 'unit needs' : 'units need'} ${qty} serial number${qty === 1 ? '' : 's'}; ${serials.length} given.`, { field: 'serials' });
  }
  let reason = 'count';
  if (type === 'in') reason = body.reason === undefined ? 'received' : oneOf(body.reason, 'Reason', STOCK_IN_REASONS);
  if (type === 'out') reason = body.reason === undefined ? 'sold' : oneOf(body.reason, 'Reason', STOCK_OUT_REASONS);
  if (type === 'count' && body.reason !== undefined) oneOf(body.reason, 'Reason', ['count']);
  if (type === 'transfer') {
    if (body.reason !== undefined) oneOf(body.reason, 'Reason', ['transfer']);
    reason = 'transfer';
    if (body.toGodown === undefined) throw fail(400, 'INVALID_FIELD', 'Choose the godown to move it to.', { field: 'toGodown' });
  } else if (body.toGodown !== undefined) {
    throw fail(400, 'UNKNOWN_FIELDS', 'toGodown is only for moving stock between godowns.', { fields: ['toGodown'] });
  }
  const note = body.note === undefined ? '' : str(body.note, 'Note', { max: 200 });
  if (body.variantId !== undefined && body.variantId !== null && !isId(body.variantId)) throw notFound();
  if (body.makeCodes !== undefined && typeof body.makeCodes !== 'boolean') throw fail(400, 'INVALID_FIELD', 'makeCodes must be true or false.', { field: 'makeCodes' });
  const makeCodes = body.makeCodes === true;
  if (makeCodes) {
    if (reason !== 'received') throw fail(400, 'INVALID_FIELD', 'Unit codes are made only when stock is received.', { field: 'makeCodes' });
    if (serials) throw fail(400, 'INVALID_FIELD', 'Send serial numbers or ask for new codes, not both.', { field: 'makeCodes' });
    if (qty > SERIALS_PER_MOVE_MAX) throw fail(400, 'INVALID_FIELD', `Up to ${SERIALS_PER_MOVE_MAX} units at a time.`, { field: 'qty' });
    if (!body.key) throw fail(400, 'INVALID_FIELD', 'key is required when asking for new codes.', { field: 'key' });
  }
  if (body.take !== undefined && body.take !== null) {
    if (type !== 'count') throw fail(400, 'INVALID_FIELD', 'Only a count can be part of a stock take.', { field: 'take' });
    if (!isId(body.take)) throw notFound();
  }
  if (body.key !== undefined && (typeof body.key !== 'string' || !KEY_RE.test(body.key))) {
    throw fail(400, 'INVALID_FIELD', 'key must be 8 to 64 letters, digits, - or _.', { field: 'key' });
  }
  return {
    type, qty, reason, note, variantId: body.variantId || null, key: body.key || null,
    godown: body.godown ?? null, toGodown: body.toGodown ?? null, serials, makeCodes, take: body.take || null,
  };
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
  const acct = await accounts.findById(ownerId);
  if (!acct) throw notFound();
  // Stock may leave a closed godown (its last units); nothing new goes into one.
  const godown = resolveGodown(acct, m.godown, { label: 'godown', allowClosed: m.type === 'out' || m.type === 'transfer' });
  const toGodown = m.type === 'transfer' ? resolveGodown(acct, m.toGodown, { label: 'toGodown' }) : null;
  if (m.type === 'transfer' && String(godown) === String(toGodown)) {
    throw fail(400, 'SAME_GODOWN', 'Choose two different godowns.', { field: 'toGodown' });
  }
  let out;
  try {
    out = await stockRepo.applyMove(ownerId, listingId, { key: m.key, statuses: STOCKABLE }, async (listing, session) => {
      const variants = listing.variants || [];
      let variantName = '';
      if (variants.length) {
        if (!m.variantId) throw new StockMoveRefused('VARIANT_REQUIRED');
        const v = variants.find((x) => String(x._id) === String(m.variantId));
        if (!v) throw new StockMoveRefused('NOT_FOUND');
        variantName = v.name;
      } else if (m.variantId) {
        throw new StockMoveRefused('NOT_FOUND');
      }
      const variantId = variants.length ? m.variantId : null;
      const tracked = listing.serialTracked === true;
      if (!tracked && m.makeCodes) throw new StockMoveRefused('SERIALS_NOT_TRACKED');
      const units = m.makeCodes ? newUnitCodes(m.qty) : m.serials;
      if (tracked && !units) throw new StockMoveRefused('SERIALS_REQUIRED');
      if (!tracked && m.serials?.length) throw new StockMoveRefused('SERIALS_NOT_TRACKED');

      if (m.take && !(await takeRepo.addCount(ownerId, m.take, godown, session))) throw new StockMoveRefused('TAKE_CLOSED');
      const here = qtyAt(listing, variantId, godown);
      if ((m.type === 'out' || m.type === 'transfer') && m.qty > here) throw new StockMoveRefused('NOT_ENOUGH', { have: here });

      let delta = 0; // change to the product's (or variant's) total
      let rows;
      if (m.type === 'transfer') {
        rows = shift(shift(listing.godownStock, variantId, godown, -m.qty), variantId, toGodown, m.qty);
      } else {
        const atGodown = m.type === 'in' ? m.qty : m.type === 'out' ? -m.qty : m.qty - here;
        delta = atGodown;
        rows = shift(listing.godownStock, variantId, godown, atGodown);
      }

      let commit;
      if (tracked) {
        const kind = m.type;
        const planned = await planSerials({
          ownerId, listing, variantId, kind, reason: m.reason, godown, toGodown, items: units, session,
        });
        commit = planned.commit;
      }
      const total = variants.length ? variants.reduce((n, v) => n + (v.qty || 0), 0) : (listing.qty || 0);
      const alert = alertFor(total, total + delta, listing.lowStockAt || 0, listing.trackStock === true);
      return {
        variantId, variantName, delta, reason: m.reason, note: m.note, alert,
        godownStock: rows, godown, toGodown, qty: m.qty, serials: units?.map((x) => x.key), commit, take: m.take,
      };
    });
  } catch (err) {
    if (err?.code === 11000 || err?.writeErrors?.some?.((e) => e.code === 11000)) {
      // Two moves recording the same new serial at once: the unique index refused the second.
      throw fail(409, 'SERIAL_EXISTS', 'One of these serial numbers was just recorded elsewhere. Check the list and try again.');
    }
    if (!(err instanceof StockMoveRefused)) throw err;
    switch (err.code) {
      case 'NOT_FOUND': throw notFound();
      case 'LOCKED': throw fail(409, 'LISTING_LOCKED', 'This product was withdrawn. Its stock can no longer be changed.', err.extra);
      case 'NOT_ENOUGH': throw fail(409, 'NOT_ENOUGH_STOCK', `Only ${err.extra.have} in stock${acct.godowns?.length ? ' at this godown' : ''}. Use "Count" if the number is wrong.`, err.extra);
      case 'VARIANT_REQUIRED': throw fail(400, 'INVALID_FIELD', 'Choose which variant.', { field: 'variantId' });
      case 'KEY_REUSED': throw fail(409, 'KEY_REUSED', 'That change was already used for another product. Please try again.');
      case 'TAKE_CLOSED': throw fail(409, 'TAKE_CLOSED', 'This stock take is finished, or is for another godown. Open Stock takes and start a new one.');
      case 'SERIALS_REQUIRED': throw fail(400, 'SERIALS_REQUIRED', 'This product is tracked by serial number. Scan or type the serial of each unit.', { field: 'serials' });
      case 'SERIALS_NOT_TRACKED': throw fail(400, 'SERIALS_NOT_TRACKED', 'This product does not track serial numbers. Turn them on for it first.', { field: 'serials' });
      case 'SERIALS': {
        const { problems } = err.extra;
        throw fail(409, 'SERIAL_PROBLEM', problems.length === 1 ? `${describe(problems[0])}.` : `${problems.length} serial numbers cannot be used: ${problems.slice(0, 3).map(describe).join('; ')}${problems.length > 3 ? '…' : ''}.`, { problems });
      }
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
