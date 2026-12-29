/**
 * The longer parts of the product form (RV web admin/products/edit/[id]) as
 * pure functions: models, sale and offer dates, parcel and online size, model
 * years, specifications, lists. The product body itself is built in
 * lib/catalogueForms productBody; both are tested in tests/productParts.test.ts.
 *
 * The limits are the server's own, copied from RV web's helpers (shippingSize,
 * shippingClass, vehicleFitYears, VariantsEditor); the server checks again.
 */
import type {
  CatalogueProduct, FitYearRow, ListedSize, ProductVariant, ShippingClass, ShippingSize, StockStatus, VariantBody,
} from '../api/catalogue';
import type { PickedFile } from './attachments';

/** "1,299.50" → 1299.5; null when it is not a plain amount. */
export function amountOf(s: string): number | null {
  const t = s.replace(/[,\s₹]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}
const text = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '');

// ── models (RV web VariantsEditor) ───────────────────────────────────────────

export type ModelDraft = {
  /** The model's own id, or a local one for a new row. Only used by the screen's list. */
  key: string;
  /** The saved model; missing for a new one. Every field the phone does not show is sent back from here. */
  saved?: ProductVariant;
  label: string;
  price: string;
  originalPrice: string;
  stock: StockStatus;
  sku: string;
  imageKey: string;
  /** A photo chosen for this model, uploaded when the product is saved. */
  photo?: PickedFile;
};

let seq = 0;
export const newModel = (): ModelDraft => ({ key: `new:${(seq += 1)}`, label: '', price: '', originalPrice: '', stock: 'in', sku: '', imageKey: '' });

const stockOfModel = (v: ProductVariant): StockStatus => v.stock ?? 'in';
export const modelDraftOf = (v: ProductVariant, i: number): ModelDraft => ({
  key: v._id ?? `saved:${i}`, saved: v, label: v.label ?? '', price: text(v.price), originalPrice: v.originalPrice ? text(v.originalPrice) : '',
  stock: stockOfModel(v), sku: v.sku ?? '', imageKey: v.imageKey ?? '',
});

/** The drop-down's label shoppers see; "models" for a product that has none yet (RV web's placeholder). */
export const attributeNameOf = (p: Pick<CatalogueProduct, 'variants'>) => p.variants?.[0]?.attributes?.[0]?.name || 'models';

/**
 * Why the models cannot be changed on the phone ('' = they can). The server
 * replaces all the models at once and does not keep a model's own sale end
 * date, so saving such a product would silently end that sale.
 */
export function modelsLocked(p: Pick<CatalogueProduct, 'variants'>): string {
  return (p.variants ?? []).some((v) => v.saleEndsAt)
    ? 'One of these models has its own sale end date, and saving the models would remove it. So the models can only be looked at here.'
    : '';
}

const modelEdited = (d: ModelDraft) => {
  if (!d.saved) return true;
  const was = modelDraftOf(d.saved, 0);
  return !!d.photo || d.label.trim() !== was.label.trim() || amountOf(d.price) !== amountOf(was.price) || d.originalPrice.trim() !== was.originalPrice.trim()
    || d.stock !== was.stock || d.sku.trim() !== was.sku.trim() || d.imageKey !== was.imageKey;
};
/** A row somebody added and left empty is not a model. */
const blank = (d: ModelDraft) => !d.saved && !d.label.trim() && !d.price.trim() && !d.originalPrice.trim() && !d.sku.trim() && !d.photo;

export type ModelErrors = Record<string, { label?: string; price?: string; originalPrice?: string; sku?: string }>;

export function modelErrors(models: ModelDraft[]): ModelErrors {
  const out: ModelErrors = {};
  for (const d of models) {
    if (blank(d) || !modelEdited(d)) continue;
    const e: ModelErrors[string] = {};
    const price = amountOf(d.price);
    if (!d.label.trim()) e.label = 'Type the model name.';
    if (price === null) e.price = 'Type the price in rupees, e.g. 12999.';
    if (d.originalPrice.trim()) {
      const mrp = amountOf(d.originalPrice);
      if (mrp === null) e.originalPrice = 'Type the MRP in rupees, or leave it empty.';
      else if (price !== null && !(mrp > price)) e.originalPrice = 'The MRP must be higher than the price, or it will not show a discount.';
    }
    if (Object.keys(e).length) out[d.key] = e;
  }
  return out;
}

export const modelsEdited = (models: ModelDraft[], attributeName: string, saved: Pick<CatalogueProduct, 'variants'>): boolean =>
  models.some((d) => !blank(d) && modelEdited(d)) || (attributeName.trim() !== attributeNameOf(saved) && !!(saved.variants ?? []).length);

