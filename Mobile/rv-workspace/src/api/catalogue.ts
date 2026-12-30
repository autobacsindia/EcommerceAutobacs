/**
 * The marketing catalogue and content on the phone — products, brands,
 * categories, vehicles, blog posts and page SEO (RV web: /team/marketing/*,
 * which re-exports the admin screens). The same endpoints the web forms call;
 * the API gate is `adminOrMarketing` on every one used here:
 *
 *   Products     GET  /products/admin/list?page=&limit=20&search=&status=&productType=&category=   the server pages by number, as on RV web
 *                GET  /products/:id/admin-fetch                                one product, drafts included
 *                PUT  /products/:id   JSON, only the fields that changed       (the server takes a partial update)
 *                POST /products       JSON, a new product (always with its web address, so a repeat is refused)
 *                POST /uploads/signature { folder: 'products', subId, files }  where a new picture goes
 *                PATCH /products/:id/seo-review { status } · GET|PUT /products/:id/redirect { redirectTo }
 *                PUT  /products/:id/festival-offer { mode, percent?, variants } · PATCH /products/festival-offer-setting { productIds, mode, percent? }
 *                PATCH /products/shipping-class { productIds, shippingClass }
 *                GET  /products/admin/festival-offer-exceptions?mode=&cursor= · /products/admin/shipping-class?class=&cursor=   keyset
 *                GET  /products?search=&limit=   live products, for a replacement or to add to a brand or vehicle
 *   Pickers      GET  /brands?make=false&active=true&limit=500 · /categories/admin/all?counts=false · /vehicles/admin/list
 *   Brands       GET  /brands?page=&limit=20&make=false[&active=true][&search=] · GET /brands/:id
 *                POST /brands · PUT /brands/:id   multipart (`logo` file), like RV web
 *   Categories   GET  /categories/admin/all · GET /categories/:id
 *                POST /categories · PUT /categories/:id   multipart (`image` file)
 *   Their products  GET /brands/:id/products?page= · POST { productIds } · DELETE /brands/:id/products/:productId
 *                GET /vehicles/:id/products?page=[&search=] · POST /vehicles/:id/products/map { productIds } · DELETE /vehicles/:id/products/:productId
 *   Vehicles     GET  /vehicles/admin/all?page=&limit=20[&search=] · GET /vehicles/:id
 *                POST /vehicles · PUT /vehicles/:id   multipart (`image` file)
 *   Blog         GET  /media/admin/articles?page=&limit=20&type=blog[&status=] · GET /media/admin/articles/:id
 *                PUT  /media/admin/articles/:id   only the fields that changed (never `content`)
 *                POST /uploads/signature { folder: 'articles', subId }   the cover picture
 *                GET  /media/admin/comments?page=&limit=50&type=blog[&approved=] · PATCH /media/admin/comments/:id/approve
 *   Page SEO     GET  /page-seo/admin · PUT /page-seo/admin { path, seo }
 *
 * The server purges its own caches (Redis, the storefront's tags) inside each
 * write; the phone never purges anything. No endpoint here has a version
 * guard, so a form sends ONLY the fields that were changed, and re-reads the
 * entity just before saving to refuse a save over someone else's change
 * (lib/catalogueForms changedSince). Deletes are the admin's, on RV web.
 */
import type { Http } from './http';
import type { ImageUploadCreds } from '../files/imageUpload';
import type { PickedFile } from '../lib/attachments';
import { withPhoto } from './tasks';

const enc = encodeURIComponent;

export const CATALOGUE_PAGE_SIZE = 20;
export const COMMENT_PAGE_SIZE = 50;

export type StockStatus = 'in' | 'low' | 'out' | 'backorder';
export type ProductType = 'simple' | 'variable' | 'grouped';

/** The `seo` subdocument, exactly as RV web's SeoPanel holds it. */
export type Seo = {
  metaTitle?: string;
  metaDescription?: string;
  canonical?: string;
  ogImage?: string;
  focusKeyword?: string;
  noindex?: boolean;
};

export type ProductImage = { url: string; public_id?: string | null; alt?: string; isPrimary?: boolean; variantOwned?: boolean };
type Ref = string | { _id: string; name?: string; make?: string; model?: string };

