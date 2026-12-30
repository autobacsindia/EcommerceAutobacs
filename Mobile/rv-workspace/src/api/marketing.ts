/**
 * The marketing panel's phone-friendly parts (RV web: /team/marketing — the admin
 * screens re-exported; the API gate is `adminOrMarketing`), the same endpoints:
 *
 *   Coupons          GET   /coupons?page=&limit=20&search=        (the server pages by number, like RV web)
 *                    PUT   /coupons/:id { isActive }              switch one on / off
 *                    GET   /coupons/:id                           one coupon, for the edit form
 *                    POST  /coupons  ·  PUT /coupons/:id          the whole form (lib/marketingForms couponBody)
 *   Promo banners    GET   /promo-banners/admin?before=           keyset; each row's `state` is the server's verdict
 *                    PATCH /promo-banners/admin/:id/toggle { isActive }
 *                    POST  /promo-banners/admin  ·  PUT /promo-banners/admin/:id   the whole form (bannerBody)
 *                    POST  /uploads/signature { folder: 'promos', files: [{ contentType }] }   where the artwork goes
 *   Festival theme   GET   /festival-theme/admin
 *                    PUT   /festival-theme/admin { enabled, themeKey, startsAt, endsAt }
 *   Leads            GET   /leads?assignment=&bucket=&sort=newest&search=&page=      read only; the server pages by number (20 a page)
 *   Orders           GET   /orders/admin/all?search=&page=&limit=20&sortBy=listDate&sortOrder=desc   read only; pages by number
 *   Consultations    GET   /consultation/admin?page=&limit=15&status=&search=
 *                    PATCH /consultation/admin/:id/status { status }
 *
 * Every write here changes the LIVE website (a coupon customers can use, the
 * strip across the top, the festive look). The server purges its own caches in
 * the same request (promoBannerController purgeBannerCaches, festivalTheme
 * purgeFestivalThemeCaches); the phone adds no shortcut and purges nothing
 * itself. Nothing is optimistic: the screen is re-read after the answer.
 * RV web sends NO version or idempotency field on any of these — a toggle
 * states the wanted value (`isActive: true|false`), so a second press or a
 * retry lands on the same state. Deletes are admin-only on the server and are
 * not in the app.
 */
import type { ListQuery } from '../lib/listFilters';
import type { Http } from './http';
import { createOffersApi, type OffersApi } from './marketingOffers';
import type { ImageUploadCreds } from '../files/imageUpload';
import type { BannerBody, CouponBody } from '../lib/marketingForms';
import type { LeadAssignment, LeadBucket, SiteLeadRow, SiteOrderRow } from '../lib/marketingTables';

export type { SiteLeadRow, SiteOrderRow } from '../lib/marketingTables';
export type SiteLeadPage = { leads: SiteLeadRow[]; page: number; pages: number; total: number };
export type SiteOrderPage = { orders: SiteOrderRow[]; page: number; pages: number; total: number };
export const ORDER_PAGE_SIZE = 20;

const enc = encodeURIComponent;
/** The picked filters as `&key=value`. The search text goes on its own (`search`, not `q`). */
const more = ({ q: _q, ...filters }: ListQuery) => Object.entries(filters).map(([k, v]) => `&${k}=${enc(v)}`).join('');

/** This list's own names for the order (RV web's column headings). */
const orderSort = (sort = '') => `sortBy=${sort.startsWith('amount') ? 'totalAmount' : 'listDate'}&sortOrder=${sort === 'oldest' || sort === 'amount_asc' ? 'asc' : 'desc'}`;

export type Coupon = {
  _id: string;
  code: string;
  type: 'percentage' | 'fixed' | 'free_shipping';
  value: number;
  maxDiscountAmount?: number | null;
  minCartValue?: number;
  visibility: 'public' | 'hidden';
  usageLimit?: number | null;
  usedCount: number;
  expiresAt?: string | null;
  isActive: boolean;
  description?: string;
  maxCartValue?: number | null;
  startsAt?: string | null;
  firstOrderOnly?: boolean;
  usageLimitPerUser?: number | null;
  /** "Only on…" limits. Ids, or populated documents. The phone edits the vehicles; the others go back as saved. */
  appliesTo?: {
    categories?: (string | { _id?: string })[];
    brandSlugs?: string[];
    products?: (string | { _id?: string })[];
    vehicles?: (string | { _id?: string })[];
  };
};
export type CouponPage = { coupons: Coupon[]; page: number; pages: number; total: number };

