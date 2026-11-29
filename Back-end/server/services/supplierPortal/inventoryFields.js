/**
 * The supplier's own product record beyond the basics: codes, tax, MRP, warranty,
 * size and weight, vehicle fitment and variants. Pure parsing (allow-lists, like
 * validate.js); nothing here can set a selling price or touch a Product.
 */
import { MAX_COST_PAISE, MAX_FITMENT_ROWS, MAX_STOCK_QTY, MAX_VARIANTS } from '../../config/supplierPortal.js';
import { fail } from './errors.js';
import { int, isPlainObject, onlyKeys, str } from './validate.js';

export const INVENTORY_FIELDS = Object.freeze([
  'sku', 'barcode', 'hsnCode', 'mrpPaise', 'warrantyMonths', 'warrantyNote',
  'weightGrams', 'lengthMm', 'widthMm', 'heightMm', 'fitment', 'variants', 'lowStockAt',
]);

const bad = (field, message) => fail(400, 'INVALID_FIELD', message, { field });

/** null / '' clears an optional number. */
const optInt = (v, label, max, min = 0) => (v === null || v === '' ? null : int(v, label, { min, max }));

export const skuKeyOf = (sku) => (sku ? sku.trim().toLowerCase() : undefined);

function code(v, label, max) {
  const s = str(v, label, { max });
  if (s && !/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(s)) throw bad(label, `${label} can use letters, numbers, space . _ / - only.`);
  return s;
}

function barcode(v, label = 'Barcode') {
  const s = str(v, label, { max: 20 }).replace(/\s/g, '');
  // EAN-8/13, UPC-A, GTIN-14, or a shop's own code from a label printer.
  if (s && !/^[A-Za-z0-9-]{4,20}$/.test(s)) throw bad(label, `${label} should be the number under the bars (4 to 20 letters or digits).`);
  return s;
}

function hsn(v) {
  const s = str(v, 'HSN code', { max: 8 });
  if (s && !/^[0-9]{4}([0-9]{2}){0,2}$/.test(s)) throw bad('HSN code', 'HSN code is 4, 6 or 8 digits, e.g. 8708.');
  return s;
}

function fitment(v) {
  if (!Array.isArray(v) || v.length > MAX_FITMENT_ROWS) throw bad('fitment', `Fitment is a list of up to ${MAX_FITMENT_ROWS} cars.`);
  const year = new Date().getFullYear() + 2;
  return v.map((row) => {
    if (!isPlainObject(row)) throw bad('fitment', 'Each car needs a make.');
    onlyKeys(row, ['make', 'model', 'yearFrom', 'yearTo'], 'fitment');
    const out = {
      make: str(row.make, 'Car make', { min: 2, max: 40 }),
      model: row.model === undefined ? '' : str(row.model, 'Car model', { max: 60 }),
      yearFrom: optInt(row.yearFrom ?? null, 'From year', year, 1950),
      yearTo: optInt(row.yearTo ?? null, 'To year', year, 1950),
    };
    if (out.yearFrom && out.yearTo && out.yearTo < out.yearFrom) throw bad('fitment', `${out.make} ${out.model}: "to" year is before "from" year.`);
    return out;
  });
}

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

/**
 * Variants as sent: [{ id?, name, sku?, barcode?, costPaise? }]. `qty` is never
 * accepted here — stock changes only through a stock move.
 */
function variants(v) {
  if (!Array.isArray(v) || v.length > MAX_VARIANTS) throw bad('variants', `A product can have up to ${MAX_VARIANTS} variants.`);
  const names = new Set();
  return v.map((row) => {
    if (!isPlainObject(row)) throw bad('variants', 'Each variant needs a name.');
    onlyKeys(row, ['id', 'name', 'sku', 'barcode', 'costPaise'], 'variants');
    if (row.id !== undefined && !isId(row.id)) throw bad('variants', 'That variant was not found. Reload the product.');
    const name = str(row.name, 'Variant name', { min: 1, max: 80 });
    if (names.has(name.toLowerCase())) throw bad('variants', `Two variants are both called "${name}".`);
    names.add(name.toLowerCase());
    return {
      id: row.id ?? null,
      name,
      sku: row.sku === undefined ? '' : code(row.sku, 'Variant SKU', 60),
      barcode: row.barcode === undefined ? '' : barcode(row.barcode, 'Variant barcode'),
      costPaise: row.costPaise === undefined ? null : optInt(row.costPaise, 'Variant cost (paise, without GST)', MAX_COST_PAISE, 1),
    };
  });
}

/** Parse the inventory fields present in `body`. Pure. */
export function inventoryFields(body) {
  const out = {};
  const has = (k) => k in body;
  if (has('sku')) out.sku = code(body.sku, 'SKU', 60);
  if (has('barcode')) out.barcode = barcode(body.barcode);
  if (has('hsnCode')) out.hsnCode = hsn(body.hsnCode);
  if (has('mrpPaise')) out.mrpPaise = optInt(body.mrpPaise, 'MRP (paise)', MAX_COST_PAISE, 1);
  if (has('warrantyMonths')) out.warrantyMonths = optInt(body.warrantyMonths, 'Warranty (months)', 120);
  if (has('warrantyNote')) out.warrantyNote = str(body.warrantyNote, 'Warranty note', { max: 200 });
  if (has('weightGrams')) out.weightGrams = optInt(body.weightGrams, 'Weight (grams)', 1_000_000, 1);
  for (const k of ['lengthMm', 'widthMm', 'heightMm']) if (has(k)) out[k] = optInt(body[k], `${k.replace('Mm', '')} (mm)`, 10_000, 1);
  if (has('fitment')) out.fitment = fitment(body.fitment);
  if (has('variants')) out.variants = variants(body.variants);
  if (has('lowStockAt')) out.lowStockAt = int(body.lowStockAt, 'Low stock warning', { min: 0, max: MAX_STOCK_QTY });
  return out;
}

/**
 * Merge sent variants onto the stored ones: kept ids keep their stock; new ones
 * start at 0; a removed variant must have no stock left (sell or adjust it first).
 */
export function mergeVariants(stored = [], sent = []) {
  const byId = new Map(stored.map((v) => [String(v._id), v]));
  const keep = new Set();
  const merged = sent.map((v) => {
    if (v.id) {
      const old = byId.get(String(v.id));
      if (!old) throw bad('variants', 'That variant was not found. Reload the product.');
      keep.add(String(v.id));
      return { _id: old._id, name: v.name, sku: v.sku, barcode: v.barcode, costPaise: v.costPaise, qty: old.qty };
    }
    return { name: v.name, sku: v.sku, barcode: v.barcode, costPaise: v.costPaise, qty: 0 };
  });
  const removedWithStock = stored.filter((v) => !keep.has(String(v._id)) && v.qty > 0);
  if (removedWithStock.length) {
    throw fail(409, 'VARIANT_HAS_STOCK', `"${removedWithStock[0].name}" still has ${removedWithStock[0].qty} in stock. Set it to 0 before removing it.`, { field: 'variants' });
  }
  return merged;
}
