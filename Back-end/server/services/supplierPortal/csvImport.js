/**
 * Bulk add / edit products from a CSV (Autobacs Partner app).
 *
 *   preview  (apply false)  parse + validate every row, say per row whether it
 *                           would ADD a product or UPDATE the one with that SKU,
 *                           and list every problem — writes nothing.
 *   apply    (apply true)   refused while any row has a problem; then each row goes
 *                           through the SAME listings.create / listings.update the
 *                           app's form uses (SKU uniqueness, live-edit flag, price
 *                           review on a live product's cost change — no shortcut),
 *                           and a `stock` column is a "count" move.
 *
 * SKU is the row's identity, so a retried import is safe: rows already added are
 * found by SKU and updated with the same values (no change), and a count to N is
 * still N. New products are saved as drafts; the supplier submits them for review.
 *
 * Money in the file is the supplier's OWN cost in rupees (ex-GST) and their MRP —
 * read as digits, never float maths. No selling price exists here.
 */
import { parse } from 'csv-parse/sync';
import listingsRepo, { LISTING_STATUS as L } from '../../repositories/supplierListingRepository.js';
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from '../../config/supplierPortal.js';
import { PartnerError, fail } from './errors.js';
import { onlyKeys } from './validate.js';
import { listingFields, create, update } from './listings.js';
import { skuKeyOf } from './inventoryFields.js';
import * as stock from './stock.js';

/** Header (any case, spaces / dashes / underscores ignored) → field. */
const COLUMNS = {
  sku: 'sku', title: 'title', name: 'title', brand: 'brand', partnumber: 'partNumber', partno: 'partNumber',
  cost: 'cost', costexgst: 'cost', yourprice: 'cost', gst: 'gstPct', gstpct: 'gstPct', mrp: 'mrp',
  hsn: 'hsnCode', hsncode: 'hsnCode', barcode: 'barcode', ean: 'barcode',
  warrantymonths: 'warrantyMonths', warranty: 'warrantyMonths', weightgrams: 'weightGrams', weight: 'weightGrams',
  description: 'description', fits: 'fits', category: 'categoryHint',
  stock: 'stock', qty: 'stock', quantity: 'stock', lowstockat: 'lowStockAt', lowstock: 'lowStockAt', dispatchdays: 'dispatchDays',
};
export const TEMPLATE_HEADER = 'sku,title,brand,part_number,cost,gst,mrp,hsn,barcode,warranty_months,weight_grams,stock,low_stock_at,description';
const norm = (h) => String(h).toLowerCase().replace(/[\s_\-().%]/g, '');

class RowError extends Error {}
const rowFail = (msg) => { throw new RowError(msg); };

/** "1,800.50" / "₹1800" → 180050. Digits only. */
function paise(text, label) {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.replace(/[₹,\s]/g, ''));
  if (!m) rowFail(`${label} must be rupees, like 1800 or 1800.50`);
  return Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
}
function whole(text, label) {
  if (!/^\d{1,9}$/.test(text.replace(/,/g, ''))) rowFail(`${label} must be a whole number`);
  return Number(text.replace(/,/g, ''));
}

/** One CSV row → the body listings.create / update take, plus the stock count. Empty cells are left alone. */
function bodyOf(raw) {
  const body = {};
  let count = null;
  for (const [field, value] of Object.entries(raw)) {
    const v = String(value ?? '').trim();
    if (!v) continue;
    if (field === 'cost') body.costPaise = paise(v, 'Cost');
    else if (field === 'mrp') body.mrpPaise = paise(v, 'MRP');
    else if (field === 'gstPct') body.gstPct = whole(v.replace('%', ''), 'GST');
    else if (['warrantyMonths', 'weightGrams', 'lowStockAt', 'dispatchDays'].includes(field)) body[field] = whole(v, field);
    else if (field === 'stock') count = whole(v, 'Stock');
    else body[field] = v;
  }
  return { body, count };
}

function readCsv(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw fail(400, 'INVALID_FIELD', 'Choose a CSV file with a header row and at least one product.', { field: 'csv' });
  if (Buffer.byteLength(csv) > IMPORT_MAX_BYTES) throw fail(400, 'TOO_LARGE', `The file is too big. Split it into files of up to ${IMPORT_MAX_ROWS} products.`);
  let records;
  try {
    records = parse(csv.replace(/^\uFEFF/, ''), { columns: (hdr) => hdr.map((h) => COLUMNS[norm(h)] || `?${h}`), skip_empty_lines: true, relax_column_count: true, bom: true });
  } catch (err) {
    throw fail(400, 'BAD_CSV', `This is not a readable CSV file (${String(err.message).split('\n')[0].slice(0, 120)}).`);
  }
  if (!records.length) throw fail(400, 'BAD_CSV', 'The file has a header but no products.');
  if (records.length > IMPORT_MAX_ROWS) throw fail(400, 'TOO_LARGE', `Up to ${IMPORT_MAX_ROWS} products per file — this one has ${records.length}.`);
  const unknown = Object.keys(records[0]).filter((k) => k.startsWith('?')).map((k) => k.slice(1));
  if (unknown.length) throw fail(400, 'BAD_CSV', `Unknown columns: ${unknown.join(', ')}. Use the template's column names.`, { columns: unknown });
  if (!Object.keys(records[0]).includes('sku')) throw fail(400, 'BAD_CSV', 'The file needs a "sku" column — it is how each row finds its product.');
  return records;
}

