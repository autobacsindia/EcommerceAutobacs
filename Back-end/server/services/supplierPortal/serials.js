/**
 * Serial numbers on a supplier's own stock (Autobacs Partner app, 2026-12-10):
 * dash cams, batteries, anything with a warranty by serial number.
 *
 * A product is switched to serial tracking only while it holds no stock. From
 * then on every stock move on it names the serials that moved, inside the same
 * transaction as the count — so the units at a godown are exactly the serials
 * "in stock" there.
 *
 *   received / adjust in   new serials, now in stock at the godown
 *   returned               a serial we sold comes back (or one sold before tracking began)
 *   sold / damaged / adjust out   serials in stock at the godown leave (sold / damaged / missing)
 *   transfer               serials in stock at one godown move to another
 *   count                  "these are the serials on the shelf": unknown ones are added,
 *                          missing ones become `missing`, a missing one found is back in stock
 *
 * Supplier-side only, never shown to customers.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import stockRepo, { StockMoveRefused } from '../../repositories/supplierStockRepository.js';
import listingRepo from '../../repositories/supplierListingRepository.js';
import { SERIAL_MAX_LEN, SERIALS_PAGE_MAX, SERIALS_PER_MOVE_MAX, SERIAL_STATUSES } from '../../config/supplierPortal.js';
import { fail, notFound } from './errors.js';
import { onlyKeys } from './validate.js';
import { MAIN } from './godownStock.js';

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const same = (a, b) => String(a ?? '') === String(b ?? '');
// Printable, no control characters; spaces inside are allowed but ignored for matching.
const SERIAL_RE = /^[\x21-\x7E](?:[\x20-\x7E]*[\x21-\x7E])?$/;

/** The matching key: capitals, no spaces ("ab 12-3" and "AB12-3" are one serial). */
export const serialKey = (s) => s.replace(/\s+/g, '').toUpperCase();

// No 0/O, 1/I/L or U: a code read aloud or typed from a scuffed label stays right.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const block = () => Array.from({ length: 5 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');

/**
 * `n` new unit codes ("U-7K3M9-QX2AB") for units that carry no serial of their own.
 * They are ordinary serials from then on. Random, so nothing is reserved when a
 * receive fails; the unique index has the last word on a clash.
 */
export function newUnitCodes(n) {
  const codes = new Set();
  while (codes.size < n) codes.add(`U-${block()}-${block()}`);
  return [...codes].map((serial) => ({ serial, key: serialKey(serial) }));
}

/** Check the list the app sent. Returns [{ serial, key }]. */
export function normalizeSerials(value) {
  if (!Array.isArray(value)) throw fail(400, 'INVALID_FIELD', 'Serial numbers must be a list.', { field: 'serials' });
  if (value.length > SERIALS_PER_MOVE_MAX) throw fail(400, 'INVALID_FIELD', `Up to ${SERIALS_PER_MOVE_MAX} serial numbers at a time.`, { field: 'serials' });
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const serial = typeof raw === 'string' ? raw.trim() : '';
    if (!serial || serial.length > SERIAL_MAX_LEN || !SERIAL_RE.test(serial)) {
      throw fail(400, 'INVALID_FIELD', `"${String(raw).slice(0, SERIAL_MAX_LEN)}" is not a valid serial number (1–${SERIAL_MAX_LEN} letters, digits or symbols).`, { field: 'serials' });
    }
    const key = serialKey(serial);
    if (seen.has(key)) throw fail(400, 'DUPLICATE_SERIAL', `${serial} is in the list twice.`, { field: 'serials', serial });
    seen.add(key);
    out.push({ serial, key });
  }
  return out;
}

const problem = (serial, reason) => ({ serial, reason });
const PROBLEM_TEXT = {
  EXISTS: 'already recorded',
  NOT_IN_STOCK_HERE: 'not in stock at this godown',
  OTHER_PRODUCT: 'belongs to another product',
  ELSEWHERE: 'is in stock at another godown (move it instead)',
  NOT_SOLD: 'is not marked sold',
};
export const describe = (p) => `${p.serial} ${PROBLEM_TEXT[p.reason] || 'cannot be used'}`;