/** Why a banner is or is not on screen — worked out by the server, never here. */
export type BannerState = 'live' | 'off' | 'scheduled' | 'ended' | 'superseded';
export type PromoBanner = {
  _id: string;
  state: BannerState;
  title: string;
  alt?: string;
  linkPath?: string;
  imageUrl?: string;
  imagePublicId?: string | null;
  imageWidth?: number | null;
  imageHeight?: number | null;
  tabletImageUrl?: string | null;
  tabletImagePublicId?: string | null;
  tabletImageWidth?: number | null;
  tabletImageHeight?: number | null;
  mobileImageUrl?: string | null;
  mobileImagePublicId?: string | null;
  mobileImageWidth?: number | null;
  mobileImageHeight?: number | null;
  priority?: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt?: string;
};
export type BannerPage = { banners: PromoBanner[]; nextCursor: string | null };

export type FestivalTheme = {
  enabled: boolean;
  themeKey: string;
  startsAt: string | null;
  endsAt: string | null;
  /** The server's verdict: is it showing on the website right now. */
  live: boolean;
  updatedAt: string | null;
};
export type FestivalThemeBody = { enabled: boolean; themeKey: string; startsAt: string | null; endsAt: string | null };

export type ConsultationStatus = 'new' | 'contacted' | 'completed' | 'cancelled';
export type Consultation = {
  _id: string;
  name: string;
  whatsapp?: string;
  email?: string;
  city?: string;
  makeModel?: string;
  upgrades?: string[];
  usage?: string;
  drivingStyle?: string;
  mode?: string;
  preferredDate?: string;
  preferredTime?: string;
  notes?: string;
  status: ConsultationStatus;
  createdAt: string;
};
export type ConsultationCounts = Record<ConsultationStatus, number>;
export type ConsultationPage = {
  data: Consultation[];
  counts: ConsultationCounts;
  pagination: { page: number; pages: number; total: number };
};

export const COUPON_PAGE_SIZE = 20;
export const CONSULTATION_PAGE_SIZE = 15;

/** Exported for tests: the exact paths. */
export const marketingPaths = {
  coupons: (page: number, search: string) => {
    const term = search.trim().slice(0, 60);
    return `/coupons?page=${page}&limit=${COUPON_PAGE_SIZE}${term ? `&search=${enc(term)}` : ''}`;
  },
  couponsRoot: '/coupons',
  coupon: (id: string) => `/coupons/${enc(id)}`,
  banners: (before: string | null) => `/promo-banners/admin${before ? `?before=${enc(before)}` : ''}`,
  bannersRoot: '/promo-banners/admin',
  banner: (id: string) => `/promo-banners/admin/${enc(id)}`,
  uploadSignature: '/uploads/signature',
  bannerToggle: (id: string) => `/promo-banners/admin/${enc(id)}/toggle`,
  festival: '/festival-theme/admin',
  // RV web's own list reads (admin/leads, admin/orders): the same params, no extras.
  leads: (page: number, assignment: LeadAssignment, bucket: LeadBucket, search: string, { sort = 'newest', ...filters }: ListQuery = {}) => {
    const term = search.trim().slice(0, 80);
    return `/leads?assignment=${assignment}&bucket=${bucket}&sort=${enc(sort)}${more(filters)}${term ? `&search=${enc(term)}` : ''}&page=${page}`;
  },
  orders: (page: number, search: string, { sort, min, max, ...rest }: ListQuery = {}) => {
    const term = search.trim().slice(0, 80);
    return `/orders/admin/all?${term ? `search=${enc(term)}&` : ''}page=${page}&limit=${ORDER_PAGE_SIZE}&${orderSort(sort)}${more({ ...rest, ...(min && { minAmount: min }), ...(max && { maxAmount: max }) })}`;
  },
  consultations: (page: number, status: ConsultationStatus | 'all', search: string) => {
    const term = search.trim().slice(0, 60);
    return `/consultation/admin?page=${page}&limit=${CONSULTATION_PAGE_SIZE}${status !== 'all' ? `&status=${status}` : ''}${term ? `&search=${enc(term)}` : ''}`;
  },
  consultationStatus: (id: string) => `/consultation/admin/${enc(id)}/status`,
};

/** The next page number, or null when the server says this was the last. */
export const nextPageOf = (p: { page: number; pages: number }): number | null => (p.page < p.pages ? p.page + 1 : null);