export type CatalogueProduct = {
  _id: string;
  name: string;
  slug?: string;
  sku?: string;
  shortDescription?: string;
  description?: string;
  productType?: ProductType;
  price: number;
  originalPrice?: number | null;
  priceMin?: number;
  priceMax?: number;
  saleEndsAt?: string | null;
  stock?: StockStatus | number;
  isActive?: boolean;
  brand?: string;
  categories?: Ref[];
  compatibleVehicles?: Ref[];
  images?: ProductImage[];
  seo?: Seo | null;
  variantCount?: number;
  variants?: ProductVariant[];
  tags?: string[];
  features?: string[];
  whyChoose?: string[];
  packageContents?: string[];
  specifications?: { key?: string; value?: string }[];
  isFeatured?: boolean;
  isFastMoving?: boolean;
  isOfferFeatured?: boolean;
  offerStartDate?: string | null;
  offerEndDate?: string | null;
  /** ₹ per unit; null = the packing rate for its size. */
  packingFee?: number | null;
  returnPolicy?: { returnable?: boolean; cancellable?: boolean; nonReturnReason?: string | null } | null;
  vehicleFitYears?: FitYearRow[];
  shippingSize?: ShippingSize | null;
  listedSize?: ListedSize | null;
  shippingClass?: ShippingClass | null;
  /** 'manual' = a person chose it; 'auto' = the server worked it out from the sizes. */
  shippingClassSource?: 'manual' | 'auto' | null;
  /** null / missing = Automatic. */
  festivalOfferSetting?: FestivalSetting | null;
  /** A model's own Diwali choice; no entry = same as the product. */
  festivalOfferVariantSettings?: FestivalVariantSetting[] | null;
  seoReview?: SeoReview | null;
  updatedAt?: string;
};
export type ShippingClass = 'small' | 'medium' | 'large' | 'xl';
export type FestivalSetting = { mode: 'none' | 'custom'; percent?: number };
export type FestivalMode = 'auto' | 'none' | 'custom';
export type FestivalVariantSetting = { variantId: string; mode: FestivalMode; percent?: number };
export type VariantFestivalChoice = { variantId: string; mode: 'inherit' | FestivalMode; percent?: number };
export type FestivalChoice = { mode: FestivalMode; percent?: number; variants: VariantFestivalChoice[] };
export type ProductBulkResult = { requested: number; updated: number; unchanged: number; notFound: string[] };
export type FestivalException = { _id: string; name: string; price: number; festivalOfferSetting: FestivalSetting };
export type SizeClassRow = { _id: string; name: string; isActive?: boolean; shippingClass: ShippingClass | null; shippingClassSource: 'manual' | 'auto' | null };
export type CursorPage<T> = { products: T[]; nextCursor: string | null };
export type SeoReviewStatus = 'todo' | 'in_progress' | 'done';
export type SeoReview = { status?: SeoReviewStatus | null; updatedAt?: string | null };
/** Model years a product fits, per vehicle. yearTo null = onwards. */
export type FitYearRow = { vehicle: string | { _id: string }; yearFrom: number; yearTo?: number | null };
/** The packed parcel; null = not measured. */
export type ShippingSize = { weightKg?: number | null; lengthCm?: number | null; breadthCm?: number | null; heightCm?: number | null };
/** The bare product's size as listed online. */
export type ListedSize = ShippingSize & { sourceUrl?: string | null; estimated?: boolean };
/** One model of a product, as saved. */
export type ProductVariant = {
  _id?: string;
  wpVariationId?: number | null;
  label: string;
  attributes?: { name?: string; option?: string }[];
  price: number;
  originalPrice?: number | null;
  salePrice?: number | null;
  saleEndsAt?: string | null;
  stock?: StockStatus;
  sku?: string;
  /** The key of the product picture that shows this model. */
  imageKey?: string;
};
export type ProductPage = { products: CatalogueProduct[]; page: number; pages: number; total: number };
export type ProductStatusFilter = 'all' | 'active' | 'inactive';
export type ProductTypeFilter = 'all' | ProductType;
/** RV web's list filters. A category also finds the products of its subcategories (the server's rule). */
export type ProductFilters = { type?: ProductTypeFilter; category?: string };

export type BrandOption = { _id: string; name: string };
export type CategoryRow = {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  parent?: { _id: string; name?: string } | string | null;
  order?: number;
  isActive?: boolean;
  isFeatured?: boolean;
  image?: { url?: string; alt?: string } | null;
  seo?: Seo | null;
  productCount?: number;
  totalProductCount?: number;
};
export type VehicleOption = { _id: string; make: string; model: string; isActive?: boolean };