/**
 * Inside the move's transaction: check the serials against what is recorded and
 * return { units, commit } — `units` is how many the count finds (count only);
 * `commit(session)` writes the serial changes. Throws StockMoveRefused('SERIALS', …).
 *
 * kind: 'in' | 'out' | 'transfer' | 'count'; godown / toGodown: null = main.
 */
export async function planSerials({ ownerId, listing, variantId, kind, reason, godown, toGodown, items, session, now = new Date() }) {
  const keys = items.map((i) => i.key);
  const known = new Map((await stockRepo.serialsByKeys(ownerId, keys, session)).map((s) => [s.serialKey, s]));
  const mine = (s) => same(s.listing, listing._id) && same(s.variantId, variantId);
  const problems = [];
  const inserts = [];
  const updates = [];
  const fresh = (i) => inserts.push({
    supplierAccount: ownerId, listing: listing._id, variantId: variantId || null, serial: i.serial, serialKey: i.key,
    status: 'in_stock', godown: godown || null, receivedAt: now,
  });
  let units = null;

  if (kind === 'in') {
    for (const i of items) {
      const s = known.get(i.key);
      if (!s) fresh(i);
      else if (reason !== 'returned') problems.push(problem(i.serial, 'EXISTS'));
      else if (!mine(s)) problems.push(problem(i.serial, 'OTHER_PRODUCT'));
      else if (s.status !== 'sold') problems.push(problem(i.serial, s.status === 'in_stock' ? 'EXISTS' : 'NOT_SOLD'));
      else updates.push({ id: s._id, set: { status: 'in_stock', godown: godown || null, soldAt: null } });
    }
  } else if (kind === 'out' || kind === 'transfer') {
    const status = kind === 'transfer' ? 'in_stock' : reason === 'sold' ? 'sold' : reason === 'damaged' ? 'damaged' : 'missing';
    for (const i of items) {
      const s = known.get(i.key);
      if (!s) problems.push(problem(i.serial, 'NOT_IN_STOCK_HERE'));
      else if (!mine(s)) problems.push(problem(i.serial, 'OTHER_PRODUCT'));
      else if (s.status !== 'in_stock' || !same(s.godown, godown)) problems.push(problem(i.serial, 'NOT_IN_STOCK_HERE'));
      else if (kind === 'transfer') updates.push({ id: s._id, set: { godown: toGodown || null } });
      else updates.push({ id: s._id, set: { status, ...(status === 'sold' ? { soldAt: now } : {}) } });
    }
  } else {
    // count: the shelf holds exactly `items`.
    const shelf = await stockRepo.serialsInStock(ownerId, listing._id, variantId, godown, session);
    const listed = new Set(keys);
    for (const i of items) {
      const s = known.get(i.key);
      if (!s) fresh(i);
      else if (!mine(s)) problems.push(problem(i.serial, 'OTHER_PRODUCT'));
      else if (s.status === 'in_stock' && !same(s.godown, godown)) problems.push(problem(i.serial, 'ELSEWHERE'));
      else if (s.status !== 'in_stock') updates.push({ id: s._id, set: { status: 'in_stock', godown: godown || null } });
    }
    for (const s of shelf) if (!listed.has(s.serialKey)) updates.push({ id: s._id, set: { status: 'missing' } });
    units = items.length;
  }

  if (problems.length) throw new StockMoveRefused('SERIALS', { problems });
  return {
    units,
    commit: async (s) => {
      await stockRepo.insertSerials(inserts, s);
      await stockRepo.updateSerials(ownerId, updates, s);
    },
  };
}

// ── reading ──────────────────────────────────────────────────────────────────

const toView = (s, { listing, godownName }) => ({
  id: String(s._id),
  serial: s.serial,
  status: s.status,
  listingId: String(s.listing),
  title: listing?.title || '',
  variantId: s.variantId ? String(s.variantId) : null,
  variantName: s.variantId ? (listing?.variants || []).find((v) => same(v._id, s.variantId))?.name || '' : '',
  godownId: s.godown ? String(s.godown) : MAIN,
  godownName: godownName(s.godown),
  receivedAt: s.receivedAt ? s.receivedAt.toISOString() : null,
  soldAt: s.soldAt ? s.soldAt.toISOString() : null,
});

