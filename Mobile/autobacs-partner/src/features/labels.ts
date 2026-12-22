/**
 * Printed barcode labels: the pure parts of the Print labels screen. The server
 * checks every item again and draws the PDF; this only builds the request and
 * explains the choices.
 */
import type { LabelFormat, LabelItem, LabelUnits, Listing } from '../api/types';

export const LABEL_MAX_COPIES = 200;
export const LABEL_MAX_ITEMS = 50;

export const FORMATS: { value: LabelFormat; label: string; perSheet: number; hint: string }[] = [
  { value: 'a4-24', label: 'A4 · 24 labels', perSheet: 24, hint: 'A4 sticker sheet, 3 × 8 labels of 63.5 × 33.9 mm. Fits long names and the MRP.' },
  { value: 'a4-65', label: 'A4 · 65 small', perSheet: 65, hint: 'A4 sticker sheet, 5 × 13 labels of 38.1 × 21.2 mm. For small parts; long codes may not fit.' },
  { value: 'roll-50x25', label: 'Label printer', perSheet: 1, hint: 'Thermal label printer with 50 × 25 mm labels, one label per page.' },
];

export const formatOf = (f: LabelFormat) => FORMATS.find((x) => x.value === f) ?? FORMATS[0];

/** One printable row on the screen: a product, or one of its variants. */
export type LabelRow = LabelItem & { title: string; variantName: string; code: string };

/** What the scanner matches, so what the label carries: barcode, else SKU. */
export const codeOf = (l: Pick<Listing, 'barcode' | 'sku'>, v?: { barcode: string; sku: string } | null) =>
  (v ? v.barcode || v.sku : l.barcode || l.sku) || '';

/** A product becomes one row; a product with variants becomes one row per variant. */
export function rowsFor(l: Listing, copies = 1, variantId: string | null = null): LabelRow[] {
  const base = { listingId: l.id, title: l.title, copies: clampCopies(copies) };
  if (!l.variants.length) return [{ ...base, variantId: null, variantName: '', code: codeOf(l) }];
  const vs = variantId ? l.variants.filter((v) => v.id === variantId) : l.variants;
  return vs.map((v) => ({ ...base, variantId: v.id, variantName: v.name, code: codeOf(l, v) }));
}

export const clampCopies = (n: number) => Math.min(LABEL_MAX_COPIES, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));

const rowKey = (r: Pick<LabelItem, 'listingId' | 'variantId'>) => `${r.listingId}:${r.variantId ?? ''}`;

/** Add rows, adding copies to a row that is already there. */
export function mergeRows(rows: LabelRow[], add: LabelRow[]): LabelRow[] {
  const out = rows.map((r) => ({ ...r }));
  for (const a of add) {
    const hit = out.find((r) => rowKey(r) === rowKey(a));
    if (hit) hit.copies = clampCopies(hit.copies + a.copies);
    else out.push({ ...a });
  }
  return out;
}

export const sameRow = (a: Pick<LabelItem, 'listingId' | 'variantId'>, b: Pick<LabelItem, 'listingId' | 'variantId'>) => rowKey(a) === rowKey(b);

/** Labels and sheets (pages) for this request. `skip` = labels already used on the first sheet. */
export function sheetCount(rows: Pick<LabelItem, 'copies'>[], format: LabelFormat, skip: number) {
  const per = formatOf(format).perSheet;
  const labels = rows.reduce((n, r) => n + r.copies, 0);
  const used = per > 1 ? skip : 0;
  return { labels, pages: labels ? Math.ceil((used + labels) / per) : 0 };
}

// ── the screen's `units` param: "move:<id>", "listing:<id>" or "ids:a,b,…" ──
export const LABEL_MAX_UNIT_IDS = 100;

export const unitsParam = (u: LabelUnits) =>
  'moveId' in u ? `move:${u.moveId}` : 'listingId' in u ? `listing:${u.listingId}` : `ids:${u.ids.slice(0, LABEL_MAX_UNIT_IDS).join(',')}`;

/** null = not a unit request (or a damaged one): the screen prints products as usual. */
export function parseUnitsParam(param: string | string[] | undefined): LabelUnits | null {
  const text = Array.isArray(param) ? param[0] : param;
  const at = text ? text.indexOf(':') : -1;
  if (!text || at < 0) return null;
  const kind = text.slice(0, at);
  const rest = text.slice(at + 1).split(',').filter((s) => ID.test(s) || DEMO_ID.test(s));
  if (!rest.length) return null;
  if (kind === 'move') return { moveId: rest[0] };
  if (kind === 'listing') return { listingId: rest[0] };
  return kind === 'ids' ? { ids: rest.slice(0, LABEL_MAX_UNIT_IDS) } : null;
}

// ── the screen's `items` param: "listingId:variantId:copies,…" ──────────────
const ID = /^[a-f0-9]{24}$/i;
const DEMO_ID = /^[a-z0-9-]{1,40}$/i; // the demo uses short ids

/** Parse what another screen passed in. Bad pieces are dropped, never guessed. */
export function parseItemsParam(param: string | string[] | undefined): LabelItem[] {
  const text = Array.isArray(param) ? param[0] : param;
  if (!text) return [];
  const out: LabelItem[] = [];
  for (const piece of String(text).split(',').slice(0, LABEL_MAX_ITEMS)) {
    const [listingId = '', variantId = '', n = '1'] = piece.split(':');
    const ok = (s: string) => ID.test(s) || DEMO_ID.test(s);
    if (!ok(listingId) || (variantId && !ok(variantId))) continue;
    const copies = Number(n);
    if (!Number.isInteger(copies) || copies < 1) continue;
    out.push({ listingId, variantId: variantId || null, copies: clampCopies(copies) });
  }
  return out;
}

export const itemsParam = (items: LabelItem[]) =>
  items.slice(0, LABEL_MAX_ITEMS).map((i) => `${i.listingId}:${i.variantId ?? ''}:${clampCopies(i.copies)}`).join(',');
