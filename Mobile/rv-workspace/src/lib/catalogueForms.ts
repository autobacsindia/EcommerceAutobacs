/**
 * The catalogue and content forms on the phone (products, brands, categories,
 * vehicles, blog posts, page SEO) as pure functions: the form's starting
 * values from the saved entity, the checks, and the exact body to send.
 * Tested in tests/catalogueForms.test.ts.
 *
 * Three rules hold for every form here:
 *  1. ONLY WHAT CHANGED IS SENT. Each endpoint takes a partial update and none
 *     has a version guard, so a field the person did not touch is never sent —
 *     it cannot overwrite a change someone made meanwhile on RV web.
 *  2. SEO NOT EDITED → NOT SENT. The server replaces the whole `seo` subdoc
 *     whenever the key is present, so when it IS edited the full object goes,
 *     every field the phone did not touch carried over from the saved value.
 *  3. NO MONEY IS WORKED OUT HERE. Price and MRP go as typed; the server is the
 *     pricing authority (it derives the price range, applies offers at checkout).
 *     Stock is the coarse in / low / out / backorder status — no quantities.
 */
import { ApiError } from '../api/http';
import type { PickedFile } from './attachments';
import type {
  Brand, CatalogueProduct, CategoryRow, FestivalSetting, FormFields, Post, PostBody, ProductBody, ProductImage, ProductType, Seo, SeoReview, SeoReviewStatus,
  ShippingClass, StockStatus, Vehicle,
} from '../api/catalogue';

export type Errors<K extends string = string> = Partial<Record<K, string>>;

// ── shared ───────────────────────────────────────────────────────────────────

export const STALE_TEXT = 'Someone changed this while you were editing. Reload to see their change, then make yours again.';
export const NOTHING_CHANGED = 'Nothing has changed yet.';

/** The server's own field messages (validateRequest `errors: [{ field, message }]`), by field. */
export function fieldErrorsOf(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !Array.isArray(err.extra.errors)) return {};
  const out: Record<string, string> = {};
  for (const e of err.extra.errors as { field?: unknown; message?: unknown }[]) {
    if (typeof e?.field === 'string' && typeof e.message === 'string' && !out[e.field]) out[e.field] = e.message;
  }
  return out;
}

/**
 * The line under the Save button. A 409 is "someone got there first": the
 * server's own words when it gave any (e.g. "Another post already uses this
 * URL."), else the reload hint.
 */
export function saveErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return err.message && !/^Something went wrong/.test(err.message) ? err.message : STALE_TEXT;
    return err.message;
  }
  return err instanceof Error && err.message ? err.message : 'Could not save. Please try again.';
}

/** Thrown by a save when the fresh copy differs from the one the form started from. */
export class StaleError extends Error {
  constructor() { super(STALE_TEXT); this.name = 'StaleError'; }
}

/**
 * Which of `keys` the server's fresh copy has changed since the form loaded.
 * `read` pulls a comparable value for one key (ids, not populated documents).
 */
export function changedSince<E, K extends string>(loaded: E, fresh: E, keys: readonly K[], read: (e: E, key: K) => unknown): K[] {
  return keys.filter((k) => JSON.stringify(read(loaded, k) ?? null) !== JSON.stringify(read(fresh, k) ?? null));
}