/**
 * All the models, as the server wants them: it replaces the whole list, so every
 * saved model goes back with every field it had (its id, its link to the old
 * shop, its photo, its sale price), and only what was typed is different.
 */
export function modelsBody(models: ModelDraft[], attributeName: string): VariantBody[] {
  const name = attributeName.trim() || 'option';
  return models.filter((d) => !blank(d)).map((d) => {
    const s = d.saved;
    const label = d.label.trim();
    const edited = modelEdited(d);
    const attributes = s?.attributes?.length
      ? s.attributes.map((a, i) => ({ name: i === 0 ? name : a.name ?? '', option: i === 0 && label !== s.label.trim() ? label : a.option ?? '' }))
      : [{ name, option: label }];
    return {
      ...(s?._id ? { _id: s._id } : {}),
      ...(s?.wpVariationId != null ? { wpVariationId: s.wpVariationId } : {}),
      label,
      attributes,
      price: s && !edited ? s.price : amountOf(d.price) ?? 0,
      originalPrice: s && !edited ? s.originalPrice ?? null : amountOf(d.originalPrice),
      ...(s?.salePrice != null ? { salePrice: s.salePrice } : {}),
      stock: d.stock,
      ...(d.sku.trim() ? { sku: d.sku.trim() } : {}),
      ...(d.imageKey ? { imageKey: d.imageKey } : {}),
    };
  });
}

/** What changes on each model, in words with the old and the new money. */
export function modelsSummary(body: VariantBody[], saved: ProductVariant[] | undefined): string[] {
  const was = new Map((saved ?? []).map((v) => [v._id, v]));
  const money = (n: number | null | undefined) => (n ? `₹${n}` : 'none');
  const out: string[] = [];
  for (const v of body) {
    const s = v._id ? was.get(v._id) : undefined;
    if (!s) { out.push(`new model ${v.label} at ₹${v.price}${v.originalPrice ? ` (MRP ₹${v.originalPrice})` : ''}`); continue; }
    if (v.price !== s.price) out.push(`${v.label} price from ₹${s.price} to ₹${v.price}`);
    if ((v.originalPrice ?? 0) !== (s.originalPrice ?? 0)) out.push(`${v.label} MRP from ${money(s.originalPrice)} to ${money(v.originalPrice)}`);
    if (v.stock !== stockOfModel(s)) out.push(`${v.label} stock changed`);
    if (v.label !== s.label.trim() || (v.sku ?? '') !== (s.sku ?? '') || (v.imageKey ?? '') !== (s.imageKey ?? '')) out.push(`${v.label} details`);
  }
  return out;
}

// ── parcel size and online size (RV web lib/shippingSize, lib/shippingClass) ──

export type SizeKey = 'weightKg' | 'lengthCm' | 'breadthCm' | 'heightCm';
export const SIZE_KEYS: readonly SizeKey[] = ['weightKg', 'lengthCm', 'breadthCm', 'heightCm'];
export const SIZE_LABELS: Record<SizeKey, string> = { weightKg: 'Weight (kg)', lengthCm: 'Length (cm)', breadthCm: 'Width (cm)', heightCm: 'Height (cm)' };
const SIZE_LIMITS: Record<SizeKey, { min: number; max: number }> = {
  weightKg: { min: 0.01, max: 500 }, lengthCm: { min: 0.5, max: 400 }, breadthCm: { min: 0.5, max: 400 }, heightCm: { min: 0.5, max: 400 },
};
export type SizeDraft = Record<SizeKey, string>;
export type ListedDraft = SizeDraft & { sourceUrl: string; estimated: boolean };

export const sizeDraftOf = (s?: ShippingSize | null): SizeDraft => ({
  weightKg: text(s?.weightKg), lengthCm: text(s?.lengthCm), breadthCm: text(s?.breadthCm), heightCm: text(s?.heightCm),
});
export const listedDraftOf = (s?: ListedSize | null): ListedDraft => ({ ...sizeDraftOf(s), sourceUrl: s?.sourceUrl ?? '', estimated: s?.estimated === true });