/** Validate every row; returns the plan (pure apart from one SKU lookup). */
async function plan(ownerId, csv) {
  const records = readCsv(csv);
  const keys = records.map((r) => skuKeyOf(String(r.sku || '').trim())).filter(Boolean);
  const existing = new Map((await listingsRepo.findOwnedBySkuKeys(ownerId, [...new Set(keys)])).map((l) => [l.skuKey, l]));
  const seen = new Map();
  return records.map((raw, i) => {
    const line = i + 2; // header is line 1
    const sku = String(raw.sku || '').trim();
    const row = { line, sku, title: String(raw.title || '').trim(), action: null, listingId: null, errors: [] };
    try {
      if (!sku) rowFail('SKU is empty');
      const key = skuKeyOf(sku);
      if (seen.has(key)) rowFail(`Same SKU as line ${seen.get(key)}`);
      seen.set(key, line);
      const { body, count } = bodyOf(raw);
      const found = existing.get(key);
      row.action = found ? 'update' : 'create';
      if (found) {
        row.listingId = String(found._id);
        row.title = row.title || found.title;
        if (found.status === L.WITHDRAWN) rowFail('That product was withdrawn — remove the row or use a new SKU');
        if (count !== null && (found.variants || []).length) rowFail('This product has variants — change their stock in the app');
        listingFields(body); // throws the same message the form would
      } else {
        listingFields(body, { requireAll: true });
      }
      row.body = body;
      row.count = count;
    } catch (err) {
      if (err instanceof RowError) row.errors.push(err.message);
      else if (err instanceof PartnerError) row.errors.push(err.message);
      else throw err;
    }
    return row;
  });
}

const publicRow = ({ body: _b, count, ...r }) => ({ ...r, stock: count ?? null });

export async function importCsv(supplier, input = {}) {
  onlyKeys(input, ['csv', 'apply']);
  const rows = await plan(supplier._id, input.csv);
  const summary = {
    rows: rows.length,
    create: rows.filter((r) => r.action === 'create' && !r.errors.length).length,
    update: rows.filter((r) => r.action === 'update' && !r.errors.length).length,
    withErrors: rows.filter((r) => r.errors.length).length,
  };
  if (input.apply !== true) return { applied: false, summary, rows: rows.map(publicRow) };
  if (summary.withErrors) throw fail(400, 'IMPORT_HAS_ERRORS', `Fix the ${summary.withErrors} row${summary.withErrors === 1 ? '' : 's'} with problems first. Nothing was saved.`, { rows: rows.map(publicRow) });

  // Row by row through the normal service: one bad row (e.g. a race on its SKU)
  // never undoes the others, and the result says exactly which rows saved.
  const results = [];
  for (const r of rows) {
    const out = { line: r.line, sku: r.sku, title: r.title, action: r.action, listingId: r.listingId, saved: false, error: '' };
    try {
      const view = r.action === 'create'
        ? await create(supplier, { ...r.body, ...(r.count !== null ? { openingQty: r.count } : {}) })
        : await update(supplier._id, r.listingId, r.body);
      out.listingId = view.id;
      out.title = view.title;
      // A count equal to what is already counted adds no history row (a retried import stays quiet).
      if (r.action === 'update' && r.count !== null && !(view.stock?.tracked && view.stock.qty === r.count)) {
        // The sheet's number is the product's TOTAL; units at other godowns stay
        // where they are, so the main godown is counted to the rest.
        const elsewhere = (view.godownStock || []).filter((g) => g.godownId !== 'main').reduce((n, g) => n + g.qty, 0);
        if (r.count < elsewhere) {
          throw fail(409, 'STOCK_IN_OTHER_GODOWNS', `${elsewhere} of this product are in your other godowns, more than ${r.count}. Count those godowns in the app.`);
        }
        await stock.move(supplier._id, view.id, { type: 'count', qty: r.count - elsewhere, note: 'CSV import' });
      }
      out.saved = true;
    } catch (err) {
      if (!(err instanceof PartnerError)) console.error(`[PARTNER_IMPORT] line ${r.line}: ${err.message}`);
      out.error = err instanceof PartnerError ? err.message : 'Could not save this row. Try the import again.';
    }
    results.push(out);
  }
  return {
    applied: true,
    summary: { ...summary, saved: results.filter((x) => x.saved).length, failed: results.filter((x) => !x.saved).length },
    rows: results,
  };
}
