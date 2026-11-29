/**
 * Price / availability enquiries procurement sent to THIS supplier
 * (models/SupplierEnquiry.js, services/supplierEnquiryService.js), seen and
 * answered in the Autobacs Partner app.
 *
 * ── WHO SEES WHAT ────────────────────────────────────────────────────────────
 *   An account reaches an enquiry only through its linked procurement Supplier
 *   (`SupplierAccount.supplierId`, set by procurement at approval). Not linked →
 *   an empty list, never someone else's rows. Every query filters on
 *   `suppliers.supplier: <that id>`; another supplier's enquiry is 404, never 403.
 *
 *   The supplier sees what the WhatsApp message already told them (items, qty,
 *   fitment, needed-by, deliver-to, notes, our contact, the target price only when
 *   procurement chose to show it) plus their OWN reply. Never the other suppliers
 *   on the enquiry, their quotes, the "best" pick, staff names or product ids.
 *
 * ── WHAT A REPLY DOES ────────────────────────────────────────────────────────
 *   Replaces this supplier's quotes on the enquiry — the same fields procurement
 *   types in for a WhatsApp reply — stamps `repliedVia: 'app'`, and marks the
 *   enquiry replied. A quote is the supplier's COST. It never touches a catalogue
 *   price, an order or a payment. A closed enquiry refuses replies (409).
 */
import repo from '../../repositories/supplierEnquiryRepository.js';
import { GST_RATES, MAX_COST_PAISE } from '../../config/supplierPortal.js';
import { fail, notFound } from './errors.js';
import { onlyKeys, str, int, oneOf, isPlainObject } from './validate.js';

export const PAGE_MAX = 50;
export const PAGE_DEFAULT = 20;
export const FILTERS = Object.freeze(['open', 'closed', 'all']);
const AVAILABLE = Object.freeze(['yes', 'partial', 'no']);
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const date = (d) => (d ? new Date(d).toISOString() : null);

const closedError = () => fail(409, 'ENQUIRY_CLOSED', 'Procurement has closed this enquiry, so it cannot be answered any more.');

// ── views ────────────────────────────────────────────────────────────────────

const myRow = (e, supplierId) => (e.suppliers || []).find((r) => String(r.supplier) === String(supplierId)) || null;

function quoteView(q) {
  return {
    itemId: String(q.item),
    unitPaise: q.unitPaise ?? null,
    gstRate: q.gstRate ?? null,
    gstIncluded: q.gstIncluded === true,
    available: q.available || '',
    dispatchDays: q.dispatchDays ?? null,
    note: q.note || '',
  };
}

/** One enquiry as this supplier may see it. `full`: items in detail + the reply. */
export function enquiryView(e, supplierId, { full = false } = {}) {
  const row = myRow(e, supplierId);
  const items = e.items || [];
  const base = {
    id: String(e._id),
    ref: e.ref,
    // The supplier's view of the state: closed, or whether THEY have answered.
    state: e.status === 'closed' ? 'closed' : row?.repliedAt ? 'replied' : 'waiting',
    createdAt: date(e.createdAt),
    neededBy: date(e.neededBy),
    itemCount: items.length,
    firstItems: items.slice(0, 3).map((i) => ({ name: i.name, qty: i.qty, unit: i.unit || 'pcs' })),
    repliedAt: date(row?.repliedAt),
  };
  if (!full) return base;
  return {
    ...base,
    deliverTo: e.deliverTo || '',
    notes: e.notes || '',
    contactName: e.contactName || '',
    closedAt: date(e.closedAt),
    items: items.map((i) => ({
      id: String(i._id),
      name: i.name,
      brand: i.brand || '',
      partNo: i.partNo || '',
      fitment: i.fitment || '',
      qty: i.qty,
      unit: i.unit || 'pcs',
      note: i.note || '',
      // Public catalogue image only (private procurement photos are not served here).
      image: i.image || '',
      targetPaise: e.showTargetPrice ? (i.targetPaise ?? null) : null,
    })),
    reply: {
      note: row?.note || '',
      quotes: (row?.quotes || []).map(quoteView),
    },
  };
}

// ── cursor (createdAt desc, _id desc) ────────────────────────────────────────

export const encodeCursor = (row) => Buffer.from(JSON.stringify({ c: new Date(row.createdAt).toISOString(), i: String(row._id) })).toString('base64url');