export type Brand = { _id: string; name: string; slug?: string; description?: string; logo?: string; isActive: boolean; seo?: Seo | null; productCount?: number };
export type BrandPage = { brands: Brand[]; page: number; pages: number; total: number };

export type Vehicle = { _id: string; make: string; model: string; slug: string; isActive?: boolean; image?: { url?: string; alt?: string } | null; productCount?: number };
/** A brand's or a vehicle's live products. */
export type LinkedKind = 'brand' | 'vehicle';
export type LinkedProduct = Pick<CatalogueProduct, '_id' | 'name' | 'price' | 'images'> & { brand?: string };
export type LinkedPage = { products: LinkedProduct[]; page: number; pages: number; total: number };
export type VehiclePage = { vehicles: Vehicle[]; page: number; pages: number; total: number };

export type PostStatus = 'draft' | 'published';
export type PostRow = { _id: string; title: string; slug: string; category?: string; status: PostStatus; featured?: boolean; views?: number; author?: string; publishedAt?: string | null; createdAt?: string };
export type Post = PostRow & { coverImage?: string; excerpt?: string; content?: string; tags?: string[]; seo?: Seo | null; type?: string; updatedAt?: string };
export type PostPage = { posts: PostRow[]; page: number; pages: number; total: number };

export type BlogComment = { _id: string; name: string; email?: string; comment: string; approved: boolean; parent: string | null; createdAt: string; article?: { _id: string; title: string; slug: string } | null };
export type BlogCommentPage = { comments: BlogComment[]; page: number; pages: number; total: number };

export type PageSeoRow = { path: string; label: string; group: string; defaultTitle?: string; defaultDescription?: string; seo: Seo; updatedAt: string | null };

export type VariantBody = {
  _id?: string;
  wpVariationId?: number;
  label: string;
  attributes: { name: string; option: string }[];
  price: number;
  originalPrice: number | null;
  salePrice?: number;
  stock: StockStatus;
  sku?: string;
  imageKey?: string;
};
/** The JSON body of a product save (lib/catalogueForms productBody). Only changed keys are present. */
export type ProductBody = {
  name?: string;
  /** HTML, as RV web's editor saves it. */
  description?: string;
  shortDescription?: string;
  productType?: ProductType;
  price?: number;
  originalPrice?: number;
  stock?: StockStatus;
  isActive?: boolean;
  brand?: string;
  categories?: string[];
  compatibleVehicles?: string[];
  slug?: string;
  sku?: string;
  tags?: string[];
  features?: string[];
  whyChoose?: string[];
  packageContents?: string[];
  specifications?: { key: string; value: string }[];
  isFeatured?: boolean;
  isFastMoving?: boolean;
  isOfferFeatured?: boolean;
  offerStartDate?: string | null;
  offerEndDate?: string | null;
  /** '' ends the countdown. */
  saleEndsAt?: string;
  /** null = back to the packing rate for its size. */
  packingFee?: number | null;
  returnPolicy?: { returnable: boolean; cancellable: boolean; nonReturnReason: string | null };
  vehicleFitYears?: { vehicle: string; yearFrom: number; yearTo: number | null }[];
  shippingSize?: Required<ShippingSize>;
  listedSize?: Required<ListedSize>;
  /** '' = Automatic. */
  shippingClass?: '' | ShippingClass;
  /** Always every model: the server replaces the list. */
  variants?: VariantBody[];
  uploadedImages?: { url: string; public_id: string; variantOwned?: boolean }[];
  deletePublicIds?: string[];
  imageOrder?: string[];
  primaryImage?: string;
  seo?: Required<Seo>;
};
export type PostBody = {
  title?: string;
  /** The body, only from a post whose saved formatting the phone can give back exactly (lib/blogForms bodyForEditing). */
  content?: string;
  excerpt?: string;
  category?: string;
  tags?: string[];
  author?: string;
  status?: PostStatus;
  featured?: boolean;
  coverImage?: string;
  slug?: string;
  seo?: Required<Seo>;
};
/** Text fields of a multipart save (brands, categories, vehicles), as RV web appends them. */
export type FormFields = Record<string, string>;

