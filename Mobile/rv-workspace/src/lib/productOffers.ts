/**
 * What is saved apart from the product form (RV web FestivalOfferSettingPanel,
 * FestivalOfferBulkBar, ShippingClassBulkBar, OldLinkTarget): the Diwali offer
 * of a product and its models, the size class of many products, and where a
 * switched-off product's old link goes. Pure, tested in tests/productOffers.test.ts.
 * No price is worked out here: the server applies the offer.
 */
import type {
  ProductBulkResult, CatalogueProduct, FestivalChoice, FestivalMode, FestivalVariantSetting, ShippingClass, VariantFestivalChoice,
} from '../api/catalogue';
import { festivalSettingLabel, SHIPPING_CLASS_LABELS } from './catalogueForms';

export const MAX_BULK = 200;
export const PERCENT_ERROR = 'Enter a whole number from 1 to 30.';
export function parsePercent(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 30 ? n : null;
}

export const FESTIVAL_OPTIONS: { value: FestivalMode; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'none', label: 'No Diwali offer' },
  { value: 'custom', label: 'Custom %' },
];
export const MODEL_FESTIVAL_OPTIONS: { value: FestivalMode; label: string }[] = [
  { value: 'auto', label: 'Automatic (by this model’s price)' },
  { value: 'none', label: 'No Diwali offer' },
  { value: 'custom', label: 'Custom %' },
];

/** '' for a model = "Same as product". */
export type FestivalRow = { mode: FestivalMode | ''; percent: string };
export type FestivalDraft = { mode: FestivalMode; percent: string; models: Record<string, FestivalRow> };

const entryOf = (p: CatalogueProduct, id: string): FestivalVariantSetting | undefined => (p.festivalOfferVariantSettings ?? []).find((e) => String(e.variantId) === id);
const rowOf = (e: FestivalVariantSetting | undefined): FestivalRow => (e ? { mode: e.mode, percent: e.percent != null ? String(e.percent) : '' } : { mode: '', percent: '' });
const savedModels = (p: CatalogueProduct) => (p.productType === 'variable' ? p.variants ?? [] : []).flatMap((v) => (v._id ? [{ id: v._id, label: v.label }] : []));

export function festivalDraftOf(p: CatalogueProduct): FestivalDraft {
  const s = p.festivalOfferSetting;
  return {
    mode: s?.mode ?? 'auto', percent: s?.percent != null ? String(s.percent) : '',
    models: Object.fromEntries(savedModels(p).map((m) => [m.id, rowOf(entryOf(p, m.id))])),
  };
}

export const choiceLabel = (mode: FestivalMode | '', percent: string | number | null | undefined) =>
  (mode === '' ? 'Same as product' : mode === 'auto' ? 'Automatic' : festivalSettingLabel(mode === 'none' ? { mode } : { mode, percent: Number(percent) }));

/** What to send, and each change from and to. `choice` is null when nothing changed or something is wrong. */
export function festivalSave(d: FestivalDraft, p: CatalogueProduct): { choice: FestivalChoice | null; error: string; changes: string[] } {
  const was = festivalDraftOf(p);
  const changes: string[] = [];
  let error = '';
  const read = (mode: FestivalMode | '', text: string, name: string) => {
    if (mode !== 'custom') return null;
    const n = parsePercent(text);
    if (n === null && !error) error = name ? `${name}: ${PERCENT_ERROR}` : PERCENT_ERROR;
    return n;
  };
  const compare = (name: string, now: FestivalRow, old: FestivalRow) => {
    const from = choiceLabel(old.mode, old.percent);
    const to = choiceLabel(now.mode, now.percent.trim());
    if (from !== to) changes.push(`${name} from ${from} to ${to}`);
  };
  const percent = read(d.mode, d.percent, '');
  compare('Diwali offer', d, was);
  const models: VariantFestivalChoice[] = savedModels(p).map((m) => {
    const row = d.models[m.id] ?? { mode: '', percent: '' };
    const n = read(row.mode, row.percent, m.label);
    compare(m.label, row, was.models[m.id]);
    return { variantId: m.id, mode: row.mode || 'inherit', ...(n !== null ? { percent: n } : {}) };
  });
  if (error || !changes.length) return { choice: null, error, changes };
  return { choice: { mode: d.mode, ...(percent !== null ? { percent } : {}), variants: models }, error, changes };
}

/** RV web's rule: a product with no models and no per-model entries uses the shared one-setting request. */
export const festivalOnProductOnly = (p: CatalogueProduct) => !savedModels(p).length && !(p.festivalOfferVariantSettings ?? []).length;

/** What this save depends on; compared with a fresh copy just before saving. */
export const festivalState = (p: CatalogueProduct) =>
  JSON.stringify([p.festivalOfferSetting?.mode ?? null, p.festivalOfferSetting?.percent ?? null, savedModels(p).map((m) => [m.id, rowOf(entryOf(p, m.id))])]);

// ── many products at once ────────────────────────────────────────────────────

/** "Automatic (3), Custom 7% (2)": what the chosen products have now. */
export function nowWords(labels: string[]): string {
  const count = new Map<string, number>();
  for (const l of labels) count.set(l, (count.get(l) ?? 0) + 1);
  return [...count].map(([l, n]) => `${l} (${n})`).join(', ');
}
export function bulkQuestion(what: 'Diwali offer' | 'size class', labels: string[], to: string): string {
  const n = labels.length;
  return `Change the ${what} of ${n} product${n === 1 ? '' : 's'} from ${nowWords(labels)} to ${to}?${
    what === 'Diwali offer' ? ' It changes what customers pay while the Diwali discount is on.' : ' It can change the packing and delivery charge.'}`;
}
export function bulkResult(r: ProductBulkResult): string {
  return [`${r.updated} updated`, r.unchanged ? `${r.unchanged} already set` : '', r.notFound.length ? `${r.notFound.length} could not be found` : ''].filter(Boolean).join(', ');
}
export const SIZE_CLASS_CHOICES: { value: ShippingClass | 'auto'; label: string }[] = [
  ...(Object.entries(SHIPPING_CLASS_LABELS) as [ShippingClass, string][]).map(([value, label]) => ({ value, label })),
  { value: 'auto', label: 'Automatic (from each product’s size)' },
];

// ── the old link of a switched-off product ───────────────────────────────────

export type LinkMode = 'default' | 'product' | 'category';
export const linkMode = (to: string | null): LinkMode => (to?.startsWith('/products/') ? 'product' : to?.startsWith('/categories/') ? 'category' : 'default');
