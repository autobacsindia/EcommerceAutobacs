/**
 * The supplier's own product record (codes, tax, MRP, warranty, size, fitment,
 * variants, low-stock level): form strings ↔ API fields. Pure and import-free,
 * so `node --test` runs it. The server checks everything again.
 */
import { paiseToInput, rupeesToPaise } from './money.ts';

export type FitmentRow = { make: string; model: string; yearFrom: string; yearTo: string };
export type VariantRow = { id?: string; name: string; sku: string; barcode?: string; cost: string; qty?: number };

export type InventoryForm = {
  sku: string;
  barcode: string;
  hsnCode: string;
  mrp: string;
  warrantyMonths: string;
  warrantyNote: string;
  weightGrams: string;
  lengthMm: string;
  widthMm: string;
  heightMm: string;
  lowStockAt: string;
  openingQty: string;
  fitment: FitmentRow[];
  variants: VariantRow[];
};

export type InventoryInput = {
  sku: string;
  barcode: string;
  hsnCode: string;
  mrpPaise: number | null;
  warrantyMonths: number | null;
  warrantyNote: string;
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  lowStockAt: number;
  fitment: { make: string; model: string; yearFrom: number | null; yearTo: number | null }[];
  variants: { id?: string; name: string; sku: string; barcode: string; costPaise: number | null }[];
};

export type InventoryErrors = Partial<Record<keyof InventoryForm, string>>;

type Saved = {
  sku?: string; barcode?: string; hsnCode?: string; mrpPaise?: number | null; warrantyMonths?: number | null; warrantyNote?: string;
  weightGrams?: number | null; dimensionsMm?: { length: number | null; width: number | null; height: number | null };
  fitment?: { make: string; model: string; yearFrom: number | null; yearTo: number | null }[];
  variants?: { id: string; name: string; sku: string; barcode?: string; costPaise: number | null; qty: number }[];
  stock?: { lowAt: number };
};

const s = (n: number | null | undefined) => (n == null ? '' : String(n));

export function inventoryFormOf(l?: Saved): InventoryForm {
  return {
    sku: l?.sku ?? '',
    barcode: l?.barcode ?? '',
    hsnCode: l?.hsnCode ?? '',
    mrp: l?.mrpPaise ? paiseToInput(l.mrpPaise) : '',
    warrantyMonths: s(l?.warrantyMonths),
    warrantyNote: l?.warrantyNote ?? '',
    weightGrams: s(l?.weightGrams),
    lengthMm: s(l?.dimensionsMm?.length),
    widthMm: s(l?.dimensionsMm?.width),
    heightMm: s(l?.dimensionsMm?.height),
    lowStockAt: l?.stock?.lowAt ? String(l.stock.lowAt) : '',
    openingQty: '',
    fitment: (l?.fitment ?? []).map((f) => ({ make: f.make, model: f.model, yearFrom: s(f.yearFrom), yearTo: s(f.yearTo) })),
    variants: (l?.variants ?? []).map((v) => ({ id: v.id, name: v.name, sku: v.sku, barcode: v.barcode ?? '', cost: v.costPaise ? paiseToInput(v.costPaise) : '', qty: v.qty })),
  };
}