/** Exported for tests: the exact paths. */
export const cataloguePaths = {
  products: (page: number, search: string, status: ProductStatusFilter, { type = 'all', category }: ProductFilters = {}) => {
    const term = search.trim().slice(0, 100);
    return `/products/admin/list?page=${page}&limit=${CATALOGUE_PAGE_SIZE}${term ? `&search=${enc(term)}` : ''}${status !== 'all' ? `&status=${status}` : ''}`
      + `${type !== 'all' ? `&productType=${type}` : ''}${category ? `&category=${enc(category)}` : ''}`;
  },
  product: (id: string) => `/products/${enc(id)}/admin-fetch`,
  productsRoot: '/products',
  productSave: (id: string) => `/products/${enc(id)}`,
  seoReview: (id: string) => `/products/${enc(id)}/seo-review`,
  redirect: (id: string) => `/products/${enc(id)}/redirect`,
  festivalOffer: (id: string) => `/products/${enc(id)}/festival-offer`,
  festivalBulk: '/products/festival-offer-setting',
  festivalExceptions: (mode: 'none' | 'custom' | '', cursor: string | null) => `/products/admin/festival-offer-exceptions?limit=50${mode ? `&mode=${mode}` : ''}${cursor ? `&cursor=${enc(cursor)}` : ''}`,
  sizeClassBulk: '/products/shipping-class',
  sizeClassList: (cls: ShippingClass | 'none', cursor: string | null) => `/products/admin/shipping-class?class=${cls}&limit=50${cursor ? `&cursor=${enc(cursor)}` : ''}`,
  /** Live products only (the shop's own search): to pick a replacement, or to add to a brand or vehicle. */
  liveProducts: (search: string, limit: number) => `/products?search=${enc(search.trim().slice(0, 100))}&limit=${limit}`,
  brandProducts: (id: string, page: number) => `/brands/${enc(id)}/products?page=${page}&limit=${CATALOGUE_PAGE_SIZE}`,
  brandProductsAdd: (id: string) => `/brands/${enc(id)}/products`,
  brandProduct: (id: string, pid: string) => `/brands/${enc(id)}/products/${enc(pid)}`,
  vehicleProducts: (id: string, page: number, search: string) => `/vehicles/${enc(id)}/products?page=${page}&limit=${CATALOGUE_PAGE_SIZE}${search.trim() ? `&search=${enc(search.trim().slice(0, 100))}` : ''}`,
  vehicleProductsAdd: (id: string) => `/vehicles/${enc(id)}/products/map`,
  vehicleProduct: (id: string, pid: string) => `/vehicles/${enc(id)}/products/${enc(pid)}`,
  uploadSignature: '/uploads/signature',
  brandOptions: '/brands?make=false&active=true&limit=500',
  categoriesAll: (counts: boolean) => `/categories/admin/all${counts ? '' : '?counts=false'}`,
  vehicleOptions: '/vehicles/admin/list',
  brands: (page: number, search: string, inactiveToo: boolean) => {
    const term = search.trim().slice(0, 80);
    return `/brands?page=${page}&limit=${CATALOGUE_PAGE_SIZE}&make=false${inactiveToo ? '' : '&active=true'}${term ? `&search=${enc(term)}` : ''}`;
  },
  brandsRoot: '/brands',
  brand: (id: string) => `/brands/${enc(id)}`,
  categoriesRoot: '/categories',
  category: (id: string) => `/categories/${enc(id)}`,
  vehicles: (page: number, search: string) => {
    const term = search.trim().slice(0, 80);
    return `/vehicles/admin/all?page=${page}&limit=${CATALOGUE_PAGE_SIZE}${term ? `&search=${enc(term)}` : ''}`;
  },
  vehiclesRoot: '/vehicles',
  vehicle: (id: string) => `/vehicles/${enc(id)}`,
  posts: (page: number, status: PostStatus | 'all') =>
    `/media/admin/articles?page=${page}&limit=${CATALOGUE_PAGE_SIZE}&type=blog${status !== 'all' ? `&status=${status}` : ''}`,
  post: (id: string) => `/media/admin/articles/${enc(id)}`,
  comments: (page: number, approved: 'all' | 'true' | 'false') =>
    `/media/admin/comments?page=${page}&limit=${COMMENT_PAGE_SIZE}&type=blog${approved !== 'all' ? `&approved=${approved}` : ''}`,
  commentApprove: (id: string) => `/media/admin/comments/${enc(id)}/approve`,
  pageSeo: '/page-seo/admin',
};

