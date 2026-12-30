/**
 * Demo data for the catalogue and content screens (EXPO_PUBLIC_WS_MOCK=1), in
 * memory. Nothing is sent anywhere; a save applies the same partial update the
 * server would, so the screens re-read what they wrote.
 */
import { ApiError } from './http';
import type {
  Brand, CatalogueApi, CatalogueProduct, CategoryRow, BlogComment, FormFields, PageSeoRow, Post, ProductBody, Seo, Vehicle,
} from './catalogue';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const img = (n: number) => ({ url: `https://picsum.photos/seed/rvws${n}/600/600`, public_id: `demo/products/p${n}`, isPrimary: false });
let seq = 100;
const nextId = (p: string) => `${p}${(seq += 1)}`;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const categories: CategoryRow[] = [
  { _id: 'c1', name: 'Lighting', slug: 'lighting', order: 1, isActive: true, isFeatured: true, parent: null, productCount: 4, totalProductCount: 12 },
  { _id: 'c2', name: 'LED light bars', slug: 'led-light-bars', order: 0, isActive: true, parent: { _id: 'c1', name: 'Lighting' }, productCount: 8 },
  { _id: 'c3', name: 'Suspension', slug: 'suspension', order: 2, isActive: true, isFeatured: false, parent: null, productCount: 2, totalProductCount: 6 },
  { _id: 'c4', name: 'Lift kits', slug: 'lift-kits', order: 0, isActive: true, parent: { _id: 'c3', name: 'Suspension' }, productCount: 4 },
];
const vehicles: Vehicle[] = [
  { _id: 'v1', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux', isActive: true, productCount: 14 },
  { _id: 'v2', make: 'Mahindra', model: 'Thar', slug: 'mahindra-thar', isActive: true, productCount: 22 },
  { _id: 'v3', make: 'Maruti', model: 'Jimny', slug: 'maruti-jimny', isActive: false, productCount: 0 },
];
const brands: Brand[] = [
  { _id: 'b1', name: 'Lightforce', slug: 'lightforce', description: 'Australian driving lights.', isActive: true, productCount: 9, seo: { metaTitle: 'Lightforce lights in India' } },
  { _id: 'b2', name: 'Old Man Emu', slug: 'old-man-emu', isActive: true, productCount: 6 },
  { _id: 'b3', name: 'Retired Brand', slug: 'retired-brand', isActive: false, productCount: 0 },
];
const products: CatalogueProduct[] = [
  {
    _id: 'p1', name: 'Lightforce Venom LED driving light', slug: 'lightforce-venom', productType: 'simple', price: 38999, originalPrice: 42999, stock: 'in', isActive: true,
    brand: 'Lightforce', categories: [{ _id: 'c2', name: 'LED light bars' }], compatibleVehicles: [{ _id: 'v1', make: 'Toyota', model: 'Hilux' }],
    images: [{ ...img(1), isPrimary: true }, img(2)], shortDescription: '210 mm LED driving light, 1 lux at 820 m.',
    description: '<p>Hand-built in Australia.</p><p>Comes with a 5-year warranty.</p>', seo: { metaTitle: 'Lightforce Venom LED', noindex: false },
    isFeatured: true, shippingClass: 'medium', shippingClassSource: 'manual', festivalOfferSetting: { mode: 'custom', percent: 7 }, seoReview: { status: 'in_progress', updatedAt: ago(30) }, tags: ['led', 'driving light'],
  },
  {
    _id: 'p2', name: 'OME 2" lift kit — Thar', slug: 'ome-lift-thar', productType: 'simple', price: 124500, originalPrice: null, stock: 'low', isActive: true,
    brand: 'Old Man Emu', categories: [{ _id: 'c4', name: 'Lift kits' }], compatibleVehicles: [{ _id: 'v2', make: 'Mahindra', model: 'Thar' }], images: [{ ...img(3), isPrimary: true }],
  },
  {
    _id: 'p3', name: 'Roof rack (draft)', slug: 'roof-rack', productType: 'variable', price: 18000, priceMin: 18000, priceMax: 26000, stock: 'in', isActive: false, variantCount: 3,
    variants: [
      { _id: 'm1', label: 'Thar', attributes: [{ name: 'models', option: 'Thar' }], price: 18000, originalPrice: 21000, stock: 'in', sku: 'RR-THAR' },
      { _id: 'm2', label: 'Jimny', attributes: [{ name: 'models', option: 'Jimny' }], price: 19500, originalPrice: null, stock: 'low' },
      { _id: 'm3', label: 'Hilux', attributes: [{ name: 'models', option: 'Hilux' }], price: 26000, originalPrice: null, stock: 'out' },
    ],
    brand: '', categories: [{ _id: 'c3', name: 'Suspension' }], images: [],
  },
];
/** Shared with the demo "New post" (blogMedia.ts). */
export const demoPosts: Post[] = [
  { _id: 'a1', title: 'Five upgrades for a monsoon road trip', slug: 'monsoon-upgrades', category: 'Guides', status: 'published', featured: true, views: 1240, author: 'Autobacs Team', publishedAt: ago(200), createdAt: ago(210), excerpt: 'Wipers, lights and tyres that matter when it pours.', tags: ['monsoon', 'lighting'], content: '<p>Rain changes everything.</p><p>Start with your wipers.</p>' },
  { _id: 'a2', title: 'Hilux vs V-Cross: which to build?', slug: 'hilux-vs-vcross', category: 'Comparisons', status: 'draft', featured: false, views: 0, author: 'Autobacs Team', createdAt: ago(20), content: '<p>Draft.</p>' },
];
const comments: BlogComment[] = [
  { _id: 'm1', name: 'Kiran', email: 'kiran@example.test', comment: 'Which wiper blades do you recommend?', approved: false, parent: null, createdAt: ago(5), article: { _id: 'a1', title: demoPosts[0].title, slug: demoPosts[0].slug } },
  { _id: 'm2', name: 'Anu', comment: 'Great list, thanks!', approved: true, parent: null, createdAt: ago(40), article: { _id: 'a1', title: demoPosts[0].title, slug: demoPosts[0].slug } },
];
const pages: PageSeoRow[] = [
  { path: '/contact', label: 'Contact', group: 'Company', defaultTitle: 'Contact Autobacs India', defaultDescription: 'Call, WhatsApp or visit us.', seo: {}, updatedAt: null },
  { path: '/careers', label: 'Careers', group: 'Company', defaultTitle: 'Careers at Autobacs', defaultDescription: 'Open roles.', seo: { metaTitle: 'Work with us — Autobacs India' }, updatedAt: ago(100) },
  { path: '/privacy-policy', label: 'Privacy policy', group: 'Legal', defaultTitle: 'Privacy policy', defaultDescription: 'How we use your data.', seo: { noindex: false }, updatedAt: null },
];

/** The server's normalizeSeo, roughly: blanks dropped, noindex only when true. */
function normSeo(raw: unknown): Seo {
  const s = (typeof raw === 'string' ? JSON.parse(raw) : raw ?? {}) as Seo;
  const out: Seo = {};
  for (const k of ['metaTitle', 'metaDescription', 'canonical', 'ogImage', 'focusKeyword'] as const) if (s[k]?.trim()) out[k] = s[k]!.trim();
  if (s.noindex === true) out.noindex = true;
  return out;
}
const page = <T>(rows: T[], p: number, size: number) => ({ rows: rows.slice((p - 1) * size, p * size), page: p, pages: Math.max(1, Math.ceil(rows.length / size)), total: rows.length });
const find = <T extends { _id: string }>(rows: T[], id: string, what: string): T => {
  const hit = rows.find((r) => r._id === id);
  if (!hit) throw new ApiError(`${what} not found`, 404);
  return hit;
};
const bool = (v: string | undefined, was: boolean | undefined) => (v === undefined ? was : v === 'true');

function applyProduct(p: CatalogueProduct, b: ProductBody) {
  const { uploadedImages, deletePublicIds, imageOrder, primaryImage, categories: cats, compatibleVehicles, seo, productType, variants, vehicleFitYears, saleEndsAt, shippingClass, ...rest } = b;
  Object.assign(p, rest);
  // As the server: a type other than "with models" drops the models; models set the price range and stock.
  if (productType) p.productType = productType;
  if (productType === 'variable' && variants) {
    p.variants = variants.map((v) => ({ ...v, _id: v._id ?? nextId('m') }));
    const prices = variants.map((v) => v.price);
    Object.assign(p, { variantCount: variants.length, price: Math.min(...prices), priceMin: Math.min(...prices), priceMax: Math.max(...prices), stock: variants.some((v) => v.stock === 'in' || v.stock === 'low') ? 'in' : 'out' });
  } else if (productType) p.variants = [];
  if (saleEndsAt !== undefined) p.saleEndsAt = saleEndsAt || null;
  if (vehicleFitYears) p.vehicleFitYears = vehicleFitYears;
  if (shippingClass !== undefined) Object.assign(p, { shippingClass: shippingClass || null, shippingClassSource: shippingClass ? 'manual' : null });
  if (cats) p.categories = cats.map((id) => categories.find((c) => c._id === id) ?? id);
  if (compatibleVehicles) p.compatibleVehicles = compatibleVehicles.map((id) => vehicles.find((v) => v._id === id) ?? id);
  if (seo) p.seo = normSeo(seo);
  if (uploadedImages || deletePublicIds || imageOrder || primaryImage) {
    const del = new Set(deletePublicIds ?? []);
    const pool = [...(p.images ?? []).filter((i) => !del.has(i.public_id || i.url)), ...(uploadedImages ?? [])];
    const order = imageOrder ?? [];
    pool.sort((a, z) => (order.indexOf(a.public_id || a.url) + 1 || 999) - (order.indexOf(z.public_id || z.url) + 1 || 999));
    p.images = pool.map((i) => ({ ...i, isPrimary: (i.public_id || i.url) === (primaryImage ?? (pool[0]?.public_id || pool[0]?.url)) }));
  }
}

const redirects = new Map<string, string | null>();
function bulk(ids: string[], apply: (p: CatalogueProduct) => void) {
  const hits = products.filter((p) => ids.includes(p._id));
  hits.forEach(apply);
  return { requested: ids.length, updated: hits.length, unchanged: 0, notFound: ids.filter((id) => !hits.some((p) => p._id === id)) };
}

export function createMockCatalogueApi(): CatalogueApi {
  return {
    async products({ page: p, search, status, filters = {} }) {
      await wait();
      const t = search.trim().toLowerCase();
      const { type = 'all', category } = filters;
      const parentOf = (id: string) => { const c = categories.find((x) => x._id === id)?.parent; return typeof c === 'object' ? c?._id : c; };
      const inCategory = (x: CatalogueProduct) => !category || (x.categories ?? []).map((c) => (typeof c === 'string' ? c : c._id)).some((id) => id === category || parentOf(id) === category);
      const rows = products.filter((x) => (type === 'all' || (x.productType ?? 'simple') === type) && inCategory(x) && (!t || x.name.toLowerCase().includes(t)) && (status === 'all' || (status === 'active') === (x.isActive !== false)));
      const r = page(rows, p, 20);
      return { products: r.rows.map((x) => ({ ...x })), page: r.page, pages: r.pages, total: r.total };
    },
    async product(id) { await wait(); return clone(find(products, id, 'Product')); },
    async saveProduct(id, body) { await wait(500); applyProduct(find(products, id, 'Product'), body); },
    async createProduct(body) {
      await wait(500);
      if (products.some((x) => x.slug === body.slug)) throw new ApiError('A product with this web address already exists.', 409);
      const p = { _id: nextId('p'), name: body.name ?? '', price: 0, stock: 'in', isActive: true, images: [] } as CatalogueProduct;
      applyProduct(p, body);
      products.unshift(p);
      return p._id;
    },
    async setSeoReview(id, status) { await wait(); find(products, id, 'Product').seoReview = { status, updatedAt: new Date().toISOString() }; },
    async productRedirect(id) { await wait(); return redirects.get(id) ?? null; },
    async setProductRedirect(id, to) { await wait(); redirects.set(id, to); },
    async liveProducts(search, limit) {
      await wait();
      const t = search.trim().toLowerCase();
      return clone(products.filter((x) => x.isActive !== false && x.name.toLowerCase().includes(t)).slice(0, limit));
    },
    async saveFestivalOffer(id, { mode, percent, variants }) {
      await wait();
      const p = find(products, id, 'Product');
      p.festivalOfferSetting = mode === 'auto' ? null : { mode, percent };
      p.festivalOfferVariantSettings = variants.flatMap((v) => (v.mode === 'inherit' ? [] : [{ variantId: v.variantId, mode: v.mode, percent: v.percent }]));
    },
    async setFestivalOffers(ids, mode, percent) {
      await wait();
      return bulk(ids, (p) => { p.festivalOfferSetting = mode === 'auto' ? null : { mode, ...(percent !== null ? { percent } : {}) }; });
    },
    async festivalExceptions(mode) {
      await wait();
      return { products: products.flatMap((p) => (p.festivalOfferSetting && (!mode || p.festivalOfferSetting.mode === mode) ? [{ _id: p._id, name: p.name, price: p.price, festivalOfferSetting: p.festivalOfferSetting }] : [])), nextCursor: null };
    },
    async setSizeClasses(ids, cls) {
      await wait();
      return bulk(ids, (p) => { Object.assign(p, cls === 'auto' ? { shippingClass: null, shippingClassSource: null } : { shippingClass: cls, shippingClassSource: 'manual' }); });
    },
    async sizeClassList(cls) {
      await wait();
      return { products: products.filter((p) => (p.shippingClass ?? 'none') === cls).map((p) => ({ _id: p._id, name: p.name, isActive: p.isActive, shippingClass: p.shippingClass ?? null, shippingClassSource: p.shippingClassSource ?? null })), nextCursor: null };
    },
    async productImageTarget() { await wait(); return { provider: 'mock' }; },
    async brandOptions() { await wait(); return brands.filter((b) => b.isActive).map(({ _id, name }) => ({ _id, name })); },
    async categories() { await wait(); return categories.map((c) => ({ ...c })); },
    async vehicleOptions() { await wait(); return { vehicles: vehicles.map(({ _id, make, model, isActive }) => ({ _id, make, model, isActive })), truncated: false }; },

    async brands({ page: p, search, inactiveToo }) {
      await wait();
      const t = search.trim().toLowerCase();
      const r = page(brands.filter((b) => (inactiveToo || b.isActive) && (!t || b.name.toLowerCase().includes(t))), p, 20);
      return { brands: r.rows.map((b) => ({ ...b })), page: r.page, pages: r.pages, total: r.total };
    },
    async brand(id) { await wait(); return clone(find(brands, id, 'Brand')); },
    async createBrand(f: FormFields, logo) {
      await wait(500);
      if (brands.some((b) => b.name.toLowerCase() === f.name.toLowerCase())) throw new ApiError('A brand with this name already exists', 400);
      brands.push({ _id: nextId('b'), name: f.name, description: f.description, isActive: true, seo: normSeo(f.seo), logo: logo?.uri });
    },
    async updateBrand(id, f, logo) {
      await wait(500);
      const b = find(brands, id, 'Brand');
      Object.assign(b, { name: f.name ?? b.name, description: f.description ?? b.description, isActive: bool(f.isActive, b.isActive), logo: logo?.uri ?? b.logo });
      if (f.seo !== undefined) b.seo = normSeo(f.seo);
    },

    async category(id) { await wait(); return clone(find(categories, id, 'Category')); },
    async createCategory(f, image) {
      await wait(500);
      if (categories.some((c) => c.slug === f.slug)) throw new ApiError('Duplicate value: a category with this slug already exists.', 409);
      const parent = f.parent ? categories.find((c) => c._id === f.parent) : null;
      categories.push({ _id: nextId('c'), name: f.name, slug: f.slug, description: f.description, parent: parent ? { _id: parent._id, name: parent.name } : null, order: Number(f.order) || 0, isActive: f.isActive !== 'false', isFeatured: f.isFeatured === 'true', seo: normSeo(f.seo), image: image ? { url: image.uri, alt: f.imageAlt } : null });
    },
    async updateCategory(id, f, image) {
      await wait(500);
      const c = find(categories, id, 'Category');
      if (f.slug && categories.some((x) => x._id !== id && x.slug === f.slug)) throw new ApiError('Duplicate value: a category with this slug already exists.', 409);
      Object.assign(c, { name: f.name ?? c.name, slug: f.slug ?? c.slug, description: f.description ?? c.description, isActive: bool(f.isActive, c.isActive), isFeatured: bool(f.isFeatured, c.isFeatured) });
      if (f.order !== undefined) c.order = Number(f.order) || 0;
      if (f.parent !== undefined) { const parent = categories.find((x) => x._id === f.parent); c.parent = parent ? { _id: parent._id, name: parent.name } : null; }
      if (f.seo !== undefined) c.seo = normSeo(f.seo);
      if (image) c.image = { url: image.uri, alt: f.imageAlt ?? c.image?.alt };
    },

    async vehicles({ page: p, search }) {
      await wait();
      const t = search.trim().toLowerCase();
      const r = page(vehicles.filter((v) => !t || `${v.make} ${v.model}`.toLowerCase().includes(t)), p, 20);
      return { vehicles: r.rows.map((v) => ({ ...v })), page: r.page, pages: r.pages, total: r.total };
    },
    async linkedProducts(kind, id, { page: p, search }) {
      await wait();
      const brand = kind === 'brand' ? find(brands, id, 'Brand').name.toLowerCase() : '';
      const t = search.trim().toLowerCase();
      const r = page(products.filter((x) => x.isActive !== false && (kind === 'brand'
        ? (x.brand ?? '').toLowerCase() === brand
        : (x.compatibleVehicles ?? []).some((v) => (typeof v === 'string' ? v : v._id) === id) && x.name.toLowerCase().includes(t))), p, 20);
      return { products: clone(r.rows), page: r.page, pages: r.pages, total: r.total };
    },
    async linkProducts(kind, id, ids) {
      await wait();
      const rows = products.filter((x) => ids.includes(x._id));
      if (kind === 'brand') { const { name } = find(brands, id, 'Brand'); rows.forEach((x) => { x.brand = name; }); }
      else { const v = find(vehicles, id, 'Vehicle'); rows.forEach((x) => { x.compatibleVehicles = [...(x.compatibleVehicles ?? []), v]; }); }
      return rows.length;
    },
    async unlinkProduct(kind, id, pid) {
      await wait();
      const x = find(products, pid, 'Product');
      if (kind === 'brand') x.brand = '';
      else x.compatibleVehicles = (x.compatibleVehicles ?? []).filter((v) => (typeof v === 'string' ? v : v._id) !== id);
    },
    async vehicle(id) { await wait(); return clone(find(vehicles, id, 'Vehicle')); },
    async createVehicle(f, image) {
      await wait(500);
      vehicles.push({ _id: nextId('v'), make: f.make, model: f.model, slug: f.slug, isActive: f.isActive !== 'false', image: image ? { url: image.uri, alt: f.imageAlt } : null, productCount: 0 });
    },
    async updateVehicle(id, f, image) {
      await wait(500);
      const v = find(vehicles, id, 'Vehicle');
      Object.assign(v, { make: f.make ?? v.make, model: f.model ?? v.model, slug: f.slug ?? v.slug, isActive: bool(f.isActive, v.isActive) });
      if (image || f.imageAlt !== undefined) v.image = { url: image?.uri ?? v.image?.url, alt: f.imageAlt ?? v.image?.alt };
    },

    async posts({ page: p, status }) {
      await wait();
      const r = page(demoPosts.filter((x) => status === 'all' || x.status === status), p, 20);
      return { posts: r.rows.map((x) => ({ ...x })), page: r.page, pages: r.pages, total: r.total };
    },
    async post(id) { await wait(); return clone(find(demoPosts, id, 'Article')); },
    async savePost(id, body) {
      await wait(500);
      const p = find(demoPosts, id, 'Article');
      if (body.slug && demoPosts.some((x) => x._id !== id && x.slug === body.slug)) throw new ApiError('Another post already uses this URL.', 409);
      const { seo, ...rest } = body;
      Object.assign(p, rest);
      if (seo) p.seo = normSeo(seo);
    },
    async postCoverTarget() { await wait(); return { provider: 'mock' }; },
    async comments({ page: p, approved }) {
      await wait();
      const r = page(comments.filter((c) => approved === 'all' || String(c.approved) === approved), p, 50);
      return { comments: r.rows.map((c) => ({ ...c })), page: r.page, pages: r.pages, total: r.total };
    },
    async toggleComment(id) { await wait(); const c = find(comments, id, 'Comment'); c.approved = !c.approved; return c.approved; },

    async pageSeo() { await wait(); return pages.map((p) => ({ ...p, seo: { ...p.seo } })); },
    async savePageSeo(path, seo) {
      await wait(500);
      const row = pages.find((p) => p.path === path);
      if (!row) throw new ApiError("A valid 'path' is required", 400);
      row.seo = normSeo(seo);
      row.updatedAt = new Date().toISOString();
      return row.seo;
    },
  };
}