export const idOf = (r: string | { _id: string } | null | undefined): string => (typeof r === 'string' ? r : r?._id ?? '');
const ids = (rs: (string | { _id: string })[] | null | undefined): string[] => (rs ?? []).map(idOf).filter(Boolean);
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/** RV web's slug rule (lowercase letters, numbers, hyphens). */
export function slugify(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
const SLUG = /^[a-z0-9-]+$/;

/** "1,299.50" → 1299.5; null when it is not a plain amount. */
export function amountOf(s: string): number | null {
  const t = s.replace(/[,\s₹]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

// ── SEO (RV web components/admin/SeoPanel) ───────────────────────────────────

export type SeoDraft = Required<Seo>;
export const EMPTY_SEO: SeoDraft = { metaTitle: '', metaDescription: '', canonical: '', ogImage: '', noindex: false, focusKeyword: '' };
/** seoSchema maxlengths (the server trims to these). */
export const SEO_CAPS = { metaTitle: 70, metaDescription: 200, focusKeyword: 100, canonical: 500, ogImage: 1000 } as const;
const SEO_TEXT = ['metaTitle', 'metaDescription', 'canonical', 'ogImage', 'focusKeyword'] as const;

/** The form value for a saved `seo` (may be missing or partial) — RV web toSeoFormValue. */
export function seoDraftOf(seo: Seo | null | undefined): SeoDraft {
  const out: SeoDraft = { ...EMPTY_SEO };
  for (const k of SEO_TEXT) out[k] = typeof seo?.[k] === 'string' ? (seo[k] as string) : '';
  out.noindex = seo?.noindex === true;
  return out;
}

export function seoEdited(draft: SeoDraft, saved: Seo | null | undefined): boolean {
  const was = seoDraftOf(saved);
  return SEO_TEXT.some((k) => draft[k] !== was[k]) || draft.noindex !== was.noindex;
}

const isUrlish = (s: string) => /^https?:\/\/\S+$/i.test(s) || /^\/(?!\/)\S*$/.test(s);

export function seoErrors(d: SeoDraft): Errors<keyof SeoDraft> {
  const e: Errors<keyof SeoDraft> = {};
  if (d.metaTitle.trim().length > SEO_CAPS.metaTitle) e.metaTitle = `At most ${SEO_CAPS.metaTitle} characters (Google cuts the rest).`;
  if (d.metaDescription.trim().length > SEO_CAPS.metaDescription) e.metaDescription = `At most ${SEO_CAPS.metaDescription} characters.`;
  if (d.focusKeyword.trim().length > SEO_CAPS.focusKeyword) e.focusKeyword = `At most ${SEO_CAPS.focusKeyword} characters.`;
  if (d.canonical.trim() && (!isUrlish(d.canonical.trim()) || d.canonical.trim().length > SEO_CAPS.canonical)) e.canonical = 'A page on our site, starting with / or https://.';
  if (d.ogImage.trim() && (!isUrlish(d.ogImage.trim()) || d.ogImage.trim().length > SEO_CAPS.ogImage)) e.ogImage = 'A picture address starting with https://.';
  return e;
}

/**
 * The `seo` to send: undefined when nothing was edited (the key is left out, so
 * the saved overrides stay exactly as they are); otherwise the whole object —
 * the server replaces `seo` wholesale and drops blanks, so every field goes.
 */
export function seoPayload(draft: SeoDraft, saved: Seo | null | undefined): SeoDraft | undefined {
  if (!seoEdited(draft, saved)) return undefined;
  return { ...draft };
}

// ── products (RV web admin/products/edit/[id]) ───────────────────────────────

export const STOCK_OPTIONS: { value: StockStatus; label: string }[] = [
  { value: 'in', label: 'In stock' },
  { value: 'low', label: 'Low stock' },
  { value: 'out', label: 'Out of stock' },
  { value: 'backorder', label: 'On backorder' },
];
export const STOCK_LABEL: Record<StockStatus, string> = { in: 'In stock', low: 'Low stock', out: 'Out of stock', backorder: 'On backorder' };

// ── the products list (RV web admin/products) ───────────────────────────────

export const PRODUCT_TYPES: { value: ProductType; label: string }[] = [
  { value: 'simple', label: 'Simple' },
  { value: 'variable', label: 'With models' },
  { value: 'grouped', label: 'Grouped' },
];
export const SHIPPING_CLASS_LABELS: Record<ShippingClass, string> = { small: 'Small', medium: 'Medium', large: 'Large', xl: 'XL' };
export const SEO_REVIEW: Record<SeoReviewStatus, { label: string; tone: 'info' | 'warn' | 'ok' }> = {
  todo: { label: 'Needs check', tone: 'info' },
  in_progress: { label: 'Working', tone: 'warn' },
  done: { label: 'Completed', tone: 'ok' },
};
/** Never marked = "Needs check", as RV web reads it. */
export const seoReviewStatus = (r?: SeoReview | null): SeoReviewStatus => (r?.status && r.status in SEO_REVIEW ? r.status : 'todo');
/** "Automatic", "No offer", "Custom 7%": RV web's words. */
export function festivalSettingLabel(s?: FestivalSetting | null): string {
  if (!s) return 'Automatic';
  return s.mode === 'none' ? 'No offer' : `Custom ${s.percent}%`;
}
/** The size class, and whether the server worked it out from the sizes. */
export const sizeClassLabel = (p: Pick<CatalogueProduct, 'shippingClass' | 'shippingClassSource'>) =>
  (p.shippingClass ? `${SHIPPING_CLASS_LABELS[p.shippingClass]}${p.shippingClassSource === 'auto' ? ' (automatic)' : ''}` : 'Not set');

const SHOP = 'https://autobacsindia.com';
/** The product's page on the website. null for a draft: it has none. */
export const productUrl = (p: Pick<CatalogueProduct, 'slug' | 'isActive'>): string | null =>
  (p.isActive !== false && p.slug ? `${SHOP}/products/${encodeURIComponent(p.slug)}` : null);

/** RV web lib/stock getStockStatus: a legacy numeric stock reads as a status. */
export function stockOf(s: CatalogueProduct['stock']): StockStatus {
  if (s === 'in' || s === 'low' || s === 'out' || s === 'backorder') return s;
  if (typeof s === 'number') return s <= 0 ? 'out' : s <= 5 ? 'low' : 'in';
  return 'in';
}

/**
 * One picture in the gallery editor. `key` is the server's image key: public_id,
 * else the URL. A picture chosen on the phone carries its `file` and a local key
 * until the save uploads it (as RV web does: nothing reaches storage if the edit
 * is abandoned); resolveGallery then swaps in what storage answered.
 */
export type GalleryItem = { key: string; url: string; isNew: boolean; variantOwned: boolean; file?: PickedFile };
export const imageKey = (img: Pick<ProductImage, 'public_id' | 'url'>): string => img.public_id || img.url || '';
export const MAX_NEW_IMAGES = 24;

export type ProductDraft = {
  name: string;
  shortDescription: string;
  price: string;
  originalPrice: string;
  stock: StockStatus;
  isActive: boolean;
  brand: string;
  categories: string[];
  vehicles: string[];
  gallery: GalleryItem[];
  primaryKey: string | null;
  seo: SeoDraft;
};
export type ProductField = 'name' | 'shortDescription' | 'price' | 'originalPrice' | 'stock' | 'isActive' | 'brand' | 'categories' | 'vehicles' | 'images' | 'seo';

const typeOf = (p: Pick<CatalogueProduct, 'productType'>): ProductType => p.productType ?? 'simple';
/** A product with models keeps its prices and stock per model — set on RV web. */
export const hasModels = (p: Pick<CatalogueProduct, 'productType'>) => typeOf(p) === 'variable';

function galleryOf(p: CatalogueProduct): { gallery: GalleryItem[]; primaryKey: string | null } {
  const images = (p.images ?? []).filter((i) => i && imageKey(i));
  const gallery = images.map((i) => ({ key: imageKey(i), url: i.url, isNew: false, variantOwned: i.variantOwned === true }));
  const primary = images.find((i) => i.isPrimary) ?? images[0];
  return { gallery, primaryKey: primary ? imageKey(primary) : null };
}

export function productDraftOf(p: CatalogueProduct): ProductDraft {
  return {
    name: p.name ?? '',
    shortDescription: p.shortDescription ?? '',
    price: p.price != null ? String(p.price) : '',
    originalPrice: p.originalPrice != null ? String(p.originalPrice) : '',
    stock: stockOf(p.stock),
    isActive: p.isActive !== false,
    brand: p.brand ?? '',
    categories: ids(p.categories),
    vehicles: ids(p.compatibleVehicles),
    ...galleryOf(p),
    seo: seoDraftOf(p.seo),
  };
}

/** Comparable values per field, for "what changed" and "did someone else change it". */
export function productValue(p: CatalogueProduct, f: ProductField): unknown {
  switch (f) {
    case 'name': return p.name ?? '';
    case 'shortDescription': return p.shortDescription ?? '';
    case 'price': return p.price ?? null;
    case 'originalPrice': return p.originalPrice ?? null;
    case 'stock': return stockOf(p.stock);
    case 'isActive': return p.isActive !== false;
    case 'brand': return p.brand ?? '';
    case 'categories': return [...ids(p.categories)].sort();
    case 'vehicles': return [...ids(p.compatibleVehicles)].sort();
    case 'images': { const g = galleryOf(p); return [g.gallery.map((i) => i.key), g.primaryKey]; }
    case 'seo': return seoDraftOf(p.seo);
  }
}

/** The gallery with each just-chosen picture swapped for its uploaded reference (key = public_id). */
export function resolveGallery(d: ProductDraft, uploaded: Map<string, { url: string; publicId: string }>): ProductDraft {
  const swap = (key: string | null) => (key && uploaded.get(key)?.publicId) || key;
  return {
    ...d,
    gallery: d.gallery.map((i) => {
      const up = uploaded.get(i.key);
      return up ? { key: up.publicId, url: up.url, isNew: true, variantOwned: false } : i;
    }),
    primaryKey: swap(d.primaryKey),
  };
}

/** A sale countdown (set on RV web) is running: its end date is still ahead. */
export const saleRunning = (p: Pick<CatalogueProduct, 'saleEndsAt'>, now: number = Date.now()) => !!p.saleEndsAt && Date.parse(p.saleEndsAt) > now;

/**
 * The PUT /products/:id body with only what changed, or null with the reasons.
 * When the price is sent, `productType` goes with it: the server only derives
 * the price range (priceMin / priceMax, used by listings and search) when the
 * type is in the same request.
 */
export function productBody(d: ProductDraft, saved: CatalogueProduct, now: number = Date.now()): { body: ProductBody | null; errors: Errors<ProductField | 'gallery'>; changed: ProductField[] } {
  const e: Errors<ProductField | 'gallery'> = {};
  const was = productDraftOf(saved);
  const body: ProductBody = {};
  const changed: ProductField[] = [];
  const mark = (f: ProductField) => changed.push(f);

  if (d.name.trim() !== was.name.trim()) {
    mark('name');
    if (d.name.trim().length < 3) e.name = 'At least 3 characters.';
    else body.name = d.name.trim();
  }
  if (d.shortDescription.trim() !== was.shortDescription.trim()) {
    mark('shortDescription');
    if (d.shortDescription.trim().length > 200) e.shortDescription = 'At most 200 characters.';
    else body.shortDescription = d.shortDescription.trim();
  }

  if (!hasModels(saved)) {
    const price = amountOf(d.price);
    const mrp = d.originalPrice.trim() ? amountOf(d.originalPrice) : null;
    // "38,999" for a saved 38999 is not a change.
    const priceChanged = d.price.trim() !== was.price.trim() && price !== (saved.price ?? null);
    const mrpChanged = d.originalPrice.trim() !== was.originalPrice.trim() && (mrp === null || mrp !== (saved.originalPrice ?? null));
    if (priceChanged) {
      mark('price');
      if (price === null) e.price = 'Type the price in rupees, e.g. 12999.';
      else { body.price = price; body.productType = typeOf(saved); }
    }
    if (mrpChanged) {
      mark('originalPrice');
      // RV web never sends an empty MRP, so it cannot be cleared from the form either.
      if (!d.originalPrice.trim()) e.originalPrice = 'The MRP can’t be emptied here. Change it, or clear it on RV web.';
      else if (mrp === null) e.originalPrice = 'Type the MRP in rupees, e.g. 14999.';
      else body.originalPrice = mrp;
    }
    // The server's sale-countdown rule: while a sale runs, the MRP must stay above the price.
    if ((priceChanged || mrpChanged) && saleRunning(saved, now) && price !== null) {
      const effMrp = mrpChanged ? mrp : saved.originalPrice ?? null;
      if (effMrp === null || !(effMrp > price)) e.originalPrice = 'A sale countdown is running: the MRP must stay higher than the price.';
    }
    if (d.stock !== was.stock) { mark('stock'); body.stock = d.stock; }
  }

  if (d.isActive !== was.isActive) { mark('isActive'); body.isActive = d.isActive; }
  if (d.brand.trim() !== was.brand.trim()) { mark('brand'); body.brand = d.brand.trim(); }
  if (!sameSet(d.categories, was.categories)) {
    mark('categories');
    if (!d.categories.length) e.categories = 'Pick at least one category.';
    else body.categories = [...d.categories];
  }
  if (!sameSet(d.vehicles, was.vehicles)) { mark('vehicles'); body.compatibleVehicles = [...d.vehicles]; }

  const order = d.gallery.map((i) => i.key);
  const primary = d.primaryKey && order.includes(d.primaryKey) ? d.primaryKey : order[0] ?? null;
  const galleryChanged = order.join('\n') !== was.gallery.map((i) => i.key).join('\n') || primary !== was.primaryKey;
  if (galleryChanged) {
    mark('images');
    const fresh = d.gallery.filter((i) => i.isNew);
    if (fresh.length > MAX_NEW_IMAGES) e.gallery = `At most ${MAX_NEW_IMAGES} new pictures in one save.`;
    if (!d.gallery.length && was.gallery.length) e.gallery = 'Keep at least one picture.';
    if (fresh.length) body.uploadedImages = fresh.map((i) => ({ url: i.url, public_id: i.key }));
    const kept = new Set(order);
    const removed = was.gallery.filter((i) => !kept.has(i.key)).map((i) => i.key);
    if (removed.length) body.deletePublicIds = removed;
    if (order.length) body.imageOrder = order;
    if (primary) body.primaryImage = primary;
  }

  const seo = seoPayload(d.seo, saved.seo);
  if (seo) {
    mark('seo');
    const se = seoErrors(d.seo);
    if (Object.keys(se).length) e.seo = Object.values(se)[0];
    else body.seo = seo;
  }

  if (Object.keys(e).length || !changed.length) return { body: null, errors: e, changed };
  return { body, errors: e, changed };
}

/** Plain words for the confirm question: what this save changes on the live website. */
export function productSummary(b: ProductBody, saved: CatalogueProduct): string {
  const parts: string[] = [];
  if (b.price !== undefined) parts.push(`price ₹${saved.price} → ₹${b.price}`);
  if (b.originalPrice !== undefined) parts.push(`MRP → ₹${b.originalPrice}`);
  if (b.stock !== undefined) parts.push(`stock → ${STOCK_LABEL[b.stock].toLowerCase()}`);
  if (b.isActive !== undefined) parts.push(b.isActive ? 'switched ON (visible on the website)' : 'switched OFF (hidden from the website)');
  const other = ['name', 'shortDescription', 'brand', 'categories', 'compatibleVehicles', 'seo'].filter((k) => k in b).length + (b.imageOrder || b.deletePublicIds || b.uploadedImages ? 1 : 0);
  if (other) parts.push(`${other} other change${other === 1 ? '' : 's'}`);
  return parts.join(', ');
}

// ── brands (RV web admin/brands/create, /[id]) ──────────────────────────────

export type BrandDraft = { name: string; description: string; isActive: boolean; seo: SeoDraft };
export const EMPTY_BRAND: BrandDraft = { name: '', description: '', isActive: true, seo: EMPTY_SEO };
export type BrandField = 'name' | 'description' | 'isActive' | 'seo' | 'logo';

export function brandDraftOf(b: Brand): BrandDraft {
  return { name: b.name ?? '', description: b.description ?? '', isActive: b.isActive !== false, seo: seoDraftOf(b.seo) };
}
export function brandValue(b: Brand, f: BrandField): unknown {
  switch (f) {
    case 'name': return b.name ?? '';
    case 'description': return b.description ?? '';
    case 'isActive': return b.isActive !== false;
    case 'seo': return seoDraftOf(b.seo);
    case 'logo': return b.logo ?? '';
  }
}

/**
 * The multipart text fields. New: RV web's create (name, description when
 * typed, seo when typed). Edit: only what changed; the logo file goes beside.
 */
export function brandFields(d: BrandDraft, saved: Brand | null, newLogo: boolean): { fields: FormFields | null; errors: Errors<BrandField>; changed: BrandField[] } {
  const e: Errors<BrandField> = {};
  const f: FormFields = {};
  const changed: BrandField[] = [];
  const seoErr = seoErrors(d.seo);
  if (Object.keys(seoErr).length) e.seo = Object.values(seoErr)[0];
  if (!saved) {
    if (!d.name.trim()) e.name = 'Type the brand name.';
    f.name = d.name.trim();
    if (d.description.trim()) f.description = d.description.trim();
    const seo = seoPayload(d.seo, null);
    if (seo) f.seo = JSON.stringify(seo);
    return { fields: Object.keys(e).length ? null : f, errors: e, changed: ['name'] };
  }
  const was = brandDraftOf(saved);
  if (d.name.trim() !== was.name.trim()) {
    changed.push('name');
    if (!d.name.trim()) e.name = 'The brand name can’t be empty.';
    f.name = d.name.trim();
  }
  if (d.description.trim() !== was.description.trim()) { changed.push('description'); f.description = d.description.trim(); }
  if (d.isActive !== was.isActive) { changed.push('isActive'); f.isActive = String(d.isActive); }
  const seo = seoPayload(d.seo, saved.seo);
  if (seo) { changed.push('seo'); f.seo = JSON.stringify(seo); }
  if (newLogo) changed.push('logo');
  if (Object.keys(e).length || !changed.length) return { fields: null, errors: e, changed };
  return { fields: f, errors: e, changed };
}

// ── categories (RV web admin/categories/create, /edit/[id]) ─────────────────

export type CategoryDraft = {
  name: string;
  slug: string;
  /** True once the person typed a slug: the name stops filling it. */
  slugTouched: boolean;
  description: string;
  /** null = a hub (top level); an id = a subcategory of that hub. */
  parent: string | null;
  order: string;
  isActive: boolean;
  isFeatured: boolean;
  imageAlt: string;
  seo: SeoDraft;
};
export const EMPTY_CATEGORY: CategoryDraft = {
  name: '', slug: '', slugTouched: false, description: '', parent: null, order: '0', isActive: true, isFeatured: false, imageAlt: '', seo: EMPTY_SEO,
};
export type CategoryField = 'name' | 'slug' | 'description' | 'parent' | 'order' | 'isActive' | 'isFeatured' | 'seo' | 'image';

export function categoryDraftOf(c: CategoryRow): CategoryDraft {
  return {
    name: c.name ?? '',
    slug: c.slug ?? '',
    slugTouched: true,
    description: c.description ?? '',
    parent: idOf(c.parent ?? null) || null,
    order: String(c.order ?? 0),
    isActive: c.isActive !== false,
    isFeatured: !!c.isFeatured,
    imageAlt: c.image?.alt ?? '',
    seo: seoDraftOf(c.seo),
  };
}
export function categoryValue(c: CategoryRow, f: CategoryField): unknown {
  const d = categoryDraftOf(c);
  if (f === 'image') return c.image?.url ?? '';
  if (f === 'slug') return d.slug;
  return d[f];
}

/** Typing the name fills the slug, until the slug itself is typed (RV web does the same for vehicles). */
export function withCategoryName(d: CategoryDraft, name: string): CategoryDraft {
  return { ...d, name, slug: d.slugTouched ? d.slug : slugify(name) };
}

export function categoryFields(d: CategoryDraft, saved: CategoryRow | null, newImage: boolean): { fields: FormFields | null; errors: Errors<CategoryField>; changed: CategoryField[] } {
  const e: Errors<CategoryField> = {};
  const f: FormFields = {};
  const changed: CategoryField[] = [];
  const sub = d.parent !== null;
  if (!d.name.trim()) e.name = 'Type the category name.';
  if (!d.slug.trim()) e.slug = 'Type the web address (slug).';
  else if (!SLUG.test(d.slug.trim())) e.slug = 'Only lowercase letters, numbers and hyphens.';
  if (!/^-?\d+$/.test(d.order.trim())) e.order = 'A whole number, e.g. 0.';
  const seoErr = seoErrors(d.seo);
  if (Object.keys(seoErr).length) e.seo = Object.values(seoErr)[0];

  if (!saved) {
    f.name = d.name.trim();
    f.slug = d.slug.trim();
    if (d.description.trim()) f.description = d.description.trim();
    if (sub && d.parent) f.parent = d.parent;
    f.order = String(parseInt(d.order.trim(), 10) || 0);
    f.isActive = String(d.isActive);
    // Only hubs can be featured (the homepage carousel shows hubs only).
    f.isFeatured = String(sub ? false : d.isFeatured);
    const seo = seoPayload(d.seo, null);
    if (seo) f.seo = JSON.stringify(seo);
    if (newImage && d.imageAlt.trim()) f.imageAlt = d.imageAlt.trim();
    return { fields: Object.keys(e).length ? null : f, errors: e, changed: ['name'] };
  }

  const was = categoryDraftOf(saved);
  if (d.name.trim() !== was.name.trim()) { changed.push('name'); f.name = d.name.trim(); }
  if (d.slug.trim() !== was.slug.trim()) { changed.push('slug'); f.slug = d.slug.trim(); }
  if (d.description.trim() !== was.description.trim()) { changed.push('description'); f.description = d.description.trim(); }
  if (d.parent !== was.parent) { changed.push('parent'); f.parent = d.parent ?? ''; }
  if (String(parseInt(d.order.trim(), 10)) !== String(parseInt(was.order, 10))) { changed.push('order'); f.order = String(parseInt(d.order.trim(), 10) || 0); }
  if (d.isActive !== was.isActive) { changed.push('isActive'); f.isActive = String(d.isActive); }
  const featured = sub ? false : d.isFeatured;
  if (featured !== was.isFeatured) { changed.push('isFeatured'); f.isFeatured = String(featured); }
  const seo = seoPayload(d.seo, saved.seo);
  if (seo) { changed.push('seo'); f.seo = JSON.stringify(seo); }
  if (newImage) {
    changed.push('image');
    if (d.imageAlt.trim()) f.imageAlt = d.imageAlt.trim();
  }
  if (Object.keys(e).length || !changed.length) return { fields: null, errors: e, changed };
  return { fields: f, errors: e, changed };
}

// ── vehicles (RV web admin/vehicles/create, /[id]) ──────────────────────────

export type VehicleDraft = { make: string; model: string; slug: string; slugTouched: boolean; isActive: boolean; imageAlt: string };
export const EMPTY_VEHICLE: VehicleDraft = { make: '', model: '', slug: '', slugTouched: false, isActive: true, imageAlt: '' };
export type VehicleField = 'make' | 'model' | 'slug' | 'isActive' | 'imageAlt' | 'image';

export function vehicleDraftOf(v: Vehicle): VehicleDraft {
  return { make: v.make ?? '', model: v.model ?? '', slug: v.slug ?? '', slugTouched: true, isActive: v.isActive !== false, imageAlt: v.image?.alt ?? '' };
}
export function vehicleValue(v: Vehicle, f: VehicleField): unknown {
  if (f === 'image') return v.image?.url ?? '';
  const d = vehicleDraftOf(v);
  return d[f];
}
/** RV web fills the slug from make + model on the new-vehicle form. */
export function withMakeModel(d: VehicleDraft, patch: { make?: string; model?: string }): VehicleDraft {
  const next = { ...d, ...patch };
  if (!d.slugTouched && next.make.trim() && next.model.trim()) next.slug = slugify(`${next.make} ${next.model}`);
  return next;
}

export function vehicleFields(d: VehicleDraft, saved: Vehicle | null, newImage: boolean): { fields: FormFields | null; errors: Errors<VehicleField>; changed: VehicleField[] } {
  const e: Errors<VehicleField> = {};
  const f: FormFields = {};
  const changed: VehicleField[] = [];
  if (!d.make.trim()) e.make = 'Type the make, e.g. Toyota.';
  if (!d.model.trim()) e.model = 'Type the model, e.g. Hilux.';
  if (!d.slug.trim()) e.slug = 'Type the web address (slug).';
  else if (!SLUG.test(d.slug.trim())) e.slug = 'Only lowercase letters, numbers and hyphens.';
  const alt = d.imageAlt.trim() || `${d.make.trim()} ${d.model.trim()}`.trim();
  if (!saved) {
    f.make = d.make.trim();
    f.model = d.model.trim();
    f.slug = d.slug.trim();
    f.isActive = String(d.isActive);
    if (d.imageAlt.trim()) f.imageAlt = d.imageAlt.trim();
    return { fields: Object.keys(e).length ? null : f, errors: e, changed: ['make'] };
  }
  const was = vehicleDraftOf(saved);
  if (d.make.trim() !== was.make.trim()) { changed.push('make'); f.make = d.make.trim(); }
  if (d.model.trim() !== was.model.trim()) { changed.push('model'); f.model = d.model.trim(); }
  if (d.slug.trim() !== was.slug.trim()) { changed.push('slug'); f.slug = d.slug.trim(); }
  if (d.isActive !== was.isActive) { changed.push('isActive'); f.isActive = String(d.isActive); }
  if (d.imageAlt.trim() !== was.imageAlt.trim()) changed.push('imageAlt');
  if (newImage) changed.push('image');
  // RV web always sends the alt text, falling back to "Make Model".
  if (newImage || changed.includes('imageAlt')) f.imageAlt = alt;
  if (Object.keys(e).length || !changed.length) return { fields: null, errors: e, changed };
  return { fields: f, errors: e, changed };
}

// ── blog posts (RV web admin/blog — the post form) ──────────────────────────

export type PostDraft = {
  title: string;
  excerpt: string;
  category: string;
  tags: string;
  author: string;
  status: 'draft' | 'published';
  featured: boolean;
  coverImage: string;
  slug: string;
  seo: SeoDraft;
};
export type PostField = 'title' | 'excerpt' | 'category' | 'tags' | 'author' | 'status' | 'featured' | 'coverImage' | 'slug' | 'seo';

const tagsOf = (s: string) => s.split(',').map((t) => t.trim()).filter(Boolean);

export function postDraftOf(p: Post): PostDraft {
  return {
    title: p.title ?? '',
    excerpt: p.excerpt ?? '',
    category: p.category ?? '',
    tags: (p.tags ?? []).join(', '),
    author: p.author ?? '',
    status: p.status === 'published' ? 'published' : 'draft',
    featured: !!p.featured,
    coverImage: p.coverImage ?? '',
    slug: p.slug ?? '',
    seo: seoDraftOf(p.seo),
  };
}
export function postValue(p: Post, f: PostField): unknown {
  const d = postDraftOf(p);
  return f === 'tags' ? tagsOf(d.tags) : d[f];
}

/**
 * Only the fields that changed. `content` (the rich-text body) is never sent
 * from the phone, so its formatting cannot be touched. The URL goes only when
 * it changed (RV web: the server 301s the old one).
 */
export function postBody(d: PostDraft, saved: Post): { body: PostBody | null; errors: Errors<PostField>; changed: PostField[] } {
  const e: Errors<PostField> = {};
  const b: PostBody = {};
  const was = postDraftOf(saved);
  const changed: PostField[] = [];
  if (d.title.trim() !== was.title.trim()) {
    changed.push('title');
    if (!d.title.trim()) e.title = 'The title can’t be empty.';
    else b.title = d.title.trim();
  }
  if (d.excerpt.trim() !== was.excerpt.trim()) { changed.push('excerpt'); b.excerpt = d.excerpt.trim(); }
  if (d.category.trim() !== was.category.trim()) { changed.push('category'); b.category = d.category.trim(); }
  if (tagsOf(d.tags).join('\n') !== tagsOf(was.tags).join('\n')) { changed.push('tags'); b.tags = tagsOf(d.tags); }
  if (d.author.trim() !== was.author.trim()) { changed.push('author'); b.author = d.author.trim(); }
  if (d.status !== was.status) { changed.push('status'); b.status = d.status; }
  if (d.featured !== was.featured) { changed.push('featured'); b.featured = d.featured; }
  if (d.coverImage !== was.coverImage) { changed.push('coverImage'); b.coverImage = d.coverImage; }
  if (slugify(d.slug) !== was.slug) {
    changed.push('slug');
    if (!slugify(d.slug)) e.slug = 'The URL can’t be empty.';
    else b.slug = slugify(d.slug);
  }
  const seo = seoPayload(d.seo, saved.seo);
  if (seo) {
    changed.push('seo');
    const se = seoErrors(d.seo);
    if (Object.keys(se).length) e.seo = Object.values(se)[0];
    else b.seo = seo;
  }
  if (Object.keys(e).length || !changed.length) return { body: null, errors: e, changed };
  return { body: b, errors: e, changed };
}

/** A blog body is HTML from RV web's editor; the phone shows its words only. */
export function plainText(html: string | null | undefined): string {
  return (html ?? '')
    .replace(/<(br|\/p|\/h\d|\/li|\/div)\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ── page SEO (RV web admin/seo) ─────────────────────────────────────────────

/** RV web hasOverride: the page has its own words, not the built-in default. */
export function hasSeoOverride(seo: Seo | null | undefined): boolean {
  const s = seoDraftOf(seo);
  return Boolean(s.metaTitle || s.metaDescription || s.canonical || s.ogImage || s.focusKeyword || s.noindex);
}

/** PUT /page-seo/admin replaces the page's seo wholesale: the full object, or null when nothing changed. */
export function pageSeoBody(path: string, d: SeoDraft, saved: Seo | null | undefined): { body: { path: string; seo: SeoDraft } | null; errors: Errors<keyof SeoDraft> } {
  const errors = seoErrors(d);
  const seo = seoPayload(d, saved);
  if (Object.keys(errors).length || !seo) return { body: null, errors };
  return { body: { path, seo }, errors };
}