export function decodeCursor(cursor) {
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

// ── reads ────────────────────────────────────────────────────────────────────

/**
 * Newest first, keyset-paged. `filter`: open (not closed) / closed / all.
 * `linked: false` tells the app procurement has not linked this account to a
 * supplier record yet (so there is nothing to show, and why).
 */
export async function list(account, { cursor, filter, limit } = {}) {
  let size = PAGE_DEFAULT;
  if (limit !== undefined && limit !== '') {
    size = Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > PAGE_MAX) throw fail(400, 'INVALID_FIELD', `limit must be 1 to ${PAGE_MAX}.`, { field: 'limit' });
  }
  const which = filter === undefined || filter === '' ? 'open' : oneOf(filter, 'filter', FILTERS);
  const after = decodeCursor(cursor);
  if (!account.supplierId) return { enquiries: [], nextCursor: null, linked: false };

  const supplierId = account.supplierId;
  const query = {};
  if (which === 'open') query.status = { $in: ['sent', 'replied'] };
  if (which === 'closed') query.status = 'closed';
  if (after) {
    query.$or = [
      { createdAt: { $lt: after.createdAt } },
      { createdAt: after.createdAt, _id: { $lt: after.id } },
    ];
  }
  const rows = await repo.pageForSupplier(supplierId, query, size + 1);
  const page = rows.slice(0, size);
  return {
    enquiries: page.map((e) => enquiryView(e, supplierId)),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
    linked: true,
  };
}

async function loadMine(account, id) {
  if (!account.supplierId || !isId(id)) throw notFound();
  const e = await repo.findForSupplier(id, account.supplierId);
  if (!e) throw notFound();
  return e;
}

export async function get(account, id) {
  const e = await loadMine(account, id);
  return enquiryView(e, account.supplierId, { full: true });
}

// ── reply ────────────────────────────────────────────────────────────────────

/** One quote line, checked. Money is whole paise (ex- or incl-GST per `gstIncluded`). */
function cleanQuote(raw, itemsById, seen) {
  if (!isPlainObject(raw)) throw fail(400, 'INVALID_FIELD', 'Each answer must be an object.', { field: 'quotes' });
  onlyKeys(raw, ['itemId', 'unitPaise', 'gstRate', 'gstIncluded', 'available', 'dispatchDays', 'note'], 'quotes[]');
  const itemId = String(raw.itemId || '');
  const item = itemsById.get(itemId);
  if (!item) throw fail(400, 'INVALID_FIELD', 'One of the items is not on this enquiry. Reload it and try again.', { field: 'itemId' });
  if (seen.has(itemId)) throw fail(400, 'INVALID_FIELD', `${item.name} is answered twice.`, { field: 'itemId' });
  seen.add(itemId);

  const available = oneOf(raw.available, `${item.name}: available`, AVAILABLE);
  const priced = available !== 'no';
  const unitPaise = raw.unitPaise == null ? null : int(raw.unitPaise, `${item.name}: price (paise)`, { min: 1, max: MAX_COST_PAISE });
  // "Yes" / "part" without a price is not an answer procurement can use.
  if (priced && unitPaise == null) throw fail(400, 'INVALID_FIELD', `${item.name}: enter your price per ${item.unit || 'piece'}.`, { field: 'unitPaise' });
  const gstRate = raw.gstRate == null ? null : oneOf(raw.gstRate, `${item.name}: GST %`, GST_RATES);
  if ('gstIncluded' in raw && typeof raw.gstIncluded !== 'boolean') throw fail(400, 'INVALID_FIELD', 'gstIncluded must be true or false.', { field: 'gstIncluded' });
  return {
    item: item._id,
    unitPaise: priced ? unitPaise : null,
    gstRate: priced ? gstRate : null,
    gstIncluded: priced && raw.gstIncluded === true,
    available,
    dispatchDays: !priced || raw.dispatchDays == null ? null : int(raw.dispatchDays, `${item.name}: dispatch days`, { min: 0, max: 365 }),
    note: raw.note == null ? '' : str(raw.note, `${item.name}: note`, { max: 300 }),
  };
}

export function cleanReply(body, items) {
  onlyKeys(body, ['quotes', 'note']);
  if (!Array.isArray(body.quotes)) throw fail(400, 'INVALID_FIELD', 'Answer at least one item.', { field: 'quotes' });
  const itemsById = new Map(items.map((i) => [String(i._id), i]));
  const seen = new Set();
  const quotes = body.quotes.map((q) => cleanQuote(q, itemsById, seen));
  if (!quotes.length) throw fail(400, 'INVALID_FIELD', 'Answer at least one item.', { field: 'quotes' });
  const note = body.note == null ? '' : str(body.note, 'Note', { max: 500 });
  return { quotes, note };
}

/**
 * Replace this supplier's answer. Idempotent: the same body twice leaves the
 * same quotes and keeps the first `repliedAt`. The write matches the row by
 * supplier AND "not closed", so a close racing a reply can never be undone by it.
 */
export async function reply(account, id, body = {}) {
  const e = await loadMine(account, id);
  if (e.status === 'closed') throw closedError();
  const { quotes, note } = cleanReply(body, e.items || []);
  const row = myRow(e, account.supplierId);
  const now = new Date();
  const doc = await repo.setSupplierRow(e._id, account.supplierId, {
    quotes,
    note,
    repliedAt: row.repliedAt || now,
    repliedVia: 'app',
    sentAt: row.sentAt || now,
  });
  if (!doc) throw closedError();
  let final = doc;
  if (doc.status === 'sent') {
    final = (await repo.updateWhere({ _id: e._id, status: 'sent' }, { $set: { status: 'replied' } })) || doc;
  }
  return enquiryView(final, account.supplierId, { full: true });
}