export function sizeError(key: SizeKey, raw: string): string | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  if (!Number.isFinite(n)) return 'Numbers only.';
  const { min, max } = SIZE_LIMITS[key];
  const unit = key === 'weightKg' ? 'kg' : 'cm';
  if (n < min) return `At least ${min} ${unit}.`;
  if (n > max) return `At most ${max} ${unit}.`;
  return undefined;
}
export const firstSizeError = (d: SizeDraft): string | undefined => {
  for (const k of SIZE_KEYS) { const e = sizeError(k, d[k]); if (e) return `${SIZE_LABELS[k]}: ${e}`; }
  return undefined;
};
export function sourceUrlError(raw: string): string | undefined {
  const v = raw.trim();
  if (!v) return undefined;
  if (v.length > 500) return 'At most 500 characters.';
  return /^https?:\/\/\S+$/i.test(v) ? undefined : 'Paste the full link, starting with https://';
}
/** Empty = null, so clearing a box really clears it. */
export const sizeBody = (d: SizeDraft): Record<SizeKey, number | null> => {
  const n = (s: string) => (s.trim() ? Number(s.trim()) : null);
  return { weightKg: n(d.weightKg), lengthCm: n(d.lengthCm), breadthCm: n(d.breadthCm), heightCm: n(d.heightCm) };
};
export const listedBody = (d: ListedDraft) => ({ ...sizeBody(d), sourceUrl: d.sourceUrl.trim() || null, estimated: d.estimated });

/** '' = Automatic: the server picks the class from the sizes. */
export type SizeClassChoice = '' | ShippingClass;
export const SIZE_CLASS_OPTIONS: { value: ShippingClass; label: string }[] = [
  { value: 'small', label: 'Small: up to 2 kg' },
  { value: 'medium', label: 'Medium: up to 10 kg' },
  { value: 'large', label: 'Large: up to 30 kg' },
  { value: 'xl', label: 'XL: over 30 kg, quote after the order' },
];
/** Only a person's choice shows as chosen; a worked-out class reads as Automatic. */
export const sizeClassChoice = (p: Pick<CatalogueProduct, 'shippingClass' | 'shippingClassSource'>): SizeClassChoice =>
  (p.shippingClassSource === 'manual' && p.shippingClass ? p.shippingClass : '');

// ── model years per vehicle (RV web lib/vehicleFitYears) ─────────────────────

export type YearsDraft = Record<string, { from: string; to: string }>;
export const MIN_FIT_YEAR = 1950;
const idOfVehicle = (v: FitYearRow['vehicle']) => (typeof v === 'object' && v ? v._id : String(v));

export function yearsDraftOf(rows?: FitYearRow[] | null): YearsDraft {
  const out: YearsDraft = {};
  for (const r of rows ?? []) if (r?.yearFrom != null) out[idOfVehicle(r.vehicle)] = { from: String(r.yearFrom), to: r.yearTo == null ? '' : String(r.yearTo) };
  return out;
}
const yearOf = (s: string): number | null => (s.trim() ? (/^\d{4}$/.test(s.trim()) ? Number(s.trim()) : NaN) : null);

/** The first problem, naming the vehicle; undefined when fine (empty is fine: years not known). */
export function yearsError(vehicles: string[], years: YearsDraft, nameOf: (id: string) => string, now: Date = new Date()): string | undefined {
  const max = now.getFullYear() + 1;
  for (const id of vehicles) {
    const y = years[id];
    if (!y || (!y.from.trim() && !y.to.trim())) continue;
    const from = yearOf(y.from);
    const to = yearOf(y.to);
    if (from === null) return `${nameOf(id)}: type the first model year.`;
    for (const n of [from, to]) if (n !== null && (Number.isNaN(n) || n < MIN_FIT_YEAR || n > max)) return `${nameOf(id)}: years must be 4 digits from ${MIN_FIT_YEAR} to ${max}.`;
    if (to !== null && to < from) return `${nameOf(id)}: the last year cannot be before the first year.`;
  }
  return undefined;
}
/** Only the picked vehicles that have a first year. An empty last year means "onwards". */
export function yearsBody(vehicles: string[], years: YearsDraft): { vehicle: string; yearFrom: number; yearTo: number | null }[] {
  return [...vehicles].sort().flatMap((id) => {
    const from = years[id] ? yearOf(years[id].from) : null;
    return from === null ? [] : [{ vehicle: id, yearFrom: from, yearTo: yearOf(years[id].to) }];
  });
}

// ── specifications, lists, tags, returns ─────────────────────────────────────

export type SpecDraft = { key: string; value: string };
/** RV web's rule: a row with either side empty is not sent. */
export const specsBody = (rows: SpecDraft[]): SpecDraft[] => rows.map((s) => ({ key: s.key.trim(), value: s.value.trim() })).filter((s) => s.key && s.value);
export const linesBody = (rows: string[]): string[] => rows.map((s) => s.trim()).filter(Boolean);
export const tagsBody = (s: string): string[] => s.split(',').map((t) => t.trim()).filter(Boolean);

export const RETURN_REASONS = [
  { value: 'electrical', label: 'Electrical / electronic' },
  { value: 'custom', label: 'Custom / made-to-order' },
  { value: 'imported', label: 'Imported / special-order' },
  { value: 'installed', label: 'Installed / fitted' },
];