/** Instagram auto-DM, Campaigns and Spin to win live in ./marketingOffers. */
export interface MarketingApi extends OffersApi {
  coupons(input: { page: number; search: string }): Promise<CouponPage>;
  setCouponActive(id: string, isActive: boolean): Promise<void>;
  coupon(id: string): Promise<Coupon>;
  createCoupon(body: CouponBody): Promise<void>;
  updateCoupon(id: string, body: CouponBody): Promise<void>;
  banners(before: string | null): Promise<BannerPage>;
  createBanner(body: BannerBody): Promise<void>;
  updateBanner(id: string, body: BannerBody): Promise<void>;
  /** Where one piece of banner artwork is uploaded to (a short-lived signed target). */
  bannerUploadTarget(contentType: string): Promise<ImageUploadCreds>;
  setBannerActive(id: string, isActive: boolean): Promise<void>;
  leads(input: { page: number; assignment: LeadAssignment; bucket: LeadBucket; search: string; filters?: ListQuery }): Promise<SiteLeadPage>;
  orders(input: { page: number; search: string; filters?: ListQuery }): Promise<SiteOrderPage>;
  festivalTheme(): Promise<FestivalTheme>;
  saveFestivalTheme(body: FestivalThemeBody): Promise<FestivalTheme>;
  consultations(input: { page: number; status: ConsultationStatus | 'all'; search: string }): Promise<ConsultationPage>;
  setConsultationStatus(id: string, status: ConsultationStatus): Promise<void>;
}

export function createMarketingApi(http: Http): MarketingApi {
  return {
    ...createOffersApi(http),
    async coupons({ page, search }) {
      const r = await http.get<Partial<CouponPage>>(marketingPaths.coupons(page, search));
      return { coupons: r.coupons ?? [], page: r.page ?? page, pages: r.pages ?? 1, total: r.total ?? 0 };
    },
    async setCouponActive(id, isActive) { await http.put(marketingPaths.coupon(id), { isActive }); },
    coupon: async (id) => (await http.get<{ coupon: Coupon }>(marketingPaths.coupon(id))).coupon,
    async createCoupon(body) { await http.post(marketingPaths.couponsRoot, body); },
    async updateCoupon(id, body) { await http.put(marketingPaths.coupon(id), body); },
    async createBanner(body) { await http.post(marketingPaths.bannersRoot, body); },
    async updateBanner(id, body) { await http.put(marketingPaths.banner(id), body); },
    bannerUploadTarget: (contentType) => http.post<ImageUploadCreds>(marketingPaths.uploadSignature, { folder: 'promos', files: [{ contentType }] }),
    async banners(before) {
      const r = await http.get<Partial<BannerPage>>(marketingPaths.banners(before));
      return { banners: r.banners ?? [], nextCursor: r.nextCursor ?? null };
    },
    async setBannerActive(id, isActive) { await http.patch(marketingPaths.bannerToggle(id), { isActive }); },
    async leads({ page, assignment, bucket, search, filters }) {
      const r = await http.get<{ leads?: SiteLeadRow[]; pagination?: { page?: number; pages?: number; total?: number } }>(marketingPaths.leads(page, assignment, bucket, search, filters));
      return { leads: r.leads ?? [], page: r.pagination?.page ?? page, pages: r.pagination?.pages ?? 1, total: r.pagination?.total ?? 0 };
    },
    async orders({ page, search, filters }) {
      const r = await http.get<{ orders?: SiteOrderRow[]; pagination?: { currentPage?: number; pages?: number; total?: number } }>(marketingPaths.orders(page, search, filters));
      return { orders: r.orders ?? [], page: r.pagination?.currentPage ?? page, pages: r.pagination?.pages ?? 1, total: r.pagination?.total ?? 0 };
    },
    festivalTheme: async () => (await http.get<{ theme: FestivalTheme }>(marketingPaths.festival)).theme,
    saveFestivalTheme: async (body) => (await http.put<{ theme: FestivalTheme }>(marketingPaths.festival, body)).theme,
    async consultations({ page, status, search }) {
      const r = await http.get<Partial<ConsultationPage>>(marketingPaths.consultations(page, status, search));
      return {
        data: r.data ?? [],
        counts: r.counts ?? { new: 0, contacted: 0, completed: 0, cancelled: 0 },
        pagination: r.pagination ?? { page, pages: 1, total: 0 },
      };
    },
    async setConsultationStatus(id, status) { await http.patch(marketingPaths.consultationStatus(id), { status }); },
  };
}