/** '' → null; otherwise a whole number in range, or an error. */
function whole(v: string, min: number, max: number): { ok: true; n: number | null } | { ok: false } {
  const t = v.trim();
  if (!t) return { ok: true, n: null };
  if (!/^\d+$/.test(t)) return { ok: false };
  const n = Number(t);
  return n < min || n > max ? { ok: false } : { ok: true, n };
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/;
const HSN_RE = /^[0-9]{4}([0-9]{2}){0,2}$/;
const BARCODE_RE = /^[A-Za-z0-9-]{4,20}$/;

/** Form → API fields (+ openingQty for a new product without variants), or field errors. */
export function inventoryInput(f: InventoryForm, { isNew }: { isNew: boolean }):
  { ok: true; input: InventoryInput; openingQty: number | null } | { ok: false; errors: InventoryErrors } {
  const e: InventoryErrors = {};
  const num = (k: keyof InventoryForm, min: number, max: number, msg: string) => {
    const r = whole(f[k] as string, min, max);
    if (!r.ok) { e[k] = msg; return null; }
    return r.n;
  };
  const sku = f.sku.trim();
  if (sku && !CODE_RE.test(sku)) e.sku = 'Letters, numbers, space . _ / - only';
  const barcode = f.barcode.replace(/\s/g, '');
  if (barcode && !BARCODE_RE.test(barcode)) e.barcode = 'The number under the bars (4 to 20 characters)';
  const hsnCode = f.hsnCode.trim();
  if (hsnCode && !HSN_RE.test(hsnCode)) e.hsnCode = '4, 6 or 8 digits, like 8708';
  let mrpPaise: number | null = null;
  if (f.mrp.trim()) {
    const r = rupeesToPaise(f.mrp);
    if (r.ok) mrpPaise = r.paise; else e.mrp = r.error.replace('cost', 'MRP').replace('Cost', 'MRP');
  }
  const warrantyMonths = num('warrantyMonths', 0, 120, '0 to 120 months');
  const weightGrams = num('weightGrams', 1, 1_000_000, 'Whole grams, like 1200');
  const lengthMm = num('lengthMm', 1, 10_000, 'Whole mm');
  const widthMm = num('widthMm', 1, 10_000, 'Whole mm');
  const heightMm = num('heightMm', 1, 10_000, 'Whole mm');
  const lowStockAt = num('lowStockAt', 0, 1_000_000, 'A whole number, or leave empty') ?? 0;
  const openingQty = isNew ? num('openingQty', 0, 1_000_000, 'A whole number, or leave empty') : null;

  const year = new Date().getFullYear() + 2;
  const fitment: InventoryInput['fitment'] = [];
  for (const row of f.fitment) {
    if (!row.make.trim() && !row.model.trim() && !row.yearFrom.trim() && !row.yearTo.trim()) continue;
    const from = whole(row.yearFrom, 1950, year);
    const to = whole(row.yearTo, 1950, year);
    if (row.make.trim().length < 2) e.fitment = 'Each car needs a make, like Hyundai';
    else if (!from.ok || !to.ok) e.fitment = `Years are like 2018 (up to ${year})`;
    else if (from.n && to.n && to.n < from.n) e.fitment = `${row.make} ${row.model}: "to" year is before "from"`;
    else fitment.push({ make: row.make.trim(), model: row.model.trim(), yearFrom: from.n, yearTo: to.n });
  }

  const variants: InventoryInput['variants'] = [];
  const names = new Set<string>();
  for (const v of f.variants) {
    const name = v.name.trim();
    if (!name && !v.sku.trim() && !(v.barcode ?? '').trim() && !v.cost.trim() && !v.id) continue;
    if (!name) { e.variants = 'Each variant needs a name, like Black or 24 inch'; continue; }
    if (names.has(name.toLowerCase())) { e.variants = `Two variants are both called "${name}"`; continue; }
    names.add(name.toLowerCase());
    if (v.sku.trim() && !CODE_RE.test(v.sku.trim())) { e.variants = `${name}: SKU can use letters, numbers, space . _ / - only`; continue; }
    // Sent every time: a variant saved without it would lose the barcode it has.
    const vBarcode = (v.barcode ?? '').replace(/\s/g, '');
    if (vBarcode && !BARCODE_RE.test(vBarcode)) { e.variants = `${name}: barcode is the number under the bars (4 to 20 characters)`; continue; }
    let costPaise: number | null = null;
    if (v.cost.trim()) {
      const r = rupeesToPaise(v.cost);
      if (!r.ok) { e.variants = `${name}: ${r.error}`; continue; }
      costPaise = r.paise;
    }
    variants.push({ ...(v.id ? { id: v.id } : {}), name, sku: v.sku.trim(), barcode: vBarcode, costPaise });
  }
  if (isNew && variants.length && openingQty) e.openingQty = 'With variants, add stock to each variant after saving';

  if (Object.keys(e).length) return { ok: false, errors: e };
  return {
    ok: true,
    openingQty: isNew && !variants.length ? openingQty : null,
    input: { sku, barcode, hsnCode, mrpPaise, warrantyMonths, warrantyNote: f.warrantyNote.trim(), weightGrams, lengthMm, widthMm, heightMm, lowStockAt, fitment, variants },
  };
}

/** "Honda City 2017–2022", "Maruti Swift 2018+", "Hyundai (all)". */
export function fitmentLabel(f: { make: string; model: string; yearFrom: number | null; yearTo: number | null }) {
  const years = f.yearFrom && f.yearTo ? `${f.yearFrom}–${f.yearTo}` : f.yearFrom ? `${f.yearFrom}+` : f.yearTo ? `up to ${f.yearTo}` : '';
  return [f.make, f.model || (years ? '' : '(all)'), years].filter(Boolean).join(' ');
}

/** The history row's words: "+10 received", "−3 sold", "Counted: 7 (−2)". */
export function moveLabel(m: { reason: string; delta: number; qtyAfter: number; qty?: number }) {
  const signed = m.delta > 0 ? `+${m.delta}` : m.delta < 0 ? `−${-m.delta}` : '0';
  const word: Record<string, string> = { opening: 'opening stock', received: 'received', sold: 'sold', returned: 'returned', damaged: 'damaged', adjust: 'adjusted', count: 'counted' };
  if (m.reason === 'transfer') return `Moved ${m.qty ?? 0} between godowns`;
  return m.reason === 'count' ? `Counted ${m.qtyAfter} (${signed})` : `${signed} ${word[m.reason] ?? m.reason}`;
}