/** Warranty end (YYYY-MM-DD) from the sale date and the product's months, else null. */
export function warrantyUntil(soldAt, months) {
  if (!soldAt || !months) return null;
  const d = new Date(soldAt);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/**
 * GET /partner/serials?q= — one serial (exact, spaces/case ignored), with its
 * product, where it is, warranty end and the moves it was part of.
 */
export async function lookup(ownerId, q, godownName) {
  const text = typeof q === 'string' ? q.trim() : '';
  if (!text || text.length > SERIAL_MAX_LEN) throw fail(400, 'INVALID_FIELD', 'Type or scan a serial number.', { field: 'q' });
  const s = await stockRepo.findSerial(ownerId, serialKey(text));
  if (!s) return { serial: null };
  const [listing, history] = await Promise.all([
    listingRepo.findOwned(ownerId, s.listing),
    stockRepo.serialHistory(ownerId, s.serialKey, 20),
  ]);
  return {
    serial: {
      ...toView(s, { listing, godownName }),
      warrantyMonths: listing?.warrantyMonths ?? null,
      warrantyUntil: s.status === 'sold' ? warrantyUntil(s.soldAt, listing?.warrantyMonths) : null,
      history: history.map((m) => ({
        reason: m.reason, at: m.createdAt.toISOString(), note: m.note || '',
        godownName: godownName(m.godown), toGodownName: m.reason === 'transfer' ? godownName(m.toGodown) : '',
      })),
    },
  };
}

/** The unit a scanned code names, or null (also for a code no serial could be). */
export async function unitForCode(ownerId, code, godownName) {
  const text = typeof code === 'string' ? code.trim() : '';
  if (!text || text.length > SERIAL_MAX_LEN) return null;
  return (await lookup(ownerId, text, godownName)).serial;
}

/** GET /partner/listings/:id/serials?status=in_stock&cursor= — keyset on _id. */
export async function forListing(ownerId, listingId, { status = 'in_stock', cursor, limit } = {}, godownName) {
  if (!isId(listingId)) throw notFound();
  if (!SERIAL_STATUSES.includes(status)) throw fail(400, 'INVALID_FIELD', `status must be one of: ${SERIAL_STATUSES.join(', ')}.`, { field: 'status' });
  if (cursor !== undefined && cursor !== '' && !isId(cursor)) throw fail(400, 'BAD_CURSOR', 'That page link is not valid. Reload the list.');
  let size = 50;
  if (limit !== undefined && limit !== '') {
    size = Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > SERIALS_PAGE_MAX) throw fail(400, 'INVALID_FIELD', `limit must be 1 to ${SERIALS_PAGE_MAX}.`, { field: 'limit' });
  }
  const listing = await listingRepo.findOwned(ownerId, listingId);
  if (!listing) throw notFound();
  const rows = await stockRepo.pageSerials(ownerId, listing._id, status, cursor ? new mongoose.Types.ObjectId(cursor) : null, size + 1);
  const page = rows.slice(0, size);
  return {
    items: page.map((s) => toView(s, { listing, godownName })),
    nextCursor: rows.length > size ? String(page[page.length - 1]._id) : null,
  };
}

/** POST /partner/listings/:id/serial-tracking { on } — only while the product holds no stock. */
export async function setTracking(ownerId, listingId, body) {
  onlyKeys(body, ['on']);
  if (typeof body.on !== 'boolean') throw fail(400, 'INVALID_FIELD', 'on must be true or false.', { field: 'on' });
  if (!isId(listingId)) throw notFound();
  const saved = await listingRepo.setSerialTracked(ownerId, listingId, body.on);
  if (saved) return saved;
  if (!(await listingRepo.findOwned(ownerId, listingId))) throw notFound();
  throw fail(409, 'HAS_STOCK', body.on
    ? 'Serial numbers can be turned on only while this product has no stock. Count it to 0 first, then receive the units with their serials.'
    : 'Serial numbers can be turned off only while this product has no stock.');
}