/** Query keys. A save invalidates the whole area it belongs to (list + the one entity). */
export const CATALOGUE_KEYS = {
  products: ['catalogue', 'products'] as const,
  product: (id: string) => ['catalogue', 'products', 'one', id] as const,
  productRedirect: (id: string) => ['catalogue', 'products', 'redirect', id] as const,
  festivalExceptions: ['catalogue', 'products', 'festival-exceptions'] as const,
  sizeClass: ['catalogue', 'products', 'size-class'] as const,
  pickers: ['catalogue', 'pickers'] as const,
  brands: ['catalogue', 'brands'] as const,
  brand: (id: string) => ['catalogue', 'brands', 'one', id] as const,
  categories: ['catalogue', 'categories'] as const,
  category: (id: string) => ['catalogue', 'categories', 'one', id] as const,
  vehicles: ['catalogue', 'vehicles'] as const,
  vehicle: (id: string) => ['catalogue', 'vehicles', 'one', id] as const,
  posts: ['catalogue', 'posts'] as const,
  post: (id: string) => ['catalogue', 'posts', 'one', id] as const,
  comments: ['catalogue', 'comments'] as const,
  pageSeo: ['catalogue', 'page-seo'] as const,
};

type Paged = { page?: number; currentPage?: number; pages?: number; total?: number };
const pageOf = (p: Paged | undefined, asked: number) => ({ page: p?.currentPage ?? p?.page ?? asked, pages: p?.pages ?? 1, total: p?.total ?? 0 });

const bulkOf = (r: Partial<ProductBulkResult>): ProductBulkResult => ({ requested: r.requested ?? 0, updated: r.updated ?? 0, unchanged: r.unchanged ?? 0, notFound: r.notFound ?? [] });
const cursorOf = <T>(r: Partial<CursorPage<T>>): CursorPage<T> => ({ products: r.products ?? [], nextCursor: r.nextCursor ?? null });

export interface CatalogueApi {
  products(input: { page: number; search: string; status: ProductStatusFilter; filters?: ProductFilters }): Promise<ProductPage>;
  product(id: string): Promise<CatalogueProduct>;
  saveProduct(id: string, body: ProductBody): Promise<void>;
  /** Returns the new product's id. */
  createProduct(body: ProductBody): Promise<string>;
  setSeoReview(id: string, status: SeoReviewStatus): Promise<void>;
  /** Where a switched-off product's old link goes: "/products/<slug>", "/categories/<slug>" or null. */
  productRedirect(id: string): Promise<string | null>;
  setProductRedirect(id: string, redirectTo: string | null): Promise<void>;
  liveProducts(search: string, limit: number): Promise<CatalogueProduct[]>;
  saveFestivalOffer(id: string, choice: FestivalChoice): Promise<void>;
  setFestivalOffers(productIds: string[], mode: FestivalMode, percent: number | null): Promise<ProductBulkResult>;
  festivalExceptions(mode: 'none' | 'custom' | '', cursor: string | null): Promise<CursorPage<FestivalException>>;
  setSizeClasses(productIds: string[], shippingClass: ShippingClass | 'auto'): Promise<ProductBulkResult>;
  sizeClassList(cls: ShippingClass | 'none', cursor: string | null): Promise<CursorPage<SizeClassRow>>;
  /** A signed target for one new product picture, in the product's own folder (null = a product not made yet). */
  productImageTarget(productId: string | null, contentType: string): Promise<ImageUploadCreds>;
  brandOptions(): Promise<BrandOption[]>;
  categories(counts: boolean): Promise<CategoryRow[]>;
  /** At most 500; `truncated` = there are more, found with `vehicles({ search })`. */
  vehicleOptions(): Promise<{ vehicles: VehicleOption[]; truncated: boolean }>;

  brands(input: { page: number; search: string; inactiveToo: boolean }): Promise<BrandPage>;
  brand(id: string): Promise<Brand>;
  createBrand(fields: FormFields, logo: PickedFile | null): Promise<void>;
  updateBrand(id: string, fields: FormFields, logo: PickedFile | null): Promise<void>;

  category(id: string): Promise<CategoryRow>;
  createCategory(fields: FormFields, image: PickedFile | null): Promise<void>;
  updateCategory(id: string, fields: FormFields, image: PickedFile | null): Promise<void>;

  vehicles(input: { page: number; search: string }): Promise<VehiclePage>;
  vehicle(id: string): Promise<Vehicle>;
  /** `search` works for a vehicle only: the server has none for a brand. */
  linkedProducts(kind: LinkedKind, id: string, input: { page: number; search: string }): Promise<LinkedPage>;
  /** How many products changed. Adding to a brand takes the product from its old brand. */
  linkProducts(kind: LinkedKind, id: string, productIds: string[]): Promise<number>;
  unlinkProduct(kind: LinkedKind, id: string, productId: string): Promise<void>;
  createVehicle(fields: FormFields, image: PickedFile | null): Promise<void>;
  updateVehicle(id: string, fields: FormFields, image: PickedFile | null): Promise<void>;

  posts(input: { page: number; status: PostStatus | 'all' }): Promise<PostPage>;
  post(id: string): Promise<Post>;
  savePost(id: string, body: PostBody): Promise<void>;
  postCoverTarget(postId: string, contentType: string): Promise<ImageUploadCreds>;
  comments(input: { page: number; approved: 'all' | 'true' | 'false' }): Promise<BlogCommentPage>;
  /** The server FLIPS approval (RV web's button). Returns the server's new value. */
  toggleComment(id: string): Promise<boolean>;

  pageSeo(): Promise<PageSeoRow[]>;
  savePageSeo(path: string, seo: Required<Seo>): Promise<Seo>;
}

export function createCatalogueApi({ http, isWeb }: { http: Http; isWeb: boolean }): CatalogueApi {
  /** Multipart, like RV web's submitMultipart: text fields, plus the one picture when chosen. */
  async function multipart(path: string, method: 'POST' | 'PUT', fields: FormFields, file: PickedFile | null, fileField: string) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    await withPhoto(form, file, isWeb, fileField);
    await http.upload(path, form, method);
  }
  const signFor = (folder: 'products' | 'articles', subId: string | null, contentType: string) =>
    http.post<ImageUploadCreds>(cataloguePaths.uploadSignature, { folder, ...(subId ? { subId } : {}), files: [{ contentType }] });

  return {
    async products({ page, search, status, filters }) {
      const r = await http.get<{ products?: CatalogueProduct[] } & Paged>(cataloguePaths.products(page, search, status, filters));
      return { products: r.products ?? [], ...pageOf(r, page) };
    },
    async product(id) {
      const r = await http.get<{ product?: CatalogueProduct; data?: CatalogueProduct }>(cataloguePaths.product(id));
      const p = r.product ?? r.data;
      if (!p) throw new Error('This product was not found. It may have been removed.');
      return p;
    },
    async saveProduct(id, body) { await http.put(cataloguePaths.productSave(id), body); },
    createProduct: async (body) => (await http.post<{ product: { _id: string } }>(cataloguePaths.productsRoot, body)).product._id,
    async setSeoReview(id, status) { await http.patch(cataloguePaths.seoReview(id), { status }); },
    productRedirect: async (id) => (await http.get<{ redirectTo?: string | null }>(cataloguePaths.redirect(id))).redirectTo ?? null,
    async setProductRedirect(id, redirectTo) { await http.put(cataloguePaths.redirect(id), { redirectTo }); },
    liveProducts: async (search, limit) => (await http.get<{ products?: CatalogueProduct[] }>(cataloguePaths.liveProducts(search, limit))).products ?? [],
    async saveFestivalOffer(id, choice) { await http.put(cataloguePaths.festivalOffer(id), choice); },
    setFestivalOffers: async (productIds, mode, percent) => bulkOf(await http.patch<Partial<ProductBulkResult>>(cataloguePaths.festivalBulk, { productIds, mode, ...(mode === 'custom' ? { percent } : {}) })),
    festivalExceptions: async (mode, cursor) => cursorOf(await http.get<Partial<CursorPage<FestivalException>>>(cataloguePaths.festivalExceptions(mode, cursor))),
    setSizeClasses: async (productIds, shippingClass) => bulkOf(await http.patch<Partial<ProductBulkResult>>(cataloguePaths.sizeClassBulk, { productIds, shippingClass })),
    sizeClassList: async (cls, cursor) => cursorOf(await http.get<Partial<CursorPage<SizeClassRow>>>(cataloguePaths.sizeClassList(cls, cursor))),
    productImageTarget: (productId, contentType) => signFor('products', productId, contentType),
    async brandOptions() {
      const r = await http.get<{ brands?: BrandOption[]; data?: BrandOption[] }>(cataloguePaths.brandOptions);
      return [...(r.brands ?? r.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    },
    async categories(counts) {
      const r = await http.get<{ categories?: CategoryRow[]; data?: CategoryRow[] }>(cataloguePaths.categoriesAll(counts));
      return r.categories ?? r.data ?? [];
    },
    async vehicleOptions() {
      const r = await http.get<{ vehicles?: VehicleOption[]; truncated?: boolean }>(cataloguePaths.vehicleOptions);
      return { vehicles: r.vehicles ?? [], truncated: Boolean(r.truncated) };
    },

    async brands({ page, search, inactiveToo }) {
      const r = await http.get<{ brands?: Brand[]; pagination?: Paged }>(cataloguePaths.brands(page, search, inactiveToo));
      return { brands: r.brands ?? [], ...pageOf(r.pagination, page) };
    },
    brand: async (id) => (await http.get<{ brand: Brand }>(cataloguePaths.brand(id))).brand,
    createBrand: (fields, logo) => multipart(cataloguePaths.brandsRoot, 'POST', fields, logo, 'logo'),
    updateBrand: (id, fields, logo) => multipart(cataloguePaths.brand(id), 'PUT', fields, logo, 'logo'),

    category: async (id) => (await http.get<{ category: CategoryRow }>(cataloguePaths.category(id))).category,
    createCategory: (fields, image) => multipart(cataloguePaths.categoriesRoot, 'POST', fields, image, 'image'),
    updateCategory: (id, fields, image) => multipart(cataloguePaths.category(id), 'PUT', fields, image, 'image'),

    async vehicles({ page, search }) {
      const r = await http.get<{ vehicles?: Vehicle[]; pagination?: Paged }>(cataloguePaths.vehicles(page, search));
      return { vehicles: r.vehicles ?? [], ...pageOf(r.pagination, page) };
    },
    async linkedProducts(kind, id, { page, search }) {
      const r = await http.get<{ products?: LinkedProduct[]; pagination?: Paged }>(kind === 'brand' ? cataloguePaths.brandProducts(id, page) : cataloguePaths.vehicleProducts(id, page, search));
      return { products: r.products ?? [], ...pageOf(r.pagination, page) };
    },
    linkProducts: async (kind, id, productIds) =>
      (await http.post<{ modifiedCount?: number }>(kind === 'brand' ? cataloguePaths.brandProductsAdd(id) : cataloguePaths.vehicleProductsAdd(id), { productIds })).modifiedCount ?? 0,
    async unlinkProduct(kind, id, pid) { await http.del(kind === 'brand' ? cataloguePaths.brandProduct(id, pid) : cataloguePaths.vehicleProduct(id, pid)); },
    vehicle: async (id) => (await http.get<{ vehicle: Vehicle }>(cataloguePaths.vehicle(id))).vehicle,
    createVehicle: (fields, image) => multipart(cataloguePaths.vehiclesRoot, 'POST', fields, image, 'image'),
    updateVehicle: (id, fields, image) => multipart(cataloguePaths.vehicle(id), 'PUT', fields, image, 'image'),

    async posts({ page, status }) {
      const r = await http.get<{ data?: PostRow[]; pagination?: Paged }>(cataloguePaths.posts(page, status));
      return { posts: r.data ?? [], ...pageOf(r.pagination, page) };
    },
    post: async (id) => (await http.get<{ data: Post }>(cataloguePaths.post(id))).data,
    async savePost(id, body) { await http.put(cataloguePaths.post(id), body); },
    postCoverTarget: (postId, contentType) => signFor('articles', postId, contentType),
    async comments({ page, approved }) {
      const r = await http.get<{ data?: BlogComment[]; pagination?: Paged }>(cataloguePaths.comments(page, approved));
      return { comments: r.data ?? [], ...pageOf(r.pagination, page) };
    },
    toggleComment: async (id) => Boolean((await http.patch<{ data?: { approved?: boolean } }>(cataloguePaths.commentApprove(id), {})).data?.approved),

    pageSeo: async () => (await http.get<{ data?: PageSeoRow[] }>(cataloguePaths.pageSeo)).data ?? [],
    savePageSeo: async (path, seo) => (await http.put<{ data?: { seo?: Seo } }>(cataloguePaths.pageSeo, { path, seo })).data?.seo ?? {},
  };
}
